import { apiFetch, captureDesktopRequestScope } from './api';
export type StoredFile = {
  filename: string;
  name: string;
  size_bytes: number;
  kind: 'document' | 'image' | 'audio' | 'video' | 'other';
  chatId: number | null;
  messageId: number | null;
  expiresAt: number | null;
  url: string;
};
type StoragePage = { files: StoredFile[]; more?: boolean };
export type StorageInfo = StoragePage & {
  config: { fileMiB: number; analysisMiB: number; onDemandExtensions?: string[] };
  usedBytes: number;
  limitMiB: number;
  total: number;
  totals: Record<StoredFile['kind'], number>;
};
export async function getStorage(
  offset: number,
  filter: string,
  kind: StoredFile['kind'] | null,
  signal: AbortSignal,
): Promise<StoragePage | StorageInfo> {
  const params = new URLSearchParams({
    limit: '50',
    offset: String(offset),
    query: filter,
    kind: kind ?? '',
  });
  const url = '/api/v1/storage?' + params;
  if (offset) return apiFetch<StoragePage>(url, { signal }, captureDesktopRequestScope());
  const data = await apiFetch<StorageInfo>(url, { signal }, captureDesktopRequestScope());
  if (data.more !== undefined) return data;
  // Older servers group every non-media attachment under "document".
  const documents = new Set([
    ...(data.config.onDemandExtensions ?? []),
    'pdf',
    'doc',
    'docx',
    'xls',
    'xlsx',
    'ppt',
    'pptx',
    'odt',
    'ods',
    'odp',
    'txt',
    'rtf',
    'md',
    'csv',
    'epub',
  ]);
  for (const file of data.files) {
    if (file.kind !== 'document') continue;
    const ext = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? '';
    if (/^(png|jpe?g|jfif|gif|webp|bmp|tiff?|heic|avif|svg)$/.test(ext)) file.kind = 'image';
    else if (/^(opus|aiff|wma|oga)$/.test(ext)) file.kind = 'audio';
    else if (/^(m4v|mpg|mpeg|wmv|flv)$/.test(ext)) file.kind = 'video';
    else if (!documents.has(ext)) file.kind = 'other';
  }
  data.totals = { document: 0, image: 0, audio: 0, video: 0, other: 0 };
  for (const file of data.files) data.totals[file.kind] += file.size_bytes;
  data.files = data.files.filter(
    (file) => (!kind || file.kind === kind) && file.name.toLowerCase().includes(filter.toLowerCase()),
  );
  data.total = data.files.length;
  return data;
}
export const deleteStoredFile = (filename: string) =>
  apiFetch<{ ok: boolean }>(`/api/v1/storage/files/${encodeURIComponent(filename)}`, { method: 'DELETE' });
