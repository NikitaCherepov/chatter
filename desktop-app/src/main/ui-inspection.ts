import { randomUUID } from 'node:crypto';
import { capturePreviewFrame } from './preview-capture';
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
  private requests = new Map<string, { owner: WebContents; scope: string; cancelled: boolean; controller: AbortController; entry?: Entry }>();
  constructor(private openSurface: (owner: WebContents, scope: string, input: any, signal: AbortSignal) => Promise<{
    view: InspectionSurface; width: number; height: number; version: string; current: () => boolean;
  }>) {}
  private touch(entry: Entry) { clearTimeout(entry.timer); entry.timer = setTimeout(() => { void this.close(entry); }, UI_INSPECTION_TTL); }
  private async close(entry: Entry) {
    if (this.sessions.get(entry.id) !== entry) return;
    this.sessions.delete(entry.id); clearTimeout(entry.timer); entry.cleanup(); try { await entry.view.close(); } catch { /* Renderer failure must not prevent session cleanup. */ }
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
    const ownerClosed = () => { request.cancelled = true; request.controller.abort(); };
    const ownerNavigated = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) ownerClosed(); };
    owner.once('destroyed', ownerClosed); owner.on('did-start-navigation', ownerNavigated);
    try { return await this.runCommand(owner, scope, input, request); }
    finally { this.requests.delete(requestId); owner.removeListener('destroyed', ownerClosed); owner.removeListener('did-start-navigation', ownerNavigated); }
  }
  private async runCommand(owner: WebContents, scope: string, input: any, request: { cancelled: boolean; controller: AbortController; entry?: Entry }) {
    if (!input || typeof scope !== 'string' || scope.length > 1000) throw Error('ui_invalid_command');
    const delay = input.wait_ms ?? 150;
    if (!Number.isInteger(delay) || delay < 0 || delay > 5000) throw Error('ui_invalid_wait');
    if (input.action === 'scroll' && (!Number.isFinite(input.amount ?? 400) || Math.abs(input.amount ?? 400) > 4000)) throw Error('ui_invalid_scroll');
    let entry: Entry | undefined;
    if (input.action === 'open') {
      if (!['shell', 'widget'].includes(input.surface) || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.id)) throw Error('ui_invalid_target');
      if (this.sessions.size + this.opening >= 4) throw Error('ui_sessions_busy: close an existing test session');
      this.opening++;
      let opened: Awaited<ReturnType<UiInspections['openSurface']>>;
      try { opened = await this.openSurface(owner, scope, input, request.controller.signal); } finally { this.opening--; }
      if (owner.isDestroyed() || request.cancelled) { try { await opened.view.close(); } catch {} throw Error(request.cancelled ? 'ui_cancelled' : 'ui_owner_closed'); }
      const id = randomUUID(), errors: string[] = [];
      const consoleMessage = ({ level, message }: Electron.WebContentsConsoleMessageEventParams) => {
        if (level === 'error' && errors.length < 10) errors.push(message.slice(0, 1500));
      };
      const gone = () => { void this.close(entry!); };
      const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) gone(); };
      entry = { ...opened, owner, scope, id, surface: input.surface, projectId: input.id, busy: false, errors,
        cleanup: () => { owner.removeListener('destroyed', gone); owner.removeListener('did-start-navigation', navigate);
          if (!opened.view.contents.isDestroyed()) opened.view.contents.removeListener('console-message', consoleMessage); } };
      owner.once('destroyed', gone); owner.on('did-start-navigation', navigate); opened.view.contents.on('console-message', consoleMessage);
      this.sessions.set(id, entry);
    } else {
      entry = this.sessions.get(input.session_id);
      if (!entry || entry.owner !== owner || entry.scope !== scope) throw Error('ui_session_not_found: open a new test session');
    }
    request.entry = entry;
    if (request.cancelled) { await this.close(entry); throw Error('ui_cancelled'); }
    if (input.action === 'close') { await this.close(entry); return { status: 'closed', session_id: entry.id }; }
    if (entry.busy) throw Error('ui_session_busy');
    entry.busy = true; this.touch(entry);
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
        const target = await run(`(${previewDomTarget.toString()})(${JSON.stringify({ action: input.action, ref: input.ref, snapshot_id: input.snapshot_id, amount })})`) as { x: number; y: number };
        if (input.action === 'click') {
          contents.sendInputEvent({ type: 'mouseMove', ...target });
          contents.sendInputEvent({ type: 'mouseDown', ...target, button: 'left', clickCount: 1 });
          contents.sendInputEvent({ type: 'mouseUp', ...target, button: 'left', clickCount: 1 });
        } else if (input.action === 'fill') {
          await this.timed(entry, typeHumanText(contents, input.text, { clearFirst: true, humanTyping: false }, {
            get cancelled() { return request.cancelled; },
          }));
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
      await new Promise(resolve => setTimeout(resolve, delay));
      if (request.cancelled) throw Error('ui_cancelled');
      if (!entry.current()) throw Error('ui_draft_changed: reopen the current draft');
      checkRenderer();
      const dom = await run(`(${inspectPreviewDom.toString()})()`) as object;
      const image = input.screenshot === false ? undefined : await this.timed(entry, capturePreviewFrame(contents, () => this.sessions.get(entry!.id) === entry));
      checkRenderer();
      if (input.screenshot !== false && !image) throw Error('ui_capture_failed');
      return { status: 'ready', session_id: entry.id, surface: entry.surface, id: entry.projectId, version: entry.version,
        data_source: 'sample', width: entry.width, height: entry.height, ...dom, errors: entry.errors,
        sample_actions: entry.view.actions?.() ?? [],
        ...(image && { captures: [{ preset: 'viewport', width: entry.width, height: entry.height, mime_type: 'image/png',
          screenshot_base64: image.resize({ width: entry.width, height: entry.height }).toPNG().toString('base64') }] }) };
    } catch (error) { await this.close(entry); throw error; }
    finally { entry.busy = false; if (this.sessions.has(entry.id)) this.touch(entry); }
  }
  async stopOwner(owner: WebContents) { await Promise.all([...this.sessions.values()].filter(entry => entry.owner === owner).map(entry => this.close(entry))); }
}
