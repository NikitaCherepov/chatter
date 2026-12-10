/**
 * Shared in-memory store for pending DevOps command confirmations.
 * Used by ai.ts (registers) and server.ts (resolves/rejects via /approve endpoint).
 */

import { sendToDesktop } from '../ws-clients.js';
import { stopWatchingConfirmationAbort, watchConfirmationAbort } from './confirmation-abort.js';

export type PendingDevopsConfirmation = {
  userId: number;
  serverId: number;
  command: string;
  needsSudoPassword?: boolean;
  needsNewPassword?: boolean;
  execute?: (options?: { sudoPasswordOverride?: string; newPasswordOverride?: string }) => Promise<any>;
  resolve: (result: any) => void;
  reject: (err: Error) => void;
  createdAt: number;
};

const pendingConfirmations = new Map<string, PendingDevopsConfirmation>();

export const registerPendingConfirmation = (id: string, pending: PendingDevopsConfirmation, signal?: AbortSignal) => {
  pendingConfirmations.set(id, pending);
  watchConfirmationAbort(id, pending, signal, deletePendingConfirmation);
};

export const getPendingConfirmation = (id: string): PendingDevopsConfirmation | undefined => {
  return pendingConfirmations.get(id);
};

export const deletePendingConfirmation = (id: string): boolean => {
  const pending = pendingConfirmations.get(id);
  if (!pending) return false;
  stopWatchingConfirmationAbort(pending);
  return pendingConfirmations.delete(id);
};

// Auto-cleanup expired (5 min TTL)
setInterval(() => {
  const now = Date.now();
  for (const [id, pending] of pendingConfirmations) {
    if (now - pending.createdAt > 5 * 60 * 1000) {
      pending.reject(new Error('confirmation_expired'));
      deletePendingConfirmation(id);
      sendToDesktop(pending.userId, {
        type: 'desktop_action',
        action: 'confirmation_resolved',
        value: { confirmation_id: id, status: 'expired' },
      });
    }
  }
}, 30_000);
