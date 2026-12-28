import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { backgrounds, type AppearanceProfile } from './appearance-schema';
import { appearanceImageResponse, type LocalAppearanceStore } from './local-appearance';
import type { InspectionSurface } from './ui-inspection';
import { widgetCaptureWindowOptions } from './widget-capture';
import { InteractiveSample } from './interactive-sample';
import { parseCustomToolRegistration } from './custom-tool-registration';
import { compileEffect, EFFECT_SCHEME, effectDocument } from './native-effect-frame';

// Run the same effect frames as the chat, with only draft assets and disposable SDK data.
export async function inspectTheme(store: LocalAppearanceStore, profile: AppearanceProfile, dark: boolean,
  size: { width: number; height: number }, signal: AbortSignal, entry: string): Promise<InspectionSurface> {
  if (signal.aborted) throw Error('ui_cancelled');
  const program = profile.effectSource ? await compileEffect(profile.effectSource, profile.effectFiles) : undefined;
  if (signal.aborted) throw Error('ui_cancelled');
  const options = widgetCaptureWindowOptions(size.width, size.height, path.join(__dirname, 'theme-inspection-preload.js'));
  options.webPreferences.partition = 'theme-preview-' + randomUUID();
  const host = new BrowserWindow(options);
  const contents = host.webContents;
  const session = contents.session;
  const resources = new Set([...backgrounds(profile).map(bg => bg.image), ...Object.values(profile.artwork ?? {}), ...Object.values(profile.fonts ?? {})]);
  const origin = new URL(entry).origin;
  const close = () => { if (!host.isDestroyed()) host.destroy(); };
  host.once('closed', () => {
    session.protocol.unhandle('chatter-theme');
    if (program) session.protocol.unhandle(EFFECT_SCHEME);
    session.webRequest.onBeforeRequest(null);
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.on('will-download', event => event.preventDefault());
  session.webRequest.onBeforeRequest(({ url }, callback) => {
    const target = new URL(url);
    const local = origin === 'null' ? target.protocol === 'file:' : target.origin === origin ||
      (target.protocol === 'ws:' && 'http://' + target.host === origin && target.pathname === '/');
    callback({ cancel: !(local || target.protocol === 'data:' || target.protocol === 'blob:' ||
      (program && target.protocol === EFFECT_SCHEME + ':' && target.host === 'layer') ||
      (target.protocol === 'chatter-theme:' && resources.has(url))) });
  });
  session.protocol.handle('chatter-theme', request => appearanceImageResponse(request,
    key => key === store.assetHost && resources.has(request.url) ? store : undefined,
    from => from === origin || (origin === 'null' && from === 'file://')));
  contents.ipc.handle('theme-inspection:read', () => ({ profile, dark }));
  const actions: unknown[] = [];
  const record = (action: unknown) => { if (actions.length < 50) actions.push(action); };
  let failure: string | undefined;
  if (program) {
    const sample = new InteractiveSample();
    session.protocol.handle(EFFECT_SCHEME, request => effectDocument(request.url));
    contents.ipc.handle('theme-inspection:effect', (_, action, url) => {
      if (action === 'compile-effect') return program;
      if (action !== 'asset' || !resources.has(url)) throw Error('appearance_asset_unavailable');
      const { data, mimeType } = store.readAsset(url);
      return { data: new Uint8Array(data).buffer, mimeType };
    });
    contents.ipc.handle('theme-inspection:sample', (_, channel, value) => {
      if (channel === 'appearance-shell:request') record({ type: 'service', operation: value.operation });
      return sample.handle(channel, value)?.value;
    });
    contents.ipc.on('theme-inspection:action', (_, action) => record(action));
    contents.ipc.on('theme-inspection:register', (_, value) => {
      const registration = parseCustomToolRegistration(value);
      if (!registration) failure = 'effects.tsx · invalid tool registration';
      else record({ type: 'registerTools', names: registration.definitions.map(tool => tool.name) });
    });
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    // Settings mount on demand. Inspections never create desktop windows.
    const pending = new Set<string>(profile.wallpaper ? (program ? (program.wallpaper?.controller
      ? ['DesktopWallpaper', 'WindowOverlay'] : ['DesktopWallpaper']) : [])
      : program?.layers.filter(layer => layer !== 'SettingsOverlay' && layer !== 'DesktopOverlay' && layer !== 'DesktopWallpaper'));
    let mounted = false;
    timeout = setTimeout(() => reject(Error('ui_renderer_not_ready' +
      (pending.size ? ': effects.tsx · ' + [...pending].join(', ') : ''))), 15000);
    contents.ipc.on('theme-inspection:ready', (_, layer) => {
      if (layer) pending.delete(layer);
      else mounted = true;
      if (mounted && !pending.size) resolve();
    });
    contents.ipc.on('theme-inspection:failed', (_, message: string) => {
      failure ??= message.slice(0, 1500);
      reject(Error(failure));
    });
    contents.once('render-process-gone', () => reject(Error('ui_renderer_closed')));
    host.once('closed', () => reject(Error('ui_cancelled')));
  });
  signal.addEventListener('abort', close, { once: true });
  try {
    await Promise.all([ready, host.loadURL(entry)]);
    return { contents, close, failure: () => failure, actions: () => actions,
      resize: async (w, h) => { host.setContentSize(w, h); } };
  } catch (error) {
    close();
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', close);
  }
}

