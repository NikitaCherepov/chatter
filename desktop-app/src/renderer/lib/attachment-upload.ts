import { API_BASE, captureDesktopRequestScope, loadServerConnection, loadTokens, apiFetch } from './api';

/** XHR sends File directly; Chromium streams it without a renderer base64 copy. */
export async function uploadAttachment(
  file: File,
  ttlDays: number,
  signal?: AbortSignal,
  progress?: (percent: number) => void,
): Promise<{ uploadId: string; analyzed: boolean }> {
  // Refresh authorization through the existing API client before starting a large request.
  const current = captureDesktopRequestScope();
  await apiFetch('/api/v1/storage/limits', {}, current);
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
