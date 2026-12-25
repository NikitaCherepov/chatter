import { contextBridge, ipcRenderer } from 'electron';
import type { AppearanceProfile } from './appearance-schema';
import type { RuntimeRequest } from './runtime-services-types';
import type { ThemeStorageRequest, ThemeStorageSnapshot } from './theme-storage-types';

// No desktop API. Each handler belongs only to this disposable inspection window.
const inspection = {
  read: (): Promise<{ profile: AppearanceProfile; dark: boolean }> => ipcRenderer.invoke('theme-inspection:read'),
  effect: (action: string, payload?: Record<string, unknown>) =>
    ipcRenderer.invoke('theme-inspection:effect', action, payload?.url),
  async storage(request: ThemeStorageRequest): Promise<ThemeStorageSnapshot> {
    const reply = await ipcRenderer.invoke('theme-inspection:sample', 'appearance-shell:storage', { request });
    if (!reply?.snapshot) throw Error(reply?.error ?? 'theme_storage_unavailable');
    return reply.snapshot;
  },
  async service(request: RuntimeRequest): Promise<unknown> {
    const reply = await ipcRenderer.invoke('theme-inspection:sample', 'appearance-shell:request', request);
    if (!reply || reply.error) throw Error(reply?.error ?? 'runtime_unavailable');
    return reply.result;
  },
  action: (value: unknown) => ipcRenderer.send('theme-inspection:action', value),
  register: (value: unknown) => ipcRenderer.send('theme-inspection:register', value),
  ready: (layer?: string) => ipcRenderer.send('theme-inspection:ready', layer),
  failed: (message: string) => ipcRenderer.send('theme-inspection:failed', message),
};
export type ThemeInspection = typeof inspection;
contextBridge.exposeInMainWorld('themeInspection', inspection);

