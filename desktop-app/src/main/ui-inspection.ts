import { randomUUID } from 'node:crypto';
import { capturePreviewFrame, capturePreviewFrames } from './preview-capture';
import { WIDGET_PREVIEW_PRESETS } from './widget-shape';
import { typeHumanText } from './cursor-input';
import type { WebContents } from 'electron';
import { inspectPreviewDom, previewDomTarget } from './ui-inspection-dom';

export type InspectionSurface = {
  contents: WebContents;
  resize: (width: number, height: number, preset?: string) => Promise<void>;
  close: () => Promise<void> | void;
  failure?: () => string | undefined;
  actions?: () => unknown[];
};
type Entry = { owner: WebContents; scope: string; id: string; projectId: string; surface: string; version: string;
  view: InspectionSurface; width: number; height: number; busy: boolean; timer?: ReturnType<typeof setTimeout>;
  errors: string[]; cleanup: () => void; current: () => boolean };
const WORLD = 998;
export const UI_INSPECTION_TTL = 180_000;
export const UI_INSPECTION_LIMIT = 4;
export function inspectionSize(raw: any, fallback = { width: 1100, height: 760 }) {
  const preset = raw.preset === undefined ? undefined : WIDGET_PREVIEW_PRESETS.find(item => item.id === raw.preset);
  if (raw.preset !== undefined && !preset) throw Error('ui_invalid_preset');
  const width = raw.width ?? preset?.width ?? fallback.width, height = raw.height ?? preset?.height ?? fallback.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 48 || height < 32 || width > 2048 || height > 2048)
    throw Error('ui_invalid_size: width 48..2048, height 32..2048 CSS pixels');
  return { width, height };
}
/** One controller for production shell and widget renderers. No arbitrary JS or live UI targets. */
export class UiInspections {
  private sessions = new Map<string, Entry>();
  private opening = 0;
  private ownerCleanup = new Map<WebContents, () => void>();
  private requests = new Map<string, { owner: WebContents; scope: string; cancelled: boolean; controller: AbortController; entry?: Entry }>();
  constructor(private openSurface: (owner: WebContents, scope: string, input: any, signal: AbortSignal) => Promise<{
    view: InspectionSurface; width: number; height: number; version: string; current: () => boolean;
  }>) {}
  private touch(entry: Entry) { clearTimeout(entry.timer); entry.timer = setTimeout(() => { void this.close(entry); }, UI_INSPECTION_TTL); }
  private watchOwner(owner: WebContents) {
    if (this.ownerCleanup.has(owner)) return;
    const stop = () => { void this.stopOwner(owner); };
    const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) stop(); };
    owner.once('destroyed', stop);
    owner.on('did-start-navigation', navigate);
    this.ownerCleanup.set(owner, () => {
      owner.removeListener('destroyed', stop);
      owner.removeListener('did-start-navigation', navigate);
    });
  }
  private releaseOwner(owner: WebContents) {
    for (const request of this.requests.values()) if (request.owner === owner) return;
    for (const entry of this.sessions.values()) if (entry.owner === owner) return;
    this.ownerCleanup.get(owner)?.();
    this.ownerCleanup.delete(owner);
  }
  private async close(entry: Entry) {
    if (this.sessions.get(entry.id) !== entry) return;
    this.sessions.delete(entry.id); clearTimeout(entry.timer); entry.cleanup();
    this.releaseOwner(entry.owner);
    try { await entry.view.close(); } catch { /* Renderer failure must not prevent session cleanup. */ }
  }
  private async timed<T>(entry: Entry, work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => {
      void this.close(entry); reject(Error('ui_renderer_timeout')); }, 15000); })]); }
    finally { clearTimeout(timer); }
  }
  async command(owner: WebContents, scope: string, input: any) {
    if (input?.action === 'cancel') {
      const request = this.requests.get(input.request_id);
      if (request?.owner === owner && request.scope === scope) { request.cancelled = true; request.controller.abort(); if (request.entry) await this.close(request.entry); }
      return { status: 'cancelled' };
    }
    const request = { owner, scope, cancelled: false, controller: new AbortController(), entry: undefined as Entry | undefined };
    const requestId = input?.request_id ?? randomUUID();
    if (this.requests.has(requestId)) throw Error('ui_request_busy');
    this.requests.set(requestId, request);
    this.watchOwner(owner);
    try { return await this.runCommand(owner, scope, input, request); }
    finally { this.requests.delete(requestId); this.releaseOwner(owner); }
  }
  private async runCommand(owner: WebContents, scope: string, input: any, request: { cancelled: boolean; controller: AbortController; entry?: Entry }) {
    if (!input || typeof scope !== 'string' || scope.length > 1000) throw Error('ui_invalid_command');
    const frames = input.frames;
    if (frames !== undefined && (input.action === 'close' || input.screenshot === false
      || !Number.isInteger(frames?.count) || frames.count < 2 || frames.count > 12
      || !Number.isInteger(frames.duration_ms) || frames.duration_ms < (frames.count - 1) * 100 || frames.duration_ms > 5000))
      throw Error('ui_invalid_frames');
    const delay = input.wait_ms ?? (frames ? 0 : 150);
    if (!Number.isInteger(delay) || delay < 0 || delay > 5000) throw Error('ui_invalid_wait');
    const next = input.then_click;
    if (next !== undefined && (input.action !== 'click' || typeof next?.name !== 'string' || !next.name.trim() || next.name.length > 200
      || !Number.isInteger(next.after_ms) || next.after_ms < 0 || next.after_ms > 5000)) throw Error('ui_invalid_then_click');
    if (input.action === 'scroll' && (!Number.isFinite(input.amount ?? 400) || Math.abs(input.amount ?? 400) > 4000)) throw Error('ui_invalid_scroll');
    let entry: Entry | undefined;
    if (input.action === 'open') {
      if (!['shell', 'widget'].includes(input.surface) || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.id)) throw Error('ui_invalid_target');
      // Reclaim outdated views of this draft before enforcing the session cap.
      for (const old of this.sessions.values()) {
        if (!old.busy && old.owner === owner && old.scope === scope && old.surface === input.surface
          && old.projectId === input.id && !old.current()) await this.close(old);
      }
      if (request.cancelled) throw Error('ui_cancelled');
      if (this.sessions.size + this.opening >= UI_INSPECTION_LIMIT) throw Error('ui_sessions_busy: close an existing test session');
      this.opening++;
      let opened: Awaited<ReturnType<UiInspections['openSurface']>>;
      try { opened = await this.openSurface(owner, scope, input, request.controller.signal); } finally { this.opening--; }
      if (owner.isDestroyed() || request.cancelled) { try { await opened.view.close(); } catch {} throw Error(request.cancelled ? 'ui_cancelled' : 'ui_owner_closed'); }
      const id = randomUUID(), errors: string[] = [];
      const consoleMessage = ({ level, message }: Electron.WebContentsConsoleMessageEventParams) => {
        if (level === 'error' && errors.length < 10) errors.push(message.slice(0, 1500));
      };
      const gone = () => { void this.close(entry!); };
      entry = { ...opened, owner, scope, id, surface: input.surface, projectId: input.id, busy: false, errors,
        cleanup: () => {
          opened.view.contents.removeListener('destroyed', gone);
          if (!opened.view.contents.isDestroyed()) opened.view.contents.removeListener('console-message', consoleMessage);
        } };
      opened.view.contents.once('destroyed', gone);
      opened.view.contents.on('console-message', consoleMessage);
      this.sessions.set(id, entry);
    } else {
      entry = this.sessions.get(input.session_id);
      // A preview can expire while the author is editing its files.
      if (!entry && input.action === 'close' && typeof input.session_id === 'string' && /^[a-f0-9-]{36}$/.test(input.session_id))
        return { status: 'closed', session_id: input.session_id };
      if (!entry || entry.owner !== owner || entry.scope !== scope) throw Error('ui_session_not_found: open a new test session');
    }
    request.entry = entry;
    if (request.cancelled) { await this.close(entry); throw Error('ui_cancelled'); }
    if (input.action === 'close') { await this.close(entry); return { status: 'closed', session_id: entry.id }; }
    if (entry.busy) throw Error('ui_session_busy');
    entry.busy = true; this.touch(entry);
    let firstClicked = false;
    try {
      if (request.cancelled) throw Error('ui_cancelled');
      if (!entry.current()) throw Error('ui_draft_changed: reopen the current draft');
      const contents = entry.view.contents;
      const checkRenderer = () => {
        const failure = entry.view.failure?.();
        if (failure || contents.isDestroyed()) throw Error(failure || 'ui_renderer_closed');
      };
      checkRenderer();
      const run = async (code: string) => {
        const result = await this.timed(entry!, contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code:
          `(async()=>{try{return {ok:true,value:await (${code})}}catch(error){return {ok:false,error:String(error?.message??error)}}})()` }])) as any;
        if (!result?.ok) throw Error(result?.error || 'ui_dom_failed');
        return result.value;
      };
      if (['click', 'fill'].includes(input.action) || input.action === 'scroll' && input.ref) {
        if (typeof input.ref !== 'string' || typeof input.snapshot_id !== 'string') throw Error('ui_element_ref_required');
        if (input.action === 'fill' && (typeof input.text !== 'string' || input.text.length > 10000)) throw Error('ui_invalid_text');
        const amount = input.direction === 'up' ? -Math.abs(input.amount ?? 400) : Math.abs(input.amount ?? 400);
        const locate = (ref: string, snapshot_id: string) => run(`(${previewDomTarget.toString()})(${JSON.stringify({ action: input.action, ref, snapshot_id, amount })})`) as Promise<{ x: number; y: number }>;
        const target = await locate(input.ref, input.snapshot_id);
        if (input.action === 'click') {
          const click = (point: { x: number; y: number }) => {
            contents.sendInputEvent({ type: 'mouseMove', ...point });
            contents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
            contents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
          };
          click(target);
          firstClicked = true;
          if (next) {
            await new Promise(resolve => setTimeout(resolve, next.after_ms));
            if (request.cancelled || !this.sessions.has(entry.id)) throw Error('ui_cancelled');
            checkRenderer();
            if (!entry.current()) throw Error('ui_draft_changed: reopen the current draft');
            const fresh = await run(`(${inspectPreviewDom.toString()})()`) as ReturnType<typeof inspectPreviewDom>;
            const buttons = fresh.elements.filter(e => (e.tag === 'button' || e.role === 'button') && e.name === next.name);
            if (fresh.truncated || buttons.length !== 1) throw Error('ui_button_not_unique');
            click(await locate(buttons[0].ref, fresh.snapshot_id));
          }
        } else if (input.action === 'fill') {
          await this.timed(entry, typeHumanText(contents, input.text, { clearFirst: true, humanTyping: false }, {
            get cancelled() { return request.cancelled; },
          }));
        }
      } else if (input.action === 'move_pointer') {
        const { points } = input;
        if (!Array.isArray(points) || !points.length || points.length > 32 || points.some(p =>
          !Number.isInteger(p?.x) || !Number.isInteger(p?.y) || p.x < 0 || p.y < 0 || p.x >= entry.width || p.y >= entry.height))
          throw Error('ui_invalid_pointer_path: use 1..32 integer points inside the preview in CSS pixels');
        for (const { x, y } of points) {
          if (request.cancelled || !this.sessions.has(entry.id)) throw Error('ui_cancelled');
          checkRenderer();
          contents.sendInputEvent({ type: 'mouseMove', x, y });
          // Give each point a frame so the renderer can observe the trail.
          await new Promise(resolve => setTimeout(resolve, 32));
        }
      } else if (input.action === 'scroll') {
        if (!Number.isFinite(input.amount ?? 400) || Math.abs(input.amount ?? 400) > 4000) throw Error('ui_invalid_scroll');
        await run(`window.scrollBy(0,${input.direction === 'up' ? -Math.abs(input.amount ?? 400) : Math.abs(input.amount ?? 400)})`);
      } else if (input.action === 'press_key') {
        contents.focus();
        if (!['Enter', 'Space', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Backspace'].includes(input.key)) throw Error('ui_invalid_key');
        contents.sendInputEvent({ type: 'keyDown', keyCode: input.key.replace(/^Arrow/, '') });
        if (input.key === 'Enter' || input.key === 'Space') contents.sendInputEvent({ type: 'char', keyCode: input.key === 'Enter' ? '\r' : ' ' });
        contents.sendInputEvent({ type: 'keyUp', keyCode: input.key.replace(/^Arrow/, '') });
      } else if (input.action === 'resize') {
        const size = inspectionSize(input, entry); await entry.view.resize(size.width, size.height, input.preset); Object.assign(entry, size);
      } else if (!['open', 'snapshot'].includes(input.action)) throw Error('ui_invalid_action');
      // Check ownership between frames. Reading and hashing the whole draft belongs outside the sampling loop.
      const current = () => {
        if (request.cancelled) return false;
        // A failed preview can destroy its window and drop the session before the next tile.
        checkRenderer();
        return this.sessions.get(entry!.id) === entry;
      };
      let capture;
      if (frames) capture = await this.timed(entry, capturePreviewFrames(contents, entry, frames, delay, current, input.include_frame_images === true));
      else await new Promise(resolve => setTimeout(resolve, delay));
      if (!current()) throw Error('ui_cancelled');
      if (!entry.current()) throw Error('ui_draft_changed: reopen the current draft');
      const dom = await run(`(${inspectPreviewDom.toString()})()`) as object;
      if (!capture && input.screenshot !== false) {
        const image = await this.timed(entry, capturePreviewFrame(contents, current));
        if (!image) throw Error('ui_capture_failed');
        capture = { preset: 'viewport', width: entry.width, height: entry.height, mime_type: 'image/png',
          screenshot_base64: image.resize({ width: entry.width, height: entry.height }).toPNG().toString('base64') };
      }
      checkRenderer();
      return { status: 'ready', session_id: entry.id, surface: entry.surface, id: entry.projectId, version: entry.version,
        data_source: 'sample', width: entry.width, height: entry.height, ...dom, errors: entry.errors,
        ...(next && { then_click: { name: next.name, status: 'sent' } }),
        sample_actions: entry.view.actions?.() ?? [],
        ...(capture && { captures: [capture] }) };
    } catch (error) {
      // The control may disappear between a snapshot and the next tool call.
      // Never replay the input against a different element, or reset the app.
      const code = error instanceof Error ? error.message.split(':')[0] : '';
      if (['ui_snapshot_stale', 'ui_element_stale', 'ui_element_hidden', 'ui_element_covered', 'ui_element_disabled', 'ui_button_not_unique'].includes(code))
        return { error: code, session_id: entry.id, message: (firstClicked ? 'Only the first click was sent. ' : 'No input sent. ')
          + 'Use action "snapshot" in this session and check the new controls before continuing.' };
      await this.close(entry);
      throw error;
    }
    finally { entry.busy = false; if (this.sessions.has(entry.id)) this.touch(entry); }
  }
  async stopOwner(owner: WebContents) {
    for (const request of this.requests.values()) if (request.owner === owner) {
      request.cancelled = true;
      request.controller.abort();
    }
    await Promise.all([...this.sessions.values()].filter(entry => entry.owner === owner).map(entry => this.close(entry)));
  }
}
