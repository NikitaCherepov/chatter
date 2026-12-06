import crypto from 'node:crypto';
import { WebSocket } from 'ws';

// ── WebSocket client registry ──────────────────────────────────────────────────
// Shared between server.ts (registers connections) and ai.ts (sends IPC commands).

export type WsClient = {
  ws: WebSocket;
  accessToken: string;
  accountId: number;
  pendingIpc: Map<string, { resolve: (data: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout>; progress?: (sequence: unknown, phase?: unknown) => void }>;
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

const wsStateName = (state: number): string => {
  if (state === WebSocket.CONNECTING) return 'CONNECTING';
  if (state === WebSocket.OPEN) return 'OPEN';
  if (state === WebSocket.CLOSING) return 'CLOSING';
  if (state === WebSocket.CLOSED) return 'CLOSED';
  return `UNKNOWN(${state})`;
};

export function sendIpcToDesktop(userId: number, ipcType: string, payload: any, timeoutMs = 30000, signal?: AbortSignal, onProgress?: (phase?: unknown) => void): Promise<any> {
  const client = wsClients.get(userId);
  if (!client) {
    throw new Error('desktop_not_connected');
  }
  if (client.ws.readyState !== WebSocket.OPEN) {
    throw new Error('desktop_not_connected');
  }
  const now = Date.now();
  if (now - client.lastPongAt > WS_HEARTBEAT_GRACE_MS) {
    console.warn('[ipc] refusing stale desktop ws', {
      userId,
      connectionId: client.connectionId,
      lastPongAgeMs: now - client.lastPongAt,
      lastMessageAgeMs: now - client.lastMessageAt,
    });
    throw new Error('desktop_connection_stale');
  }

  // Если уже отменено — не отправляем вообще
  if (signal?.aborted) throw new DOMException('The user aborted a request.', 'AbortError');

  const requestId = crypto.randomUUID();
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

    const expiresAt = Date.now() + timeoutMs + 60_000;
    let sequence = 0;
    const onTimeout = () => {
      client.pendingIpc.delete(requestId);
      signal?.removeEventListener('abort', onAbort);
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
      cancelDesktopIpc('abort');
      clearTimeout(timer);
      console.warn('[ipc] aborted before desktop result', { userId, requestId, ipcType });
      reject(new DOMException('The user aborted a request.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    client.pendingIpc.set(requestId, {
      resolve: (data: any) => {
        signal?.removeEventListener('abort', onAbort);
        clearTimeout(timer);
        console.log('[ipc] desktop result resolved', {
          userId,
          requestId,
          ipcType,
          resultType: typeof data,
          resultPreview: typeof data === 'string' ? data.slice(0, 300) : undefined,
        });
        resolve(data);
      },
      reject: (err: Error) => {
        signal?.removeEventListener('abort', onAbort);
        clearTimeout(timer);
        const message = ipcType === 'mcp_control'
          ? /^(mcp_[a-z_]+)(?:\r?\n|$)/.exec(err.message)?.[1] || 'mcp_request_failed'
          : err.message;
        console.warn('[ipc] desktop result rejected', { userId, requestId, ipcType, error: message });
        reject(err);
      },
      timer,
      progress: (next: unknown, phase?: unknown) => {
        if (!((ipcType === 'browser_control' && payload?.action === 'fill') || ipcType === 'google_ai' || ipcType === 'mcp_control')) return;
        if (payload?.human_typing === false || !Number.isSafeInteger(next) || Number(next) <= sequence) return;
        if (wsClients.get(userId) !== client || !client.pendingIpc.has(requestId)) return;
        sequence = Number(next);
        try { void Promise.resolve(onProgress?.(phase)).catch(()=>{}); } catch {}
        clearTimeout(timer);
        const remaining = ipcType === 'mcp_control' && payload?.action !== 'install' ? timeoutMs : expiresAt - Date.now();
        timer = setTimeout(onTimeout, Math.max(0, Math.min(ipcType === 'mcp_control' ? timeoutMs : ipcType === 'google_ai' ? 120_000 : 30_000, remaining)));
        client.pendingIpc.get(requestId)!.timer = timer;
      },
    });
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
        payloadPreview: JSON.stringify(ipcType==='mcp_control'?{action:payload?.action,tool:payload?.tool,local_id:payload?.local_id}:payload).slice(0,500),
      });
      client.ws.send(JSON.stringify({ type: 'execute_ipc', request_id: requestId, ipc_type: ipcType, payload }), (err) => {
        if (!err) {
          console.log('[ipc] execute_ipc write complete', { userId, requestId, ipcType });
          return;
        }
        client.pendingIpc.delete(requestId);
        signal?.removeEventListener('abort', onAbort);
        clearTimeout(timer);
        console.error('[ipc] execute_ipc write failed', { userId, requestId, ipcType, error: err.message });
        reject(err);
      });
    } catch (err: any) {
      client.pendingIpc.delete(requestId);
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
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
  wsClients.set(client.accountId, client);
}

/** Unregister a WS client. Only removes if the stored client matches. */
export function unregisterWsClient(client: WsClient) {
  if (wsClients.get(client.accountId) === client) {
    wsClients.delete(client.accountId);
  }
}
