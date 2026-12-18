import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('themeInspection', {
  read: () => ipcRenderer.invoke('theme-inspection:read'),
  ready: () => ipcRenderer.send('theme-inspection:ready'),
});

