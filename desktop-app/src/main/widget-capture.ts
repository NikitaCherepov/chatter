import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { BrowserWindow, WebContents, Session } from 'electron';
import { EmbeddedWidgets, EMBEDDED_WIDGET_SCHEME } from './embedded-widgets';
import { ThemeStorage } from './theme-storage';
import { WIDGET_PRESETS } from './widget-shape';
import { WidgetStore } from './widgets';
import type { AppearanceBridgeRequest, AppearanceShellState } from './appearance-shell-types';

export type WidgetCaptureState = {
  id: string; scope: string; version: string; sequence: number; preset: typeof WIDGET_PRESETS[number];
  project: NonNullable<ReturnType<WidgetStore['preview']>['profile']['shell']>;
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
  prepare(contents: WebContents, payload: any) {
    const job = this.job(contents);
    if (payload?.scope !== job.state.scope || payload?.instanceId !== job.state.state.widget?.instanceId) throw Error('widget_capture_unavailable');
    return this.options.embedded.prepareAsync(contents, job.state.project, job.storageId, undefined, job.storage);
  }
  ready(contents: WebContents, sequence: number, error?: string) {
    const job = this.job(contents);
    if (job.state.sequence !== sequence) return;
    if (error) job.cancel(Error(String(error).slice(0, 1000)));
    else job.ready?.resolve(undefined);
  }
  request(contents: WebContents, request: AppearanceBridgeRequest) {
    const job = this.job(contents);
    if (!request || typeof request.requestId !== 'string' || job.requests.has(request.requestId) || job.requests.size >= 4) throw Error('widget_capture_request_invalid');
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
    job.owner.send('widgets:capture-workspace', { id: job.id, state: job.state.state, channel: 'action', value: action });
  }
  cancel(owner: WebContents, id?: string) {
    for (const job of this.jobs.values()) if (job.owner === owner && (id === undefined || job.id === id)) job.cancel(Error('widget_capture_cancelled'));
  }
  async capture(owner: WebContents, input: { id: string; scope: string; projectId: string; version: string; screenshots: string; waitMs: number; state: AppearanceShellState }) {
    if (this.jobs.size) throw Error('widget_capture_busy');
    if (!/^[a-f0-9-]{36}$/.test(input.id)) throw Error('widget_capture_invalid');
    const presets = input.screenshots === 'all' ? [...WIDGET_PRESETS] : WIDGET_PRESETS.filter(item => item.id === input.screenshots);
    if (!presets.length || !Number.isInteger(input.waitMs) || input.waitMs < 0 || input.waitMs > 5000) throw Error('widget_capture_invalid');
    const store = this.options.store(owner), draft = store.preview(input.projectId);
    if (draft.version !== input.version) throw Error('widget_draft_changed');
    if (!input.state.widget || input.state.widget.projectId !== input.projectId) throw Error('widget_capture_invalid');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-widget-capture-'));
    const storage = new ThemeStorage(directory), storageId = 'capture-' + randomUUID();
    let window: BrowserWindow;
    try {
      const installed = store.load(input.scope).instances.find(item => item.projectId === input.projectId);
      if (installed) for (const [key, value] of Object.entries(this.options.storage.read(store.storageId(input.scope, installed.id)).values))
        storage.request(storageId, { operation: 'set', key, value });
      window = this.options.create(presets[0].width, presets[0].height);
    } catch (error) { fs.rmSync(directory, { recursive: true, force: true }); throw error; }
    let rejectCancelled!: (error: Error) => void;
    const cancelled = new Promise<never>((_resolve, reject) => { rejectCancelled = reject; });
    void cancelled.catch(() => {});
    const job: Job = { id: input.id, owner, window, state: { id: input.id, scope: input.scope, version: draft.version,
      sequence: 0, preset: presets[0], project: draft.profile.shell!, state: input.state }, storage, directory, storageId,
      requests: new Map(), cancel: rejectCancelled };
    this.jobs.set(job.id, job);
    const closed = () => job.cancel(Error('widget_capture_cancelled'));
    const failed = () => job.cancel(Error('widget_capture_renderer_failed'));
    const ownerNavigated = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) closed(); };
    owner.once('destroyed', closed); owner.on('did-start-navigation', ownerNavigated);
    window.once('closed', closed); window.webContents.once('render-process-gone', failed);
    const timeout = setTimeout(() => job.cancel(Error('widget_capture_timeout')), 40000);
    const wait = <T>(promise: Promise<T>) => Promise.race([promise, cancelled]);
    try {
      const session = window.webContents.session;
      if (!this.sessions.has(session)) {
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
        await wait(new Promise(resolve => setTimeout(resolve, input.waitMs)));
        const image = await wait(window.webContents.capturePage());
        const [width, height] = window.getContentSize();
        if (width !== preset.width || height !== preset.height) throw Error('widget_capture_size_mismatch');
        captures.push({ preset: preset.id, width: preset.width, height: preset.height, mime_type: 'image/png',
          // capturePage returns device pixels on HiDPI displays; the tool's sizes are CSS pixels.
          screenshot_base64: image.resize({ width: preset.width, height: preset.height }).toPNG().toString('base64') });
      }
      if (store.preview(input.projectId).version !== draft.version) throw Error('widget_draft_changed');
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
