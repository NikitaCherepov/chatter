import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { WebSocket } from 'ws';

// ── WebSocket client registry ──────────────────────────────────────────────────
// Shared between server.ts (registers connections) and ai.ts (sends IPC commands).

export type WsClient = {
  ws: WebSocket;
  accessToken: string;
  accountId: number;
  pendingIpc: Map<string, { resolve: (data: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout>; progress?: (sequence: unknown, phase?: unknown) => void; disconnected?: () => void; privatePayload?: boolean }>;
  connectionId: string;
  connectedAt: number;
  lastMessageAt: number;
  lastPingAt: number;
  lastPongAt: number;
  missedPongs: number;
  /** True while we've asked the client to refresh its access token and are waiting for auth_refresh. */
  authRefreshInFlight: boolean;
};

// Keyed by the single canonical account ID used by every client.
export const wsClients = new Map<number, WsClient>();

/** Same notification pattern as model_catalog_updated; no settings or credentials in the event. */
export function notifyMcpSettingsUpdated(userId?: number, resyncLocal = false, oauthConnectionId?: number) {
  const clients = userId === undefined ? wsClients.values() : [wsClients.get(userId)];
  for (const client of clients) {
    if (client?.ws.readyState !== WebSocket.OPEN) continue;
    try {
      client.ws.send(JSON.stringify({
        type: 'mcp_settings_updated',
        ...(resyncLocal ? { resync_local: true } : {}),
        ...(userId !== undefined && oauthConnectionId !== undefined
          ? { oauth_connection_id: oauthConnectionId } : {}),
      }));
    } catch { /* disconnected desktop */ }
  }
}

export const WS_HEARTBEAT_INTERVAL_MS = 25_000;
export const WS_HEARTBEAT_GRACE_MS = 75_000;

export const DESKTOP_RECONNECT_ATTEMPTS = 5;
export const DESKTOP_RECONNECT_INTERVAL_MS = 10_000;
export type DesktopReconnectProgress = { status: 'waiting' | 'connected' | 'failed'; attempt: number; maxAttempts: number };
type DesktopConnectionContext = { userId: number; progress?: (value: DesktopReconnectProgress) => void; failure: { error?: Error; notify?: (error: Error) => void } };
const desktopContext = new AsyncLocalStorage<DesktopConnectionContext>();
const desktopWaiters = new Map<number, Set<() => void>>();
const disconnectedIpc = new Map<number, WsClient['pendingIpc']>();
export const isDesktopReconnectError = (error: unknown) => error instanceof Error && error.message === 'desktop_reconnect_exhausted';

export async function withDesktopConnectionContext<T>(userId: number, progress: DesktopConnectionContext['progress'], failure: (error: Error) => void, action: () => Promise<T>): Promise<T> {
  const parent = desktopContext.getStore();
  const context: DesktopConnectionContext = { userId, progress, failure: parent?.userId === userId ? parent.failure : { notify: failure } };
  const value = await desktopContext.run(context, action);
  if (context.failure.error) throw context.failure.error;
  return value;
}

/** Wait only for availability. An already sent command is NEVER sent again. */
export function waitForDesktop(userId: number, signal?: AbortSignal, context = desktopContext.getStore()): Promise<void> {
  const available = () => { const client = wsClients.get(userId); return !!client && client.ws.readyState === WebSocket.OPEN && Date.now() - client.lastPongAt <= WS_HEARTBEAT_GRACE_MS; };
  if (signal?.aborted) return Promise.reject(new DOMException('The user aborted a request.', 'AbortError'));
  if (available()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let attempt = 1, timer: ReturnType<typeof setTimeout>, finished = false;
    const listeners = desktopWaiters.get(userId) ?? new Set<() => void>();
    desktopWaiters.set(userId, listeners);
    const report = (status: DesktopReconnectProgress['status']) => { try { context?.progress?.({ status, attempt, maxAttempts: DESKTOP_RECONNECT_ATTEMPTS }); } catch {} };
    const cleanup = () => { clearTimeout(timer); listeners.delete(check); if (!listeners.size) desktopWaiters.delete(userId); signal?.removeEventListener('abort', abort); };
    const complete = (error?: Error) => { if (finished) return; finished = true; cleanup(); error ? reject(error) : resolve(); };
    const abort = () => complete(new DOMException('The user aborted a request.', 'AbortError'));
    const check = () => { if (!available() || finished) return; report('connected'); complete(); };
    const retry = () => {
      if (available()) { check(); return; }
      if (attempt === DESKTOP_RECONNECT_ATTEMPTS) {
        report('failed');
        const error = new Error('desktop_reconnect_exhausted');
        // Finish the wait before notifying an owner that may abort the run.
        complete(error);
        if (context?.userId === userId && !context.failure.error) { context.failure.error = error; context.failure.notify?.(error); }
        return;
      }
      attempt++; report('waiting'); timer = setTimeout(retry, DESKTOP_RECONNECT_INTERVAL_MS);
    };
    listeners.add(check); signal?.addEventListener('abort', abort, { once: true });
    report('waiting'); timer = setTimeout(retry, DESKTOP_RECONNECT_INTERVAL_MS);
    check();
  });
}

const wsStateName = (state: number): string => {
  if (state === WebSocket.CONNECTING) return 'CONNECTING';
  if (state === WebSocket.OPEN) return 'OPEN';
  if (state === WebSocket.CLOSING) return 'CLOSING';
  if (state === WebSocket.CLOSED) return 'CLOSED';
  return `UNKNOWN(${state})`;
};

export async function sendIpcToDesktop(userId: number, ipcType: string, payload: any, timeoutMs = 30000, signal?: AbortSignal, onProgress?: (phase?: unknown) => void): Promise<any> {
  const context = desktopContext.getStore();
  let client = wsClients.get(userId);
  if (!client || client.ws.readyState !== WebSocket.OPEN || Date.now() - client.lastPongAt > WS_HEARTBEAT_GRACE_MS) {
    await waitForDesktop(userId, signal, context);
    client = wsClients.get(userId)!;
  }
  // Если уже отменено — не отправляем вообще
  if (signal?.aborted) throw new DOMException('The user aborted a request.', 'AbortError');

  const requestId = crypto.randomUUID();
  const privatePayload = ipcType === 'transcribe_voice';
  return new Promise((resolve, reject) => {
    const cancelDesktopIpc = (reason: 'abort' | 'timeout') => {
      if (client.ws.readyState !== WebSocket.OPEN) return;
      try {
        client.ws.send(JSON.stringify({
          type: 'cancel_ipc',
          request_id: requestId,
          ipc_type: ipcType,
          reason,
        }));
      } catch (err: any) {
        console.warn('[ipc] failed to send cancellation to desktop', {
          userId, requestId, ipcType, reason, error: err?.message || String(err),
        });
      }
    };

    let expiresAt = Date.now() + timeoutMs + 60_000;
    let settled = false, reconnecting = false;
    let deadline = Date.now() + timeoutMs;
    let reconnectAbort: AbortController | undefined;
    const cleanup = () => { settled = true; reconnectAbort?.abort(); signal?.removeEventListener('abort', onAbort); clearTimeout(timer); if (!client.pendingIpc.size) disconnectedIpc.delete(userId); };
    let sequence = 0;
    const onTimeout = () => {
      client.pendingIpc.delete(requestId);
      cleanup();
      cancelDesktopIpc('timeout');
      console.warn('[ipc] timeout waiting for desktop result', {
        userId,
        requestId,
        ipcType,
        timeoutMs,
        pendingIpcCount: client.pendingIpc.size,
      });
      reject(new Error('ipc_timeout'));
    };
    let timer = setTimeout(onTimeout, timeoutMs);

    // Если сигнал отмены прийдёт пока ждём — чистим pending и режектим
    const onAbort = () => {
      client.pendingIpc.delete(requestId);
      cleanup();
      cancelDesktopIpc('abort');
      console.warn('[ipc] aborted before desktop result', { userId, requestId, ipcType });
      reject(new DOMException('The user aborted a request.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    client.pendingIpc.set(requestId, {
      privatePayload,
      resolve: (data: any) => {
        client.pendingIpc.delete(requestId); cleanup();
        console.log('[ipc] desktop result resolved', {
          userId,
          requestId,
          ipcType,
          resultType: typeof data,
          resultPreview: !privatePayload && typeof data === 'string' ? data.slice(0, 300) : undefined,
        });
        resolve(data);
      },
      reject: (err: Error) => {
        client.pendingIpc.delete(requestId); cleanup();
        const message = ipcType === 'mcp_control'
          ? /^(mcp_[a-z_]+)(?:\r?\n|$)/.exec(err.message)?.[1] || 'mcp_request_failed'
          : err.message;
        console.warn('[ipc] desktop result rejected', { userId, requestId, ipcType, error: privatePayload ? undefined : message });
        reject(err);
      },
      timer,
      disconnected: () => {
        if (settled || reconnecting) return;
        reconnecting = true;
        clearTimeout(timer);
        const lostAt = Date.now(), remaining = Math.max(1, deadline - lostAt);
        reconnectAbort = new AbortController();
        void waitForDesktop(userId, reconnectAbort.signal, context).then(() => {
          if (settled) return;
          client = wsClients.get(userId)!;
          reconnecting = false;
          expiresAt += Date.now() - lostAt;
          deadline = Date.now() + remaining;
          timer = setTimeout(onTimeout, remaining);
          const pending = client.pendingIpc.get(requestId); if (pending) pending.timer = timer;
        }, error => {
          if (settled) return;
          const pending = client.pendingIpc.get(requestId);
          if (pending) pending.reject(error);
        });
      },
      progress: (next: unknown, phase?: unknown) => {
        if (!((ipcType === 'browser_control' && payload?.action === 'fill') || ipcType === 'google_ai' || ipcType === 'mcp_control')) return;
        if (payload?.human_typing === false || !Number.isSafeInteger(next) || Number(next) <= sequence) return;
        if (wsClients.get(userId) !== client || !client.pendingIpc.has(requestId)) return;
        sequence = Number(next);
        try { void Promise.resolve(onProgress?.(phase)).catch(()=>{}); } catch {}
        clearTimeout(timer);
        const remaining = ipcType === 'mcp_control' && payload?.action !== 'install' ? timeoutMs : expiresAt - Date.now();
        const extension = Math.max(0, Math.min(ipcType === 'mcp_control' ? timeoutMs : ipcType === 'google_ai' ? 120_000 : 30_000, remaining));
        deadline = Date.now() + extension;
        timer = setTimeout(onTimeout, extension);
        client.pendingIpc.get(requestId)!.timer = timer;
      },
    });
    const sentClient = client;
    try {
      console.log('[ipc] sending execute_ipc to desktop', {
        userId,
        requestId,
        ipcType,
        timeoutMs,
        accountId: client.accountId,
        wsState: wsStateName(client.ws.readyState),
        connectionId: client.connectionId,
        lastPongAgeMs: Date.now() - client.lastPongAt,
        pendingIpcCount: client.pendingIpc.size,
        payloadPreview: privatePayload ? undefined : JSON.stringify(ipcType==='mcp_control'?{action:payload?.action,tool:payload?.tool,local_id:payload?.local_id}:payload).slice(0,500),
      });
      client.ws.send(JSON.stringify({ type: 'execute_ipc', request_id: requestId, ipc_type: ipcType, payload }), (err) => {
        if (!err) {
          console.log('[ipc] execute_ipc write complete', { userId, requestId, ipcType });
          return;
        }
        console.warn('[ipc] execute_ipc transport interrupted; waiting for its result', { userId, requestId, ipcType });
        unregisterWsClient(sentClient);
        // Delivery may already have happened. Do not send the action a second time.
        sentClient.ws.terminate();
      });
    } catch (err: any) {
      client.pendingIpc.delete(requestId);
      cleanup();
      console.error('[ipc] execute_ipc send threw', { userId, requestId, ipcType, error: err?.message || String(err) });
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export function isDesktopOnline(userId: number): boolean {
  const client = wsClients.get(userId);
  const now = Date.now();
  const fresh = !!client && now - client.lastPongAt <= WS_HEARTBEAT_GRACE_MS;
  console.log(`[DEBUG] isDesktopOnline(${userId}): ${client ? 'FOUND (accountId=' + client.accountId + ', state=' + wsStateName(client.ws.readyState) + ', connectionId=' + client.connectionId + ', lastPongAgeMs=' + (now - client.lastPongAt) + ')' : 'NOT FOUND'} (wsClients keys: [${[...wsClients.keys()].join(',')}])`);
  return !!client && client.ws.readyState === WebSocket.OPEN && fresh;
}

/** Send a JSON message directly to a desktop client via WS. Returns false if not connected. */
export function sendToDesktop(userId: number, data: any): boolean {
  const client = wsClients.get(userId);
  if (!client) return false;
  if (client.ws.readyState !== WebSocket.OPEN) {
    console.log(`[DEBUG] sendToDesktop: userId=${userId} ws not open (${wsStateName(client.ws.readyState)})`);
    return false;
  }
  if (Date.now() - client.lastPongAt > WS_HEARTBEAT_GRACE_MS) {
    console.warn('[ws] sendToDesktop skipped stale connection', {
      userId,
      connectionId: client.connectionId,
      lastPongAgeMs: Date.now() - client.lastPongAt,
    });
    return false;
  }
  try {
    client.ws.send(JSON.stringify(data), (err) => {
      if (err) console.error(`[ws] sendToDesktop failed for userId=${userId}:`, err);
    });
    return true;
  } catch (err) {
    console.error(`[ws] sendToDesktop threw for userId=${userId}:`, err);
    return false;
  }
}

/** Refresh matching live reads for the authenticated account's desktop. */
export function emitResourceChanged(
  userId: number, operation: string, params: Record<string, unknown> = {},
): boolean {
  return sendToDesktop(userId, { type: 'resource_changed', operation, params });
}

/** Register a WS client under its canonical account ID. */
export function registerWsClient(client: WsClient) {
  const pending = disconnectedIpc.get(client.accountId);
  if (pending) { client.pendingIpc = pending; disconnectedIpc.delete(client.accountId); }
  wsClients.set(client.accountId, client);
  for (const ready of [...(desktopWaiters.get(client.accountId) ?? [])]) ready();
}

/** Unregister a WS client. Only removes if the stored client matches. */
export function unregisterWsClient(client: WsClient) {
  if (wsClients.get(client.accountId) === client) {
    wsClients.delete(client.accountId);
    if (client.pendingIpc.size) disconnectedIpc.set(client.accountId, client.pendingIpc);
    for (const pending of [...client.pendingIpc.values()]) {
      if (pending.disconnected) pending.disconnected(); else pending.reject(new Error('ws_disconnected'));
    }
  }
}

// Resolve the same pending request after socket replacement; acknowledge duplicate results.
export function handleIpcResult(client: WsClient, msg: any) {
  const { request_id, data, error } = msg;
  const pending = client.pendingIpc.get(request_id);
  console.log('[ipc] ipc_result received', {
    accountId: client.accountId,
    requestId: request_id,
    hasPending: Boolean(pending),
    hasError: Boolean(error),
    dataType: typeof data,
    dataPreview: pending && !pending.privatePayload && typeof data === 'string' ? data.slice(0, 300) : undefined,
  });
  try { client.ws.send(JSON.stringify({ type: 'ipc_result_ack', request_id })); } catch {}
  if (!pending) return;

  clearTimeout(pending.timer);
  client.pendingIpc.delete(request_id);

  if (error) {
    pending.reject(new Error(error));
  } else {
    pending.resolve(data);
  }
}
