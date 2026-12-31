import { randomUUID } from 'node:crypto';

type PackageId = 'd3-edge' | 'e5-small';
export const desktopModelsEnabled = () => process.env.CHATTER_LOCAL_DESKTOP === '1' && !!process.send && process.connected;

type Reply = { type: 'model-result'; request: string; result?: unknown; error?: string };
const pending = new Map<string, (reply?: Reply) => void>();

// This channel belongs to the bundled desktop process, never to a remote WebSocket client.
if (desktopModelsEnabled()) {
  process.on('message', (message: any) => {
    if (message?.type === 'model-result') pending.get(message.request)?.(message);
  });
  process.once('disconnect', () => { for (const finish of pending.values()) finish(); });
}

export async function desktopModel<T>(id: PackageId, payload: unknown, signal?: AbortSignal): Promise<T> {
  if (!desktopModelsEnabled()) throw Error('desktop_model_unavailable');
  const request = randomUUID();
  const stop = AbortSignal.any([AbortSignal.timeout(120000), ...(signal ? [signal] : [])]);
  stop.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    function finish(reply?: Reply) {
      if (!pending.delete(request)) return;
      stop.removeEventListener('abort', cancel);
      if (!reply || reply.error) reject(stop.reason ?? Error(reply?.error || 'desktop_model_unavailable'));
      else resolve(reply.result as T);
    }
    function cancel() {
      finish();
      if (process.connected) process.send!({ type: 'model-cancel', request }, () => {});
    }
    pending.set(request, finish);
    stop.addEventListener('abort', cancel, { once: true });
    try {
      process.send!({ type: 'model-run', id, request, payload }, (error: Error | null) => { if (error) finish(); });
    } catch { finish(); }
  });
}

export const desktopModelInstalled = (id: PackageId) =>
  desktopModel<boolean>(id, null, AbortSignal.timeout(3000)).catch(() => false);
