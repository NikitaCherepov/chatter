import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { backgrounds, type AppearanceProfile } from './appearance-schema';
import { appearanceImageResponse, type LocalAppearanceStore } from './local-appearance';
import type { InspectionSurface } from './ui-inspection';
import { widgetCaptureWindowOptions } from './widget-capture';

// Native themes have no executable project. Run the real chat renderer without the desktop bridge.
export async function inspectTheme(store: LocalAppearanceStore, profile: AppearanceProfile, dark: boolean,
  size: { width: number; height: number }, signal: AbortSignal, entry: string): Promise<InspectionSurface> {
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
      (target.protocol === 'chatter-theme:' && resources.has(url))) });
  });
  session.protocol.handle('chatter-theme', request => appearanceImageResponse(request,
    key => key === store.assetHost && resources.has(request.url) ? store : undefined,
    from => from === origin || (origin === 'null' && from === 'file://')));
  contents.ipc.handle('theme-inspection:read', () => ({ profile, dark }));
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    timeout = setTimeout(() => reject(Error('ui_renderer_not_ready')), 15000);
    contents.ipc.once('theme-inspection:ready', () => resolve());
    contents.once('render-process-gone', () => reject(Error('ui_renderer_closed')));
    host.once('closed', () => reject(Error('ui_cancelled')));
  });
  signal.addEventListener('abort', close, { once: true });
  try {
    await Promise.all([ready, host.loadURL(entry)]);
    return { contents, close, resize: async (w, h) => { host.setContentSize(w, h); } };
  } catch (error) {
    close();
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', close);
  }
}

