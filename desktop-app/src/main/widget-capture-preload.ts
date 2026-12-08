import { contextBridge, ipcRenderer } from 'electron';

function subscribe(channel: string, callback: (value: any) => void) {
  const listener = (_event: unknown, value: unknown) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  widgetCaptureState: () => ipcRenderer.invoke('widgets:capture-state'),
  widgetCaptureReady: (sequence: number, error?: string) => ipcRenderer.invoke('widgets:capture-ready', sequence, error),
  onWidgetCaptureState: (callback: () => void) => subscribe('widgets:capture-state', callback),
  widgetCaptureRequest: (request: unknown) => ipcRenderer.invoke('widgets:capture-request', request),
  widgetCaptureCancelRequest: (id: string) => ipcRenderer.invoke('widgets:capture-cancel-request', id),
  widgetCaptureAction: (action: unknown) => ipcRenderer.invoke('widgets:capture-action', action),
  onWidgetCaptureProgress: (callback: (value: unknown) => void) => subscribe('widgets:capture-progress', callback),
  prepareEmbeddedWidget: (payload: unknown) => ipcRenderer.invoke('widgets:prepare-dom', payload),
  embeddedWidgetStorage: (token: string, request: unknown) => ipcRenderer.invoke('widgets:dom-storage', token, request),
  releaseEmbeddedWidget: (token: string) => ipcRenderer.invoke('widgets:release-dom', token),
  onEmbeddedWidgetStorage: (callback: (value: unknown) => void) => subscribe('widgets:storage-changed', callback),
  onEmbeddedWidgetVisibility: (callback: (value: unknown) => void) => subscribe('widgets:visibility', callback),
});
