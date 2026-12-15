/**
 * Shared in-memory store for pending PC action confirmations.
 * Used by ai.ts (registers) and server.ts (resolves/rejects via /approve endpoint).
 *
 * Supports these pending action kinds:
 *  - 'pc_command': execute a shell command on user's PC
 *  - 'file_action': read or write a file on user's PC via native fs
 *  - 'webcam_capture': capture a photo after explicit approval
 *  - 'browser_action': open a URL, or click/fill a previously-read browser element
 *  - 'browser_download': resume or cancel a paused embedded-browser download
 */

import { sendToDesktop } from '../ws-clients.js';
import { stopWatchingConfirmationAbort, watchConfirmationAbort } from './confirmation-abort.js';

export type PendingActionKind = 'mcp_action' | 'pc_command' | 'file_action' | 'screen_capture' | 'webcam_capture' | 'browser_action' | 'browser_download';

type ExecutePayload = {
  ipcType: 'execute_commands';
  ipcPayload: { commands: string[]; background?: boolean; output_id?: string };
};

type FileActionPayload = {
  ipcType: 'read_file' | 'write_file' | 'edit_file_lines' | 'search_file_keywords';
  ipcPayload: { file_path: string; format?: 'image'; start_line?: number; max_lines?: number; line_numbers?: boolean; content?: string; mode?: 'overwrite' | 'append'; end_line?: number; new_content?: string; expected_content?: string; expected_file_version?: string; query?: string; max_matches?: number };
};

type ScreenCapturePayload = { ipcType: 'capture_screen'; ipcPayload: Record<string, never> };

type WebcamCapturePayload = {
  ipcType: 'capture_webcam';
  ipcPayload: { camera_name?: string; purpose?: string };
};

type BrowserActionPayload = {
  ipcType: 'browser_control';
  ipcPayload: {
    agent?: { key: string; chatId?: number; name?: string; callId: string };
    background?: boolean;
    viewport?: { width: number; height: number };
    placement?: string;
    shared_preview?: boolean;
    tab_id?: number;
    action: 'open' | 'new_tab' | 'close_tab' | 'click' | 'click_coordinates' | 'click_coordinates_batch' | 'fill' | 'press_key' | 'resolve_download';
    url?: string;
    ref?: string;
    text?: string;
    human_typing?: boolean;
    key?: 'Enter' | 'Space';
    expected_origin?: string;
    snapshot_id?: string;
    points?: { x: number; y: number }[];
    x?: number;
    y?: number;
    download_id?: string;
    approved?: boolean;
    destination?: 'prompt' | 'downloads';
  };
};

type McpActionPayload={ipcType:'mcp';ipcPayload:{connection_id?:number;operation:'tool'|'resource'|'install'|'install_config'|'authorize'|'config_read'|'config_update';target:string;arguments:unknown}};
type ActionPayload = McpActionPayload | ExecutePayload | FileActionPayload | ScreenCapturePayload | WebcamCapturePayload | BrowserActionPayload;

export type PendingPcCommandConfirmation = {
  userId: number;
  signal?: AbortSignal;
  /** What kind of action this confirmation represents. */
  kind: PendingActionKind;
  /** Human-readable label for logs (command text, file path, etc.). */
  label: string;
  /** IPC command to execute after approval. */
  payload: ActionPayload;
  execute?: (options:{remember:boolean; mcpValues?: Record<string, string>})=>Promise<any>;
  resolve: (result: any) => void;
  reject: (err: Error) => void;
  onExpired?: () => void;
  onResolved?: (status: 'executed' | 'rejected' | 'failed' | 'expired') => void;
  createdAt: number;
};

const pendingConfirmations = new Map<string, PendingPcCommandConfirmation>();
const emptyWaiters = new Map<number, Set<() => void>>();

const hasPendingForUser = (userId: number) => {
  for (const pending of pendingConfirmations.values()) {
    if (pending.userId === userId) return true;
  }
  return false;
};

const notifyIfUserHasNoPending = (userId: number) => {
  if (hasPendingForUser(userId)) return;
  const waiters = emptyWaiters.get(userId);
  if (!waiters) return;
  emptyWaiters.delete(userId);
  for (const resolve of waiters) resolve();
};

export const registerPendingPcConfirmation = (id: string, pending: PendingPcCommandConfirmation, signal?: AbortSignal) => {
  pending.signal = signal;
  pendingConfirmations.set(id, pending);
  watchConfirmationAbort(id, pending, signal, deletePendingPcConfirmation);
};

export const getPendingPcConfirmation = (id: string): PendingPcCommandConfirmation | undefined => {
  return pendingConfirmations.get(id);
};

export const deletePendingPcConfirmation = (id: string): boolean => {
  const pending = pendingConfirmations.get(id);
  const deleted = pendingConfirmations.delete(id);
  if (deleted && pending) {
    stopWatchingConfirmationAbort(pending);
    notifyIfUserHasNoPending(pending.userId);
  }
  return deleted;
};

export const waitForNoPendingPcConfirmations = (userId: number): Promise<void> => {
  if (!hasPendingForUser(userId)) return Promise.resolve();
  return new Promise(resolve => {
    let waiters = emptyWaiters.get(userId);
    if (!waiters) {
      waiters = new Set();
      emptyWaiters.set(userId, waiters);
    }
    waiters.add(resolve);
  });
};

// Auto-cleanup expired (5 min TTL)
const cleanupTimer=setInterval(() => {
  const now = Date.now();
  for (const [id, pending] of pendingConfirmations) {
    if (now - pending.createdAt > 5 * 60 * 1000) {
      pending.reject(new Error('confirmation_expired'));
      deletePendingPcConfirmation(id);
      pending.onExpired?.();
      sendToDesktop(pending.userId, {
        type: 'desktop_action',
        action: 'confirmation_resolved',
        value: { confirmation_id: id, status: 'expired' },
      });
    }
  }
}, 30_000);
cleanupTimer.unref();
