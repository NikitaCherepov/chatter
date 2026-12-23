import { apiFetch } from './api';
export type StoredFile = {
  filename: string;
  name: string;
  size_bytes: number;
  kind: 'document' | 'image' | 'audio' | 'video';
  chatId: number | null;
  messageId: number | null;
  expiresAt: number | null;
  url: string;
};
export type StorageInfo = {
  config: { fileMiB: number; analysisMiB: number };
  usedBytes: number;
  limitMiB: number;
  files: StoredFile[];
};
export const getStorage = (signal?: AbortSignal) => apiFetch<StorageInfo>('/api/v1/storage', { signal });
export const deleteStoredFile = (filename: string) =>
  apiFetch<{ ok: boolean }>(`/api/v1/storage/files/${encodeURIComponent(filename)}`, { method: 'DELETE' });
