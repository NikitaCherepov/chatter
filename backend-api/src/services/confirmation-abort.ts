import { sendToDesktop } from '../ws-clients.js';

type Pending = { userId: number; reject: (error: Error) => void };
const detachAbortListener = new WeakMap<Pending, () => void>();

export function watchConfirmationAbort(
  id: string, pending: Pending, signal: AbortSignal | undefined, remove: (id: string) => boolean,
) {
  if (!signal) return;
  const abort = () => {
    if (!remove(id)) return;
    pending.reject(new Error('operation_cancelled'));
    sendToDesktop(pending.userId, {
      type: 'desktop_action',
      action: 'confirmation_resolved',
      value: { confirmation_id: id, status: 'rejected' },
    });
  };
  if (signal.aborted) {
    abort();
    return;
  }
  signal.addEventListener('abort', abort, { once: true });
  detachAbortListener.set(pending, () => signal.removeEventListener('abort', abort));
}

export function stopWatchingConfirmationAbort(pending: Pending) {
  detachAbortListener.get(pending)?.();
  detachAbortListener.delete(pending);
}
