import { randomUUID } from 'node:crypto';
import { isDesktopOnline, sendIpcToDesktop, sendToDesktop } from '../ws-clients.js';
import { registerPendingPcConfirmation, deletePendingPcConfirmation } from './pc-command-confirmations.js';
import type { DesktopActionPayload } from '../types.js';

export type DesktopFileRead = { file_path: string; format?: 'image'; start_line?: number; max_lines?: number; line_numbers?: boolean };

/** Text and image reads share the same PC setting and confirmation card. */
export async function readDesktopFile(userId: number, payload: DesktopFileRead, options: {
  allowWithoutConfirmation: boolean; autoRejectHitl?: boolean; signal?: AbortSignal;
  onDesktopAction?: (action: DesktopActionPayload) => Promise<void> | void;
  waitForApproval: <T>(promise: Promise<T>) => Promise<T>;
}) {
  if (!isDesktopOnline(userId)) throw Error('desktop_not_connected');
  if (options.signal?.aborted) throw Error('operation_cancelled');
  if (options.allowWithoutConfirmation)
    return sendIpcToDesktop(userId, 'read_file', payload, 30000, options.signal);
  if (options.autoRejectHitl) throw Error('file_read_confirmation_required');
  const id = randomUUID();
  let rejectPending!: (error: Error) => void;
  const result = new Promise<any>((resolve, reject) => {
    rejectPending = reject;
    registerPendingPcConfirmation(id, { userId, kind: 'file_action', label: `read: ${payload.file_path}`,
      payload: { ipcType: 'read_file', ipcPayload: payload }, resolve, reject, createdAt: Date.now() });
  });
  // An abort can arrive while an asynchronous action sink is still delivering the card.
  void result.catch(() => {});
  const abort = () => rejectPending(Error('operation_cancelled'));
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    const action: DesktopActionPayload = { action: 'file_action_confirmation', value: {
      confirmation_id: id, action_type: 'read', file_path: payload.file_path,
      ...(payload.format === 'image' ? { format: 'image' } : { start_line: payload.start_line, max_lines: payload.max_lines }),
    } };
    if (options.onDesktopAction) {
      await options.onDesktopAction(action);
      if (isDesktopOnline(userId)) sendToDesktop(userId, { type: 'desktop_action', ...action });
    } else if (!sendToDesktop(userId, { type: 'desktop_action', ...action })) throw Error('confirmation_delivery_failed');
    return await options.waitForApproval(result);
  } finally {
    options.signal?.removeEventListener('abort', abort);
    const removed = deletePendingPcConfirmation(id);
    if (removed && options.signal?.aborted) sendToDesktop(userId, {
      type: 'desktop_action', action: 'confirmation_resolved', value: { confirmation_id: id, status: 'rejected' },
    });
  }
}
