/**
 * Shared in-memory store for pending visual click confirmations.
 * Used by ai.ts (registers) and server.ts (resolves/rejects via /approve endpoint).
 */

import { sendToDesktop } from '../ws-clients.js';
import { stopWatchingConfirmationAbort, watchConfirmationAbort } from './confirmation-abort.js';

export type PendingVisualClickConfirmation = {
  userId: number;
  signal?: AbortSignal;
  display_id: string;
  x: number;
  y: number;
  button: string;
  reason: string;
  resolve: (result: any) => void;
  reject: (err: Error) => void;
  createdAt: number;
};

const pendingConfirmations = new Map<string, PendingVisualClickConfirmation>();

export const registerPendingVisualClick = (id: string, pending: PendingVisualClickConfirmation, signal?: AbortSignal) => {
  pending.signal = signal;
  pendingConfirmations.set(id, pending);
  watchConfirmationAbort(id, pending, signal, deletePendingVisualClick);
};

export const getPendingVisualClick = (id: string): PendingVisualClickConfirmation | undefined => {
  return pendingConfirmations.get(id);
};

export const deletePendingVisualClick = (id: string): boolean => {
  const pending = pendingConfirmations.get(id);
  if (!pending) return false;
  stopWatchingConfirmationAbort(pending);
  return pendingConfirmations.delete(id);
};

// Auto-cleanup expired (60 sec TTL — short, because visual context changes fast)
setInterval(() => {
  const now = Date.now();
  for (const [id, pending] of pendingConfirmations) {
    if (now - pending.createdAt > 60 * 1000) {
      pending.reject(new Error('confirmation_expired'));
      deletePendingVisualClick(id);
      sendToDesktop(pending.userId, {
        type: 'desktop_action',
        action: 'confirmation_resolved',
        value: { confirmation_id: id, status: 'expired' },
      });
    }
  }
}, 15_000);
