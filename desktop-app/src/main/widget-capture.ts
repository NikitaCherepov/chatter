import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { BrowserWindow, WebContents, Session } from 'electron';
import { EmbeddedWidgets, EMBEDDED_WIDGET_SCHEME } from './embedded-widgets';
import { ThemeStorage } from './theme-storage';
import { InteractiveSample } from './interactive-sample';
import { cloneThemeStorageValue } from './theme-storage-types';
import { UI_INSPECTION_LIMIT, type InspectionSurface } from './ui-inspection';
import { WIDGET_PRESETS, WIDGET_PREVIEW_PRESETS } from './widget-shape';
import { compileEffect, EFFECT_SCHEME, effectDocument } from './native-effect-frame';
import { widgetEffectProfile } from './widget-effects';
import { WidgetStore } from './widgets';
import type { AppearanceBridgeRequest, AppearanceShellState } from './appearance-shell-types';

export type WidgetCaptureEffectRequest = { method: 'widget-effect'; action: string; url?: unknown };
export type WidgetCaptureState = {
  id: string; scope: string; version: string; sequence: number; preset: Omit<typeof WIDGET_PREVIEW_PRESETS[number], 'width' | 'height'> & { width: number; height: number };
  profile: ReturnType<WidgetStore['preview']>['profile'];
  state: AppearanceShellState;
};
export function widgetCaptureWindowOptions(width: number, height: number, preload: string) {
  return { width, height, useContentSize: true, frame: false, show: false,
    skipTaskbar: true, focusable: false, resizable: false,
    webPreferences: { preload, partition: 'widget-capture', contextIsolation: true, sandbox: true,
      nodeIntegration: false, offscreen: true, backgroundThrottling: false, zoomFactor: 1 },
  };
}
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
type Job = {
  id: string; owner: WebContents; window: BrowserWindow; state: WidgetCaptureState;
  storage: ThemeStorage; directory: string; storageId: string;
  failure?: string; sample?: InteractiveSample; actions: unknown[];
  ready?: Pending; requests: Map<string, Pending>; cancel: (error: Error) => void;
};

/** A private renderer of the actual widget. Captures its entire viewport, never the user's UI. */
export class WidgetCaptures {
  private jobs = new Map<string, Job>();
  private sessions = new WeakSet<Session>();
  constructor(private options: {
    create: (width: number, height: number) => BrowserWindow;
    load: (window: BrowserWindow) => Promise<void>;
    store: (owner: WebContents) => WidgetStore;
    storage: ThemeStorage; embedded: EmbeddedWidgets;
  }) {}
  owns(contents: WebContents) { return [...this.jobs.values()].some(job => job.window.webContents === contents); }
  private job(contents: WebContents) {
    const job = [...this.jobs.values()].find(job => job.window.webContents === contents);
    if (!job) throw Error('widget_capture_unavailable');
    return job;
  }
  state(contents: WebContents) { return this.job(contents).state; }
  async prepare(contents: WebContents, payload: any) {
    const job = this.job(contents);
    if (payload?.scope !== job.state.scope || payload?.instanceId !== job.state.state.widget?.instanceId) throw Error('widget_capture_unavailable');
    const prepared = await this.options.embedded.prepareAsync(contents, job.state.profile.shell!, job.storageId, undefined, job.storage);
    prepared.viewKey = JSON.stringify([job.state.scope, 'preview-' + job.id]);
    return prepared;
  }
  ready(contents: WebContents, sequence: number, error?: string) {
    const job = this.job(contents);
    if (job.state.sequence !== sequence) return;
    if (error) { job.failure = String(error).slice(0, 1000); job.cancel(Error(job.failure)); }
    else job.ready?.resolve(undefined);
  }
  request(contents: WebContents, request: AppearanceBridgeRequest | WidgetCaptureEffectRequest) {
    const job = this.job(contents);
    if (request?.method === 'widget-effect') {
      // Compile only the immutable draft selected by this job, never renderer-provided code.
      const effect = widgetEffectProfile(job.state.profile);
      if (effect && request.action === 'compile-effect') return compileEffect(effect.effectSource!, effect.effectFiles, true);
      if (effect && request.action === 'asset' && typeof request.url === 'string'
        && effect.effectAssets?.some(file => effect.artwork?.[file] === request.url)) {
        const { data, mimeType } = this.options.store(job.owner).projects.readAsset(request.url);
        return { data: new Uint8Array(data).buffer, mimeType };
      }
      throw Error('widget_capture_effect_unavailable');
    }
    if (!request || typeof request.requestId !== 'string' || job.requests.has(request.requestId) || job.requests.size >= 4) throw Error('widget_capture_request_invalid');
    if (job.sample) {
      const reply = job.sample.handle('appearance-shell:request', request)?.value as any;
      return reply?.error ? Promise.reject(Error(reply.error)) : Promise.resolve(reply?.result);
    }
    return new Promise<unknown>((resolve, reject) => {
      job.requests.set(request.requestId, { resolve, reject });
      job.owner.send('widgets:capture-workspace', { id: job.id, state: job.state.state, channel: 'request', value: request });
    });
  }
  cancelRequest(contents: WebContents, id: string) {
    const job = this.job(contents);
    job.requests.get(id)?.reject(Error('runtime_canceled')); job.requests.delete(id);
    job.owner.send('widgets:capture-workspace', { id: job.id, channel: 'cancel', value: id });
  }
  reply(owner: WebContents, payload: any) {
    const job = this.jobs.get(payload?.id);
    if (!job || job.owner !== owner || job.window.isDestroyed()) return;
    if (payload.progress) job.window.webContents.send('widgets:capture-progress', { requestId: payload.requestId, event: payload.progress });
    else {
      const pending = job.requests.get(payload.requestId);
      job.requests.delete(payload.requestId);
      if (payload.error) pending?.reject(Error(String(payload.error)));
      else pending?.resolve(payload.result);
    }
  }
  action(contents: WebContents, action: unknown) {
    const job = this.job(contents);
    if (job.sample) { if (job.actions.length < 50) job.actions.push(action); return; }
    job.owner.send('widgets:capture-workspace', { id: job.id, state: job.state.state, channel: 'action', value: action });
  }
  cancel(owner: WebContents, id?: string) {
    for (const job of this.jobs.values()) if (job.owner === owner && (id === undefined || job.id === id)) job.cancel(Error('widget_capture_cancelled'));
  }
  async openInspection(owner: WebContents, input: Parameters<WidgetCaptures['capture']>[1]): Promise<InspectionSurface> {
    let deliver!: (view: InspectionSurface) => void, reject!: (error: Error) => void, release!: () => void;
    const opened = new Promise<InspectionSurface>((resolve, failed) => { deliver = resolve; reject = failed; });
    const released = new Promise<void>(resolve => { release = resolve; });
    const running = this.capture(owner, { ...input, sample: true }, async surface => {
      deliver({ ...surface, close: async () => { release(); await running; } });
      await released;
    });
    void running.catch(error => { reject(error); });
    return opened;
  }
  async capture(owner: WebContents, input: { id: string; scope: string; projectId: string; version: string; screenshots: string; waitMs: number; state: AppearanceShellState; sample?: boolean; installedOnly?: boolean }, inspect?: (surface: InspectionSurface) => Promise<void>) {
    if (!/^[a-f0-9-]{36}$/.test(input.id)) throw Error('widget_capture_invalid');
    // Each inspection holds its own window and scratch storage until close.
    // Include one-shot screenshots in the same budget and never reuse a live job ID.
    if (this.jobs.has(input.id) || this.jobs.size >= UI_INSPECTION_LIMIT) throw Error('widget_capture_busy');
    const layout = inspect && input.state.widget?.layout;
    const presets = layout
      ? WIDGET_PREVIEW_PRESETS.filter(p => p.id === input.screenshots).map(p => ({ ...p, width: layout.width, height: layout.height }))
      : WIDGET_PRESETS.filter(p => input.screenshots === 'all' || p.id === input.screenshots);
    if (!presets.length || !Number.isInteger(input.waitMs) || input.waitMs < 0 || input.waitMs > 5000) throw Error('widget_capture_invalid');
    const store = this.options.store(owner), draft = store.preview(input.projectId, input.installedOnly);
    if (draft.version !== input.version) throw Error('widget_draft_changed');
    if (!input.state.widget || input.state.widget.projectId !== input.projectId) throw Error('widget_capture_invalid');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-widget-capture-'));
    const storage = new ThemeStorage(directory), storageId = 'capture-' + randomUUID();
    let window: BrowserWindow;
    try {
      // Disposable previews use fixtures only. Loading the live layout also
      // parses every other draft in the library.
      const installed = input.sample ? undefined : store.load(input.scope).instances.find(item => item.projectId === input.projectId);
      if (installed) for (const [key, value] of Object.entries(this.options.storage.read(store.storageId(input.scope, installed.id)).values))
        storage.request(storageId, { operation: 'set', key, value });
      window = this.options.create(presets[0].width, presets[0].height);
    } catch (error) { fs.rmSync(directory, { recursive: true, force: true }); throw error; }
    let rejectCancelled!: (error: Error) => void;
    const cancelled = new Promise<never>((_resolve, reject) => { rejectCancelled = reject; });
    void cancelled.catch(() => {});
    const job: Job = { id: input.id, owner, window, state: { id: input.id, scope: input.scope, version: draft.version,
      sequence: 0, preset: presets[0], profile: draft.profile, state: input.state }, storage, directory, storageId,
      requests: new Map(), actions: [], sample: input.sample ? new InteractiveSample(draft.profile.shell!.files['widget.json']) : undefined, cancel: rejectCancelled };
    if (job.sample) {
      const reply = job.sample.handle('appearance-shell:storage', { request: { operation: 'read' } })?.value as any;
      for (const [key, value] of Object.entries(reply?.snapshot?.values ?? {})) storage.request(storageId, { operation: 'set', key, value: cloneThemeStorageValue(value) });
    }
    this.jobs.set(job.id, job);
    const closed = () => job.cancel(Error('widget_capture_cancelled'));
    const failed = () => job.cancel(Error('widget_capture_renderer_failed'));
    const ownerNavigated = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) closed(); };
    owner.once('destroyed', closed); owner.on('did-start-navigation', ownerNavigated);
    window.once('closed', closed); window.webContents.once('render-process-gone', failed); window.webContents.once('unresponsive', failed);
    const timeout = setTimeout(() => job.cancel(Error('widget_capture_timeout')), inspect ? 600_000 : 40000);
    const wait = <T>(promise: Promise<T>) => Promise.race([promise, cancelled]);
    try {
      const session = window.webContents.session;
      if (!this.sessions.has(session)) {
        session.protocol.handle(EFFECT_SCHEME, request => effectDocument(request.url));
        session.protocol.handle(EMBEDDED_WIDGET_SCHEME, request => this.options.embedded.response(request.url));
        session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
        this.sessions.add(session);
      }
      let ready = new Promise<unknown>((resolve, reject) => { job.ready = { resolve, reject }; });
      await wait(this.options.load(window));
      window.webContents.setZoomFactor(1);
      const captures = [];
      for (let index = 0; index < presets.length; index++) {
        const preset = presets[index];
        if (index) {
          ready = new Promise((resolve, reject) => { job.ready = { resolve, reject }; });
          job.state = { ...job.state, sequence: index, preset };
          window.setContentSize(preset.width, preset.height);
          window.webContents.send('widgets:capture-state');
        }
        await wait(ready);
        if (inspect) {
          await wait(inspect({ contents: window.webContents, failure: () => job.failure, actions: () => job.actions,
            close: () => {},
            resize: async (width, height, presetId) => {
              const nextReady = new Promise((resolve, reject) => { job.ready = { resolve, reject }; });
              // A width/height-only resize keeps the current host context.
              const preset = WIDGET_PREVIEW_PRESETS.find(item => item.id === presetId) ?? job.state.preset;
              job.state = { ...job.state, sequence: job.state.sequence + 1, preset: { ...preset, width, height } };
              window.setContentSize(width, height); window.webContents.send('widgets:capture-state');
              await wait(nextReady);
            },
          }));
          return { version: draft.version, captures: [] };
        }
        await wait(new Promise(resolve => setTimeout(resolve, input.waitMs)));
        const image = await wait(window.webContents.capturePage());
        const [width, height] = window.getContentSize();
        if (width !== preset.width || height !== preset.height) throw Error('widget_capture_size_mismatch');
        captures.push({ preset: preset.id, width: preset.width, height: preset.height, mime_type: 'image/png',
          // capturePage returns device pixels on HiDPI displays; the tool's sizes are CSS pixels.
          screenshot_base64: image.resize({ width: preset.width, height: preset.height }).toPNG().toString('base64') });
      }
      if (store.preview(input.projectId, input.installedOnly).version !== draft.version) throw Error('widget_draft_changed');
      return { version: draft.version, captures };
    } finally {
      clearTimeout(timeout); this.jobs.delete(job.id);
      owner.removeListener('destroyed', closed); owner.removeListener('did-start-navigation', ownerNavigated);
      for (const pending of job.requests.values()) pending.reject(Error('widget_capture_cancelled'));
      if (!owner.isDestroyed()) owner.send('widgets:capture-workspace', { id: job.id, channel: 'dispose' });
      if (!window.isDestroyed()) { this.options.embedded.releaseOwner(window.webContents); window.destroy(); }
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
}
