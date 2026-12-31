export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

// Desktop hosts this document on an isolated origin. The parent owns the
// session and handles token renewal. Only this call's result crosses back.
function desktopRequest<T>(url: string, options: RequestInit): Promise<T> {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const finish = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      port1.close();
    };
    const abort = () => { finish(); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { finish(); reject(new ApiError('timeout', 504)); }, url === '/api/assistant' ? 130000 : 90000);
    if (options.signal?.aborted) return abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    port1.onmessage = ({ data }) => {
      finish();
      if (data.error) reject(new ApiError(data.error, data.status));
      else resolve(data.result);
    };
    const mime = new Headers(options.headers).get('Content-Type');
    window.parent.postMessage({ type: 'panel-request', url, method: options.method || 'GET', body: options.body, mime }, '*', [port2]);
  });
}

export async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  if (location.protocol === 'chatter-admin:') return desktopRequest<T>(url, options);
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(body.error || `HTTP ${response.status}`, response.status);
  return body as T;
}
