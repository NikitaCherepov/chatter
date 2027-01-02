import * as api from './api';

const base = '/api/v1/data/chatter';
export type ArchiveCounts = {
  chats: number; messages: number; files: number; bytes: number;
  memories: number; prompts: number; personas: number;
};
export type ArchivePreview = ArchiveCounts & { importId: string };

export async function exportArchive() {
  // Refresh expired credentials with the normal API client before the native download.
  await api.fetchMe();
  const access = api.loadTokens()?.access_token;
  const key = api.loadServerConnection()?.key;
  if (!access || !key) throw Error('session_expired');
  const filename = 'Chatter-' + new Date().toISOString().slice(0, 10) + '.zip';
  const result = await window.electronAPI.saveRemoteFile(filename, api.API_BASE + base + '/export', { access, key });
  if (result.error) throw new api.ApiError(400, result.error);
  return !result.canceled;
}

export const previewArchive = (file: File, signal: AbortSignal) =>
  api.apiFetch<ArchivePreview>(base + '/preview', {
    method: 'POST', body: file, signal, headers: { 'Content-Type': 'application/zip' },
  });

export const discardArchive = (importId: string) =>
  api.apiFetch(base + '/preview/' + encodeURIComponent(importId), { method: 'DELETE' });

export const importArchive = (importId: string) =>
  api.apiFetch<ArchiveCounts>(base + '/import', {
    method: 'POST', body: JSON.stringify({ importId }),
  });
