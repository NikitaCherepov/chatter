import { contextBridge, ipcRenderer } from 'electron';

function subscribe<T>(channel: string, callback: (event: T) => void) {
  const listener = (_event: unknown, value: T) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

ipcRenderer.on('renderer:probe', (_event, sequence: number) => ipcRenderer.send('renderer:alive', sequence));

contextBridge.exposeInMainWorld('electronAPI', {
  rendererRecoveryEnable: () => ipcRenderer.invoke('renderer:recovery-enable'),
  platform: process.platform,
  desktopWidgetBounds: (scope: string, id: string, change?: import('./native-widget-windows').NativeBounds) =>
    ipcRenderer.invoke('widgets:desktop-bounds', scope, id, change),
  desktopWidgetRects: (_token: string, _name: string, items: import('./widget-native-tools-types').DesktopWidgetRect[]) =>
    ipcRenderer.invoke('widgets:desktop-rects', '', 'desktop', items),
  widgetDropTarget: (_name: string, point: Electron.Point) => ipcRenderer.invoke('widgets:drop-target', 'desktop', point),
  desktopWidgetAction: (action: import('./native-widget-windows').DesktopAction) => ipcRenderer.invoke('widgets:desktop-action', action),
  nativeWidgetState: () => ipcRenderer.invoke('widgets:native-state'),
  reviewNativeWidgetUpdate: (id: string) => ipcRenderer.invoke('widgets:native-review-update', id),
  onNativeWidgetStateChanged: (callback: () => void) => subscribe('widgets:native-state-changed', callback),
  chooseNativeWidgetPlacement: (id: string, labels: Record<string,string>) => ipcRenderer.invoke('widgets:native-placement', id, labels),
  moveNativeWidget: (position: { x: number; y: number }) => ipcRenderer.invoke('widgets:native-move', position),
  resizeNativeWidget: (size: unknown) => ipcRenderer.invoke('widgets:native-resize', size),
  resetNativeWidgetSize: () => ipcRenderer.invoke('widgets:native-reset-size'),
  fitNativeWidgetContent: (size: { width?: number; height: number }) => ipcRenderer.invoke('widgets:native-fit-content', size),
  closeNativeWidget: () => ipcRenderer.invoke('widgets:native-close'),
  sendWidgetNativeCommand: (token: string, command: import('./widget-native-tools-types').WidgetNativeCommand) =>
    ipcRenderer.invoke('widgets:native-command', token, command),
  onWidgetNativeEvent: (callback: (event: import('./widget-native-tools-types').WidgetNativeEvent) => void) =>
    subscribe('widgets:native-event', callback),
  openWidgetView: (token: string, connect: import('./embedded-widgets').ConnectWidgetView, fail: (error: unknown) => void) => {
    let close: (() => void) | undefined;
    const listener = ({ ports }: Electron.IpcRendererEvent, id: string) => {
      if (id !== token) return;
      close?.();
      close = undefined;
      const port = ports[0];
      if (!port) return;
      const view = connect(data => port.postMessage(data));
      port.onmessage = ({ data }: { data: unknown }) => view.receive(data);
      close = () => { port.close(); view.close(); };
    };
    ipcRenderer.on('widgets:view-card', listener);
    void ipcRenderer.invoke('widgets:open-view', token).catch(fail);
    return () => {
      ipcRenderer.removeListener('widgets:view-card', listener);
      close?.();
    };
  },
  prepareEmbeddedWidget: (payload: unknown) => ipcRenderer.invoke('widgets:prepare-dom', payload),
  embeddedWidgetStorage: (token: string, request: unknown) => ipcRenderer.invoke('widgets:dom-storage', token, request),
  releaseEmbeddedWidget: (token: string) => ipcRenderer.invoke('widgets:release-dom', token),
  onEmbeddedWidgetStorage: (callback: (event: unknown) => void) => subscribe('widgets:storage-changed', callback),
  onEmbeddedWidgetVisibility: (callback: (event: unknown) => void) => subscribe('widgets:visibility', callback),
  onNativeWidgetSpeech: (callback: (event: import('./native-widget-windows').NativeWidgetSpeechUpdate) => void) =>
    subscribe('widgets:native-speech', callback),
  onNativeWidgetResource: (callback: (event: unknown) => void) => subscribe('widgets:native-resource', callback),
});
