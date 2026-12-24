import { API_BASE, ApiError, type ChatSendDocument, captureDesktopRequestScope, loadServerConnection, loadTokens, apiFetch } from './api';
import { ALLOWED_DOC_EXTENSIONS, MAX_DOC_SIZE, fileToBase64, getExt, type DocumentItem } from './attachment-files';

export type AttachmentLimits = { fileMiB: number; analysisMiB: number; onDemandExtensions?: string[] };

export async function attachmentLimits(current = captureDesktopRequestScope()) {
  try {
    return (await apiFetch<{ config: AttachmentLimits }>('/api/v1/storage/limits', {}, current)).config;
  } catch (error) {
    if (error instanceof ApiError && [404, 405].includes(error.status)) return null;
    throw error;
  }
}

export function discardUploads(documents?: ChatSendDocument[]) {
  for (const doc of documents ?? []) {
    if (doc.uploadId) void apiFetch('/api/v1/storage/uploads/' + encodeURIComponent(doc.uploadId), { method: 'DELETE' }).catch(() => {});
  }
}

// Only called on send. Keep temporary server IDs out of the local draft, including on retries.
export async function uploadDocuments(
  items: DocumentItem[], ttlDays: number, signal: AbortSignal, progress: (item: DocumentItem, percent: number) => void,
) {
  const current = captureDesktopRequestScope();
  const documents: ChatSendDocument[] = [];
  try {
    // Refresh authorization and detect servers predating streamed attachments.
    const limits = await attachmentLimits(current);
    for (const item of items) {
      signal.throwIfAborted();
      if (!current()) throw Error('upload_failed');
      const { file, filename } = item;
      progress(item, 0);
      if (limits) {
        if (file.size > limits.fileMiB * 1024 * 1024) throw Error('file_too_large');
        const { uploadId } = await uploadAttachment(file, ttlDays, signal, percent => progress(item, percent));
        documents.push({ uploadId, filename });
      } else {
        const ext = getExt(filename);
        if (!ALLOWED_DOC_EXTENSIONS.includes(ext) || ['zip', '7z', 'rar', 'tar', 'gz', 'pptx', 'odt', 'ods', 'mp3', 'mp4', 'wav'].includes(ext))
          throw Error('unsupported');
        if (file.size > MAX_DOC_SIZE) throw Error('documentTooLarge');
        const data = await fileToBase64(file);
        documents.push({ base64: data.split(',')[1] || data, filename });
      }
    }
    signal.throwIfAborted();
    if (!current()) throw Error('upload_failed');
    return documents;
  } catch (error) {
    if (current()) discardUploads(documents);
    throw error;
  }
}

/** XHR sends File directly; Chromium streams it without a renderer base64 copy. */
function uploadAttachment(
  file: File,
  ttlDays: number,
  signal?: AbortSignal,
  progress?: (percent: number) => void,
): Promise<{ uploadId: string; analyzed: boolean }> {
  const current = captureDesktopRequestScope();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const cleanup = () => signal?.removeEventListener('abort', abort);
    request.open(
      'POST',
      `${API_BASE}/api/v1/storage/uploads?name=${encodeURIComponent(file.name)}&ttlDays=${ttlDays}`,
    );
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    const tokens = loadTokens();
    if (tokens?.access_token) request.setRequestHeader('Authorization', `Bearer ${tokens.access_token}`);
    const connection = loadServerConnection();
    if (connection?.key) request.setRequestHeader('X-Chatter-Server-Key', connection.key);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) progress?.(Math.round((event.loaded * 100) / event.total));
    };
    request.onload = () => {
      cleanup();
      let body: any;
      try {
        body = JSON.parse(request.responseText);
      } catch {
        reject(new Error('upload_failed'));
        return;
      }
      if (!current()) {
        reject(new Error('upload_failed'));
        return;
      }
      if (request.status >= 200 && request.status < 300 && typeof body.uploadId === 'string') resolve(body);
      else
        reject(
          new Error(
            ['file_too_large', 'user_storage_full', 'server_storage_full', 'upload_expired'].includes(body.error)
              ? body.error
              : 'upload_failed',
          ),
        );
    };
    request.onerror = () => {
      cleanup();
      reject(new Error('upload_failed'));
    };
    request.onabort = () => {
      cleanup();
      reject(new DOMException('Upload canceled', 'AbortError'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    request.send(file);
  });
}

export const storageAttachmentErrorCodes = [
  'file_too_large',
  'user_storage_full',
  'server_storage_full',
  'upload_expired',
  'upload_failed',
];
