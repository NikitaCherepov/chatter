import { screen, type BrowserWindow, type Point } from 'electron';

// Position the title bar near the drop, keeping the whole window on that display.
export function detachedBounds(width: number, point?: Point) {
  const height = 760;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return { width, height };
  const x = Math.round(point.x), y = Math.round(point.y);
  const area = screen.getDisplayNearestPoint({ x, y }).workArea;
  return {
    width: Math.min(width, area.width), height: Math.min(height, area.height),
    x: Math.max(area.x, Math.min(x - width / 2, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y - 36, area.y + area.height - height)),
  };
}

// An empty same-origin window hosts a React portal. Never load a second Chatter client.
export function configureChatWindows(owner: BrowserWindow, openLink: (url: string) => void, icon?: string,
  releaseHost?: (host: BrowserWindow) => void,
  widgetSlot?: (frame: string) => Electron.WindowOpenHandlerResponse | undefined,
  desktopSlot?: (frame: string) => Electron.WindowOpenHandlerResponse | undefined) {
  const hosts = new Map<string, BrowserWindow>();
  const desktopFrame = /^chatter-(?:(?:effect|wallpaper|widget)-display|widget-drag)-/;
  owner.webContents.setWindowOpenHandler(({ url, frameName, features }) => {
    if (url === 'about:blank' && desktopFrame.test(frameName))
      return desktopSlot?.(frameName) ?? { action: 'deny' };
    if (url === 'about:blank' && frameName.startsWith('chatter-widget-'))
      return widgetSlot?.(frameName) ?? { action: 'deny' };
    if (url !== 'about:blank' || !/^chatter-chat-(?:[1-9]\d*|(?:activity|terminal)[2-4]?|web:[1-9]\d*)$/.test(frameName)) {
      openLink(url);
      return { action: 'deny' };
    }
    const drop = /(?:^|,)left=(-?\d+),top=(-?\d+)/.exec(features);
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...detachedBounds(820, drop ? { x: Number(drop[1]), y: Number(drop[2]) } : undefined),
        minWidth: 420, minHeight: 420,
        title: 'Chatter', icon, backgroundColor: '#dfe6ef', autoHideMenuBar: true,
        webPreferences: { nodeIntegration: false, contextIsolation: true },
      },
    };
  });
  owner.webContents.on('did-create-window', (child, { frameName }) => {
    if (desktopFrame.test(frameName)) return;
    const id = frameName.slice('chatter-chat-'.length);
    hosts.set(id, child);
    child.once('close', () => {
      if (hosts.get(id) === child) hosts.delete(id);
      // A WebContentsView must leave its native parent before that window is destroyed.
      if (!owner.isDestroyed()) releaseHost?.(child);
    });
    const contents = child.webContents;
    contents.setWindowOpenHandler(({ url }) => {
      openLink(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      event.preventDefault();
      openLink(url);
    });
    contents.on('before-input-event', (event, input) => {
      if (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r')) event.preventDefault();
    });
  });
  return (pane: string, tabId: number, slot: string) => {
    const host = hosts.get(pane);
    const valid = pane === 'web:' + tabId && slot === 'workspace:' + tabId
      || /^activity[2-4]?$/.test(pane) && slot.startsWith('activity:');
    return valid && host && !host.isDestroyed() ? host : undefined;
  };
}
