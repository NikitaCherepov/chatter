import { createRuntimeResourceEvents } from './runtime-resource-events';
import { accountScope, instanceKey, DEVICE_SCOPE } from './storage-identity';
import { acceptCommandOutput, clearCommandOutput } from './command-output';
import type { AppearanceSettings } from './appearance-schema';
import { MAX_INCOMING_VOICE_BASE64 } from '../../main/voice-transcription-contract';
import type { SpeechRecognitionSource } from './speechRecognition';
const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:3050';
const CONNECTION_KEY = 'chatter_server_connection';
const TOKEN_KEY = 'chatter_tokens';
const SERVER_SESSION = 'chatter_saved_server_session';

export type ServerConnection = { apiBase: string; key: string; local?: boolean };

export function loadServerConnection(): ServerConnection | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(CONNECTION_KEY) || 'null') as ServerConnection | null;
    return parsed?.apiBase && parsed?.key ? parsed : null;
  } catch { return null; }
}

// Tool windows read the same active credentials as the workspace. Only the main
// renderer changes them, on startup, after the previous renderer has gone away.
function selectWorkspaceSession() {
  if (typeof window === 'undefined' || !window.electronAPI?.localAvailable) return;
  const keys = [CONNECTION_KEY, TOKEN_KEY, 'chatter_user'];
  const saved = localStorage.getItem(SERVER_SESSION);
  if (window.electronAPI.localSession) {
    const connection = loadServerConnection();
    if (!saved && connection && !connection.local) {
      localStorage.setItem(SERVER_SESSION, JSON.stringify(keys.map(key => localStorage.getItem(key))));
    }
    // The local worker supplies a fresh port and credentials on each launch.
    for (const key of keys) localStorage.removeItem(key);
  } else if (saved) {
    let values: unknown;
    try { values = JSON.parse(saved); } catch { /* Corrupt cached session. */ }
    if (!Array.isArray(values) || values.length !== keys.length ||
        !values.every(value => value === null || typeof value === 'string')) {
      localStorage.removeItem(SERVER_SESSION);
      return;
    }
    keys.forEach((key, index) => {
      const value = values[index];
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    });
    localStorage.removeItem(SERVER_SESSION);
  }
}

selectWorkspaceSession();
export const openServerSetup = typeof window !== 'undefined' && window.electronAPI?.localAvailable &&
  sessionStorage.getItem('chatter_open_server') === '1';
if (openServerSetup) sessionStorage.removeItem('chatter_open_server');
export let API_BASE: string = loadServerConnection()?.apiBase || DEFAULT_API_BASE;

// Older servers and accounts awaiting a password change can still open their
// workspace even if they cannot currently issue a model ticket.
function serverSession() {
  try {
    const saved = window.electronAPI.localSession ? JSON.parse(localStorage.getItem(SERVER_SESSION) || 'null') : null;
    const connection: ServerConnection = saved ? JSON.parse(saved[0]) : loadServerConnection();
    const tokens = saved ? JSON.parse(saved[1]) : loadTokens();
    const profile: User = JSON.parse((saved ? saved[2] : localStorage.getItem('chatter_user')) || 'null');
    if (!connection?.key || connection.local || !tokens?.access_token) return null;
    return { connection, tokens, profile, host: new URL(connection.apiBase).host };
  } catch { return null; }
}

export function serverSummary() {
  const session = serverSession();
  if (!session) return null;
  const { host, profile } = session;
  return { host, account: profile?.name || profile?.username || (profile?.id ? '#' + profile.id : '') };
}

export function savedServerHost() {
  return serverSession()?.host ?? null;
}

export function serverModelLink() {
  if (!window.electronAPI?.localAvailable) return null;
  try {
    const session = serverSession();
    if (!session) return null;
    const { connection, tokens, profile } = session;
    if (!profile?.id || !profile.instance_id || profile.must_change_password) return null;
    const instance = instanceKey(connection, profile.instance_id);
    if (!instance.startsWith('server:')) return null;
    return {
      session: {
        url: connection.apiBase, key: connection.key, access: tokens.access_token,
        refresh: tokens.refresh_token || '', instance: profile.instance_id, user: profile.id,
        share: true,
      },
    };
  } catch { return null; }
}

let modelLinkRetry: ReturnType<typeof setTimeout> | undefined;
export function syncModelLink(attempt = 0) {
  if (modelLinkRetry) clearTimeout(modelLinkRetry);
  if (!window.electronAPI?.localAvailable) return;
  void window.electronAPI.connectModels(serverModelLink()?.session ?? null).catch(error => {
    // The local workspace can start before the server. Retry transient network
    // failures only; old servers, revoked access and logout must stay disconnected.
    if (String(error).includes('model_link_retry') && attempt < BACKEND_RECOVERY_DELAYS.length)
      modelLinkRetry = setTimeout(() => syncModelLink(attempt + 1), BACKEND_RECOVERY_DELAYS[attempt]);
  });
}

function parseServerLink(connectionLink: string) {
  const parsed = new URL(connectionLink.trim());
  if (parsed.protocol !== 'chatter:') throw new Error('invalid_connection_link');
  const server = `${parsed.searchParams.get('server') || ''}`.trim().replace(/\/+$/, '');
  const key = `${parsed.searchParams.get('key') || ''}`.trim();
  const serverUrl = new URL(server);
  if (!['http:', 'https:'].includes(serverUrl.protocol) || !key) throw new Error('invalid_connection_link');
  return { server, key };
}

export async function configureServerConnection(connectionLink: string) {
  const { server, key } = parseServerLink(connectionLink);
  const authorization = await window.electronAPI.authorizeServer(server, key, true);
  const connection = { apiBase: authorization.apiBase, key };
  localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection));
  API_BASE = authorization.apiBase;
  return { connection, reloadRequired: authorization.reloadRequired };
}

export async function prepareServerLogin(link?: string): Promise<ServerConnection> {
  const saved = link === undefined ? serverSession()?.connection : null;
  const { server, key } = saved ? { server: saved.apiBase, key: saved.key } : parseServerLink(link ?? '');
  const { data } = await trackDesktopOperation(window.electronAPI.serverAuth(server, key, 'validate'));
  return { apiBase: String(data.apiBase), key };
}

export async function serverAuthRequest<T>(connection: ServerConnection, action: string, body: string, switchOnLogin = false): Promise<T> {
  const { status, data } = await trackDesktopOperation(
    window.electronAPI.serverAuth(connection.apiBase, connection.key, action, body, switchOnLogin));
  if (status >= 400) throw new ApiError(status, String(data.error || 'unknown_error'), data);
  return data as T;
}

export async function signInServer(connection: ServerConnection, mode: 'login' | 'register',
    login: string, password: string, name?: string, switchOnLogin = false) {
  const replacing = switchOnLogin || !window.electronAPI.localSession;
  if (replacing) checkStorageSwitch();
  const { user, ...tokens } = await serverAuthRequest<AuthResponse>(connection, mode,
    JSON.stringify({ login, password, name: mode === 'register' ? name : undefined }), replacing);
  if (replacing) {
    checkStorageSwitch();
    await window.electronAPI.switchLocal(false, connection.apiBase);
  }
  // Same snapshot restored by selectWorkspaceSession on an explicit switch.
  localStorage.setItem(SERVER_SESSION, JSON.stringify([connection, tokens, user].map(item => JSON.stringify(item))));
  if (replacing) window.location.reload();
  else syncModelLink();
  return user;
}

export async function ensureServerSecurityPolicy(): Promise<boolean> {
  if (window.electronAPI.localSession) {
    const { apiBase, key, tokens } = await window.electronAPI.localSession().catch(error => {
      resetConnection();
      throw error;
    });
    localStorage.setItem(CONNECTION_KEY, JSON.stringify({ apiBase, key, local: true }));
    API_BASE = apiBase;
    saveTokens(tokens);
    return false;
  }
  const connection = loadServerConnection();
  if (!connection) return false;
  // A stopped worker's ephemeral port may already belong to another application.
  if (connection.local) {
    resetConnection();
    await window.electronAPI.clearTrustedServer();
    return false;
  }
  const authorization = await window.electronAPI.authorizeServer(connection.apiBase, connection.key);
  if (authorization.apiBase !== connection.apiBase) {
    const normalized = { ...connection, apiBase: authorization.apiBase };
    localStorage.setItem(CONNECTION_KEY, JSON.stringify(normalized));
    API_BASE = authorization.apiBase;
  }
  return authorization.reloadRequired;
}

export function storageSwitchError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('storage_windows')) return 'storageSwitch.windows';
  if (message.includes('storage_room')) return 'storageSwitch.room';
  if (message.includes('storage_voice')) return 'storageSwitch.voice';
  if (message.includes('storage_tool')) return 'storageSwitch.tool';
  if (message.includes('storage_busy')) return 'storageSwitch.busy';
  return 'storageSwitch.failed';
}

export async function disconnectServer() {
  const leaveServer = !window.electronAPI.localSession;
  if (leaveServer) await selectStorage(true);
  if (modelLinkRetry) clearTimeout(modelLinkRetry);
  localStorage.removeItem(SERVER_SESSION);
  try {
    await window.electronAPI.clearTrustedServer();
  } finally {
    if (leaveServer) {
      // Changing API_BASE here would reload the old sidebar against the default URL.
      clearStoredConnection();
      window.location.reload();
    }
  }
}

async function selectStorage(enabled: boolean) {
  checkStorageSwitch();
  if (enabled) {
    // A cold worker can take seconds to start. Recheck before committing the choice.
    await window.electronAPI.prepareLocal();
    checkStorageSwitch();
  }
  await window.electronAPI.switchLocal(enabled);
}

export async function switchLocal(enabled: boolean, openSetup = false) {
  await selectStorage(enabled);
  if (!enabled && openSetup) sessionStorage.setItem('chatter_open_server', '1');
  window.location.reload();
}

export async function clearServerConnection() {
  await window.electronAPI.clearTrustedServer();
  resetConnection();
}

function resetConnection() {
  clearStoredConnection();
  API_BASE = DEFAULT_API_BASE;
}

function clearStoredConnection() {
  localStorage.removeItem(CONNECTION_KEY);
  localStorage.removeItem('chatter_user');
  clearTokens();
}

type Tokens = {
  access_token: string;
  refresh_token: string;
  access_expires_in: number;
  refresh_expires_in: number;
};

export type UiSettings = {
  appearance?: AppearanceSettings;
  chat_layout?: import('./chat-layout-schema').ChatLayoutSettings;
  show_tokens?: boolean;
  dice_roll_enabled?: boolean;
  include_message_time?: boolean;
  seen_announcements?: string[];
  browser_confirm_open?: boolean;
  browser_confirm_click?: boolean;
  browser_confirm_fill?: boolean;
  browser_human_typing?: boolean;
  voice_recognition_source?: SpeechRecognitionSource;
  voice_recognition_language?: string;
};

type User = {
  instance_id?: string;
  id: number;
  name: string | null;
  username: string | null;
  role: string;
  is_admin: number;
  plan: string;
  image_attachments_allowed: boolean;
  max_image_attachments_per_request: number;
  max_image_attachments_total_bytes: number;
  selected_prompt_id: number | null;
  custom_prompt_content: string | null;
  core_memory: string | null;
  timezone_offset?: number | null;
  timezone_confirmed?: boolean;
  language?: string | null;
  ui_settings?: UiSettings;
  subagent_model?: string | null;
  subagent_reasoning_level?: ReasoningLevel | null;
  telegram_linked?: boolean;
  must_change_password?: boolean;
  identities?: Array<{
    provider: string;
    provider_subject: string;
    username: string | null;
  }>;
};

// ---------- Token storage ----------

let desktopSessionEpoch=0;
export function captureDesktopRequestScope(){
 const identity=()=>{try{const value=loadTokens()?.access_token?.split('.')[1];if(!value)return null;const claims=JSON.parse(atob(value.replace(/-/g,'+').replace(/_/g,'/')));return JSON.stringify([claims.sub,claims.ver]);}catch{return null;}};
 const base=API_BASE,epoch=desktopSessionEpoch,owner=identity(),scope=accountScope();
 return ()=>base===API_BASE&&epoch===desktopSessionEpoch&&owner===identity()&&scope===accountScope();
}

export function loadTokens(): Tokens | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveTokens(tokens: Tokens) {
  localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
}

export function clearTokens() {
  desktopSessionEpoch++;
  if (modelLinkRetry) clearTimeout(modelLinkRetry);
  if (typeof window !== 'undefined' && window.electronAPI?.localAvailable && !window.electronAPI.localSession) {
    void window.electronAPI.connectModels?.(null).catch(() => {});
  }
  clearCommandOutput();
  localStorage.removeItem(TOKEN_KEY);
}

// ---------- Fetch wrapper ----------

const BACKEND_RECOVERY_DELAYS = [5_000, 15_000, 30_000, 60_000, 120_000];
const BACKEND_HEALTH_TIMEOUT = 8_000;
const backendRestoredListeners = new Set<() => void>();
let backendRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
let backendRecoveryAttempt = 0;
let backendRecoveryActive = false;
let backendOutageConfirmed = false;
let backendHealthCheckInFlight = false;
let backendOnlineListenerRegistered = false;

function isRecoverableHttpStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function getServerConnectionHeaders(): Record<string, string> {
  const connection = loadServerConnection();
  return connection?.key ? { 'X-Chatter-Server-Key': connection.key } : {};
}

function notifyBackendRestored() {
  // HTTP-only renderers share this client but do not own a desktop channel.
  // Restore an existing channel without creating one in a widget/tool context.
  if (wsConnectionState.status !== 'idle') initWebSocket();
  for (const listener of backendRestoredListeners) {
    try { listener(); } catch (error) { console.error('[recovery] listener failed', error); }
  }
}

function scheduleBackendHealthCheck(delay?: number) {
  if (!backendRecoveryActive || backendRecoveryTimer || backendHealthCheckInFlight) return;
  const retryDelay = delay ?? BACKEND_RECOVERY_DELAYS[Math.min(
    backendRecoveryAttempt,
    BACKEND_RECOVERY_DELAYS.length - 1,
  )];
  backendRecoveryTimer = setTimeout(() => {
    backendRecoveryTimer = null;
    void checkBackendHealth();
  }, retryDelay);
}

async function checkBackendHealth() {
  if (!backendRecoveryActive || backendHealthCheckInFlight) return;
  backendHealthCheckInFlight = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), BACKEND_HEALTH_TIMEOUT);
  try {
    const response = await fetch(`${API_BASE}/health`, {
      method: 'GET',
      headers: getServerConnectionHeaders(),
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`health_${response.status}`);

    backendRecoveryActive = false;
    backendRecoveryAttempt = 0;
    console.info('[recovery] backend is available again');
    if (backendOutageConfirmed) notifyBackendRestored();
    backendOutageConfirmed = false;
  } catch {
    backendOutageConfirmed = true;
    backendRecoveryAttempt += 1;
  } finally {
    clearTimeout(timeout);
    backendHealthCheckInFlight = false;
    scheduleBackendHealthCheck();
  }
}

function startBackendRecovery(confirmed = false) {
  backendOutageConfirmed ||= confirmed;
  if (!backendOnlineListenerRegistered) {
    window.addEventListener('online', () => {
      if (!backendRecoveryActive || backendHealthCheckInFlight) return;
      if (backendRecoveryTimer) clearTimeout(backendRecoveryTimer);
      backendRecoveryTimer = null;
      scheduleBackendHealthCheck(0);
    });
    backendOnlineListenerRegistered = true;
  }
  if (backendRecoveryActive) return;
  backendRecoveryActive = true;
  backendRecoveryAttempt = 0;
  scheduleBackendHealthCheck();
}

type UploadProgress = (sent: number, total: number) => void;
type ApiRequestInit = RequestInit & { onUploadProgress?: UploadProgress };

// Only work that depends on this renderer or its socket. Chat runs live on the backend.
let desktopOperations = 0;
export function trackDesktopOperation<T>(operation: Promise<T>): Promise<T> {
  desktopOperations++;
  return operation.finally(() => { desktopOperations--; });
}

function checkStorageSwitch() {
  if (sshTerminalListeners.size) throw Error('storage_windows');
  if (activeTtsStreams || incomingVoiceRequests.size) throw Error('storage_voice');
  for (const joined of roomSessionListeners.values()) if (joined()) throw Error('storage_room');
  if (commandRequests.size || pendingBrowserDownloadEvents.size) throw Error('storage_tool');
  for (const { current } of ipcResultOutbox.values()) if (current()) throw Error('storage_tool');
  if (desktopOperations || ws?.bufferedAmount || pendingVariantActivations.size) throw Error('storage_busy');
}

// Fetch has no upload events. Keep authentication, retries and errors in apiFetchResponse.
function uploadBlob(url: string, init: RequestInit, body: Blob, progress: UploadProgress) {
  return new Promise<Response>((resolve, reject) => {
    init.signal?.throwIfAborted();
    const xhr = new XMLHttpRequest();
    xhr.open(init.method ?? 'POST', url);
    new Headers(init.headers).forEach((value, key) => xhr.setRequestHeader(key, value));
    xhr.responseType = 'blob';
    xhr.upload.onprogress = event => progress(event.loaded, body.size);
    xhr.upload.onload = () => progress(body.size, body.size);
    xhr.onload = () => resolve(new Response([204, 205, 304].includes(xhr.status) ? null : xhr.response, {
      status: xhr.status, statusText: xhr.statusText,
    }));
    xhr.onerror = () => reject(new TypeError('Failed to fetch'));
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    const abort = () => xhr.abort();
    init.signal?.addEventListener('abort', abort);
    xhr.onloadend = () => init.signal?.removeEventListener('abort', abort);
    progress(0, body.size);
    xhr.send(body);
  });
}

async function fetchWithRecovery(input: string, init: ApiRequestInit): Promise<Response> {
  try {
    const response = init.onUploadProgress && init.body instanceof Blob
      ? await uploadBlob(input, init, init.body, init.onUploadProgress)
      : await fetch(input, init);
    if (isRecoverableHttpStatus(response.status)) startBackendRecovery();
    return response;
  } catch (error) {
    if (!init?.signal?.aborted) startBackendRecovery(true);
    throw error;
  }
}

/** Run a callback once after a temporarily unavailable backend responds to /health again. */
export function onBackendRestored(callback: () => void) {
  backendRestoredListeners.add(callback);
  return () => {
    backendRestoredListeners.delete(callback);
  };
}

export async function apiFetchResponse(path: string, options: ApiRequestInit = {}, scopeCurrent?: () => boolean): Promise<Response> {
  const current = scopeCurrent ?? captureDesktopRequestScope();
  const guard = (response?: Response) => {
    if (current()) return;
    void response?.body?.cancel().catch(() => {});
    throw new Error('api_scope_changed');
  };
  guard();
  const tokens = loadTokens();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };

  if (tokens?.access_token) {
    headers['Authorization'] = `Bearer ${tokens.access_token}`;
  }
  const connection = loadServerConnection();
  if (connection?.key) headers['X-Chatter-Server-Key'] = connection.key;

  const res = await fetchWithRecovery(`${API_BASE}${path}`, { ...options, headers });
  guard(res);

  const refreshExcludedPaths = new Set([
    '/api/v1/auth/login',
    '/api/v1/auth/register',
    '/api/v1/auth/refresh',
  ]);

  if (res.status === 401 && tokens?.refresh_token && !refreshExcludedPaths.has(path)) {
    const refreshed = await refreshToken(tokens.refresh_token);
    guard();
    if (refreshed) {
      saveTokens(refreshed);
      // Reconnect WebSocket with new token
      reconnectAuthenticatedWebSocket();
      headers['Authorization'] = `Bearer ${refreshed.access_token}`;
      const retry = await fetchWithRecovery(`${API_BASE}${path}`, { ...options, headers });
      guard(retry);
      if (!retry.ok) {
        const body = await retry.json().catch(() => ({}));
        guard();
        if (retry.status === 401) clearTokens();
        throw new ApiError(retry.status, body.error || 'unknown_error', body);
      }
      return retry;
    }
    clearTokens();
    throw new ApiError(401, 'session_expired');
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    guard();
    throw new ApiError(res.status, body.error || 'unknown_error', body);
  }

  return res;
}

export async function apiFetch<T>(path: string, options: ApiRequestInit = {}, scopeCurrent?: () => boolean): Promise<T> {
  const request = apiFetchResponse(path, options, scopeCurrent).then(response => response.json());
  return options.body != null ? trackDesktopOperation(request) : request;
}

export type DecisionChoice = {
  connected?: boolean;
  own?: string;
  peer?: { id: string; model: string };
  preferred: string | null;
};

export type JsonFetch = <T>(path: string, options?: { method?: string; body?: string; signal?: AbortSignal }) => Promise<T>;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public body: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

/** Prefer a localized message returned by the backend, then fall back to UI text. */
export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && typeof error.body?.message === 'string' && error.body.message.trim()) {
    return error.body.message.trim();
  }
  return fallback;
}

// ---------- Auth ----------

export type AuthResponse = Tokens & { user: User };

export async function register(login: string, password: string, name?: string): Promise<AuthResponse> {
  const body: Record<string, string> = { login, password };
  if (name) body.name = name;
  const res = await apiFetch<AuthResponse>('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  saveTokens(res);
  return res;
}

export async function login(login: string, password: string): Promise<AuthResponse> {
  const res = await apiFetch<AuthResponse>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login, password }),
  });
  saveTokens(res);
  return res;
}

export async function refreshToken(refresh_token: string): Promise<Tokens | null> {
  try {
    const connection = loadServerConnection();
    const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(connection?.key ? { 'X-Chatter-Server-Key': connection.key } : {}) },
      body: JSON.stringify({ refresh_token }),
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export function logout() {
  clearTokens();
}

export async function fetchMe(): Promise<User> {
  const res = await apiFetch<{ user: User }>('/api/v1/auth/me');
  return res.user;
}

// ---------- Chat ----------

export type MessageImage = {
  url: string;
  type: 'user_photo' | 'generated' | 'external';
};

export type MessageAttachment = {
  name: string;
  size_bytes: number;
  mime_type: string;
  extracted_text: string;
  url: string;
  filename: string;
};

export type MessageAudio = {
  source_text?: string;
  url: string;
  tts_type: string;
  voice_id: string;
};

export type NormalizedTokenUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cache_usage_reported?: boolean;
  cache_hit_tokens: number;
  cache_miss_tokens: number;
  reasoning_tokens: number;
};

export type TokenUsageCall = NormalizedTokenUsage & {
  model: string;
  provider: string;
  uniqueId?: string | null;
};

export type MessageUsage = {
  generation_interrupted?: boolean;
  conversation_interrupted?: { heard_text: string };
  intuition?: import('./intuition-service').IntuitionSnapshot | null;
  latest: NormalizedTokenUsage;
  aggregate: NormalizedTokenUsage;
  calls: TokenUsageCall[];
  context_estimate_tokens?: number;
  context_local_tokens?: number;
  /** Generation performance (computed locally on the backend). */
  perf?: {
    /** ms from sending the first request to the first token (TTFT). */
    first_token_latency_ms: number;
    /** Total generation ms (tool execution pauses excluded). */
    generation_ms: number;
    /** Full wall-clock response time: first request sent -> message saved (incl. tool pauses). */
    total_ms: number;
    /** completion_tokens / generation_ms (actual text generation speed). */
    tokens_per_second: number;
  };
};

export type WorkLogStep = { type: 'message' | 'activity'; text: string } | { type: 'tool'; call: ToolCall };

export type ImageView = {
  step?: number;
  url: string; width: number; height: number; detail_url?: string; detail_expires_at?: number; expires_at?: number;
  crop?: { x: number; y: number; width: number; height: number };
};
export type ToolCall = { image_views?: ImageView[]; assessment?: import('./auto-confirmation-service').CommandAssessment; agent_tools?: ToolCall[]; running?: boolean; id?: string; output_id?: string; browser_id?: string; name: string; arguments: any; result_preview?: string };

/** Полный trace ad-hoc субагента — для UI-блока «Сабагенты». */
export type SubagentIteration = {
  step: number;
  content: string;
  tool_calls: Array<{ id?: string; name: string; arguments: any }>;
  results: Array<{ id?: string; name: string; content: string; assessment?: import('./auto-confirmation-service').CommandAssessment; output_id?: string; browser_id?: string; image_views?: ImageView[] }>;
  is_final?: boolean;
};

export type SubagentTrace = {
  tool_call_id?: string;
  subagent_id?: string;
  background_status?: 'running' | 'completed' | 'failed' | 'cancelled';
  current_tools?: ToolCall[];
  task: string;
  system_prompt: string;
  tools: string[];
  tools_used: string[];
  answer: string;
  summary: string;
  aborted?: boolean;
  usage?: MessageUsage | null;
  iterations: SubagentIteration[];
};

export type Message = {
  /** Renderer-only identity for the same message before and after the stream gets its saved ID. */
  streamRenderKey?: number;
  questionnaire_response?: import('./message-questionnaires').QuestionnaireResponse | null;
  id: number;
  timeline_index?: number;
  role: 'user' | 'assistant';
  /** Message's author */
  user_id?: number | null;
  content: string;
  reasoning_content?: string | null;
  tool_calls?: ToolCall[] | null;
  /** Transient current activity; never persisted as answer text. */
  tool_status?: string | null;
  stream_error?: string;
  intermediate_messages?: string[];
  work_log?: WorkLogStep[];
  images?: MessageImage[] | null;
  audio?: MessageAudio | null;
  created_at: number;
  archived?: boolean;
  /** Токены сообщения (без reasoning_content) — локальный подсчёт бэкенда. */
  token_count?: number;
  /** Токены reasoning_content (только для assistant). */
  reasoning_tokens?: number;
  prompt_id?: number | null;
  prompt_name?: string | null;
  prompt_image_url?: string | null;
  agent_id?: number | null;
  model_name?: string | null;
  provider_name?: string | null;
  usage?: MessageUsage | null;
  attachments?: MessageAttachment[] | null;
  /** Полные trace ad-hoc субагентов (если были). */
  subagents?: SubagentTrace[] | null;
  variant_index?: number;
  variant_count?: number;
};

export type ChatInfo = {
  id: number;
  title: string;
  folder_id: number | null;
  created_at: number;
  updated_at?: number;
  bot_hidden?: boolean;
  /** false = not yours room */
  is_owner?: boolean;
};

export type ChatFolder = {
  id: number;
  name: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
  chat_count: number;
};

export type ChatListFilters = {
  promptId?: number;
  model?: string;
  hasFiles?: boolean;
  hasImages?: boolean;
  folderId?: number | null;
};

export async function getChats(limit = 25, offset = 0, filters: ChatListFilters = {}): Promise<{ chats: ChatInfo[]; active_chat_id: number | null; total: number }> {
  const params = new URLSearchParams({ limit: `${limit}`, offset: `${offset}` });
  if (filters.promptId !== undefined) params.set('prompt_id', `${filters.promptId}`);
  if (filters.model) params.set('model', filters.model);
  if (filters.hasFiles) params.set('has_files', '1');
  if (filters.hasImages) params.set('has_images', '1');
  if (filters.folderId === null) params.set('folder', 'unfiled');
  else if (filters.folderId !== undefined) params.set('folder', `${filters.folderId}`);
  return apiFetch(`/api/v1/chats?${params.toString()}`);
}

export async function getChatFilterOptions(): Promise<{ prompts: Array<{ id: number; name: string }>; models: string[] }> {
  return apiFetch('/api/v1/chat-filter-options');
}

export type ChatFolderList = {
  unfiled_activity_days?: Record<string, number>;
  folders: ChatFolder[]; unfiled_count: number; total_count: number;
  active_chat_id: number | null; active_chat: ChatInfo | null;
  chat_previews?: ChatInfo[];
};

export async function getChatFolders(filters: ChatListFilters = {}, previewLimit?: number, chatId?: number | null): Promise<ChatFolderList> {
  const params = new URLSearchParams({client:'desktop'});
  if(chatId != null) params.set('chat_id',String(chatId));
  params.set('time_zone', Intl.DateTimeFormat().resolvedOptions().timeZone);
  if (previewLimit !== undefined) params.set('preview_limit', String(previewLimit));
  if (filters.promptId !== undefined) params.set('prompt_id', `${filters.promptId}`);
  if (filters.model) params.set('model', filters.model);
  if (filters.hasFiles) params.set('has_files', '1');
  if (filters.hasImages) params.set('has_images', '1');
  const query = params.toString();
  return apiFetch(`/api/v1/chat-folders${query ? `?${query}` : ''}`);
}

export async function createChatFolder(name: string): Promise<{ folder: ChatFolder }> {
  return apiFetch('/api/v1/chat-folders', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export async function renameChatFolder(folderId: number, name: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/chat-folders/${folderId}`, {
    method: 'PUT',
    body: JSON.stringify({ name }),
  });
}

export async function deleteChatFolder(folderId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/chat-folders/${folderId}`, { method: 'DELETE' });
}

export async function moveChatToFolder(chatId: number, folderId: number | null): Promise<{ ok: boolean; folder_id: number | null }> {
  return apiFetch(`/api/v1/chats/${chatId}/folder`, {
    method: 'PUT',
    body: JSON.stringify({ folder_id: folderId }),
  });
}

export type ChatAgent = {
  id: number;
  chat_id: number;
  owner_user_id: number;
  source_prompt_id: number | null;
  name: string;
  prompt_content: string;
  access: 'private' | 'shared';
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type ChatMember = {
  user_id: number;
  name: string | null;
  role: 'admin' | 'member';
  response_mode: 'manual' | 'round';
  auto_respond: boolean;
  next_agent_id: number | null;
  sort_order: number;
  joined_at: string;
};

export type ChatRoom = {
  enabled: boolean;
  response_mode: 'manual' | 'round';
  auto_respond: boolean;
  next_agent_id: number | null;
  agents: ChatAgent[];
  members: ChatMember[];
};

export async function getChatRoom(chatId: number): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room`);
}

export async function createChatRoom(chatId: number): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room`, { method: 'POST' });
}

export async function deleteChatRoom(chatId: number): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room`, { method: 'DELETE' });
}

export async function addChatAgent(chatId: number, promptId: number, name?: string): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/agents`, {
    method: 'POST',
    body: JSON.stringify({ prompt_id: promptId, ...(name ? { name } : {}) }),
  });
}

export async function removeChatAgent(chatId: number, agentId: number): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/agents/${agentId}`, { method: 'DELETE' });
}

export async function updateChatAgent(
  chatId: number,
  agentId: number,
  fields: { name?: string; prompt_id?: number; prompt_content?: string; access?: 'private' | 'shared' },
): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/agents/${agentId}`, {
    method: 'PATCH',
    body: JSON.stringify(fields),
  });
}

export async function reorderChatAgents(chatId: number, agentIds: number[]): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/agents/order`, {
    method: 'PATCH',
    body: JSON.stringify({ agent_ids: agentIds }),
  });
}

export async function reorderChatMembers(chatId: number, memberIds: number[]): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/members/order`, {
    method: 'PATCH',
    body: JSON.stringify({ member_ids: memberIds }),
  });
}

export async function updateChatRoomSettings(
  chatId: number,
  settings: { response_mode?: 'manual' | 'round'; auto_respond?: boolean; next_agent_id?: number | null },
): Promise<{ room: ChatRoom }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/settings`, {
    method: 'PATCH',
    body: JSON.stringify(settings),
  });
}

/** Manual bot trigger ("Reply" / "Reply in order"): the server streams room_agent_* WS events to every member. */
export async function runRoomAgents(chatId: number, agentIds: number[]): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/run`, {
    method: 'POST',
    body: JSON.stringify({ agent_ids: agentIds }),
  });
}

/** True while the chat has an active/queued run — lets a client that joined
 *  mid-generation (missed chat_agent_start) sync its composer state. */
export async function getRoomRunStatus(chatId: number): Promise<boolean> {
  const res = await apiFetch(`/api/v1/chats/${chatId}/room/status`);
  return Boolean((res as any)?.active);
}

type ConversationWorkerEvent = { chat_id: number; worker_id: string; view_id?: string; owner_user_id: number };
export type ConversationWorkerReady = ConversationWorkerEvent & { type: 'chat_conversation_worker_ready'; task?: string };
export type ConversationPlayback = { stream_id: string; heard_text: string };
export function endConversation(chatId: number, viewId: string) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'chat_conversation_end', chat_id: chatId, view_id: viewId }));
}
export function deliverConversationWorker(chatId: number, viewId: string, workerId: string, voiceRequestId: string, preferredModel?: string | null) {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify({ type: 'chat_conversation_worker_deliver', chat_id: chatId, view_id: viewId, worker_id: workerId, voice_request_id: voiceRequestId, preferred_model: preferredModel }));
    return true;
  } catch { return false; }
}
export async function getRoomStreamStatus(chatId: number, viewId?: string): Promise<{
  active: boolean; stream: import('./room-stream-buffer').RoomStreamSnapshot | null;
  conversation_worker_ready?: ConversationWorkerReady; conversation_worker_reports_ready?: ConversationWorkerReady[];
}> {
  return apiFetch(`/api/v1/chats/${chatId}/room/status` + (viewId ? '?view_id=' + encodeURIComponent(viewId) : ''));
}

export type ChatFollowup = { id: string; text: string };

export function getChatFollowup(chatId: number) {
  return apiFetch<ChatFollowup[]>(`/api/v1/chats/${chatId}/followups`, {}, captureDesktopRequestScope());
}

export async function createChatFollowup(payload: ChatTriggerInput & {
  requestId: string; streamId: string; mode?: 'next' | 'interrupt';
}) {
  const scopeCurrent = captureDesktopRequestScope();
  await pendingVariantActivations.get(variantActivationKey(payload.chatId));
  const themeToolCount = payload.agentId == null ? await countThemeTools(payload.chatId) : 0;
  if (!scopeCurrent()) throw Error('chat_scope_changed');
  return apiFetch<ChatFollowup>('/api/v1/chat/send', {
    method: 'POST', body: JSON.stringify({ ...serializeChatTrigger({ ...payload, themeToolCount }), is_desktop: true,
      delivery: payload.mode ?? 'next', request_id: payload.requestId, stream_id: payload.streamId }),
  }, scopeCurrent);
}

export function editChatFollowup(chatId: number, id: string, text: string, expectedText: string) {
  return apiFetch(`/api/v1/chats/${chatId}/followups/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify({ text, expected_text: expectedText }),
  }, captureDesktopRequestScope());
}

export function cancelChatFollowup(chatId: number, id: string) {
  return apiFetch(`/api/v1/chats/${chatId}/followups/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  }, captureDesktopRequestScope());
}

export function promoteChatFollowup(chatId: number, id: string, streamId: string) {
  return apiFetch(`/api/v1/chats/${chatId}/followups/${encodeURIComponent(id)}/interrupt`, {
    method: 'POST', body: JSON.stringify({ stream_id: streamId }),
  }, captureDesktopRequestScope());
}

export function subscribeChatFollowup(listener: (event: { chat_id: number }) => void) {
  return subscribeRoomEvents(event => {
    if (event.type === 'chat_pending_messages_changed') listener(event);
  });
}

// ── Room invites ───────────────────────────────────────────────────────────

export type RoomInvite = {
  token: string;
  chat_id: number;
  created_by: number;
  created_at: number;
  expires_at: number | null;
};

export type RoomInviteInfo = {
  chat_id: number;
  title: string;
  inviter_name: string | null;
};

/** Build a chatter:// deep link like the existing server connection link. */
export function buildRoomInviteLink(invite: RoomInvite, apiBase = API_BASE): string {
  const serverBase = (typeof apiBase === 'string' ? apiBase : '').replace(/\/+$/, '');
  return `chatter://join-room?server=${encodeURIComponent(serverBase)}&token=${encodeURIComponent(invite.token)}`;
}

/** Extract an invite token from a chatter://join-room link (or raw token). */
export function parseRoomInviteToken(link: string): string | null {
  const trimmed = link.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('://')) return /^[a-f0-9]{16,}$/i.test(trimmed) ? trimmed : null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'chatter:') return null;
    const token = `${parsed.searchParams.get('token') || ''}`.trim();
    return token || null;
  } catch {
    return null;
  }
}

export type RoomSessionInfo = { id: string; name: string; online: number; governed: boolean; revision: number };
export function listRoomSessions(chatId: number, signal?: AbortSignal) {
  return apiFetch<{ sessions: RoomSessionInfo[]; limit: number }>(
    `/api/v1/chats/${chatId}/room/sessions`, { signal }, captureDesktopRequestScope());
}
export function deleteRoomSession(chatId: number, id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/v1/chats/${chatId}/room/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }, captureDesktopRequestScope());
}

export async function createRoomInvite(chatId: number): Promise<{ invite: RoomInvite }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/invites`, { method: 'POST' });
}

export async function listRoomInvites(chatId: number): Promise<{ invites: RoomInvite[] }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/invites`);
}

export async function removeRoomMember(chatId: number, memberUserId: number): Promise<{ ok: true }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/members/${memberUserId}`, { method: 'DELETE' });
}

export async function revokeRoomInvite(chatId: number, token: string): Promise<{ ok: true }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/invites/${encodeURIComponent(token)}`, { method: 'DELETE' });
}

export async function getRoomInviteInfo(token: string): Promise<RoomInviteInfo> {
  return apiFetch(`/api/v1/room-invites/${encodeURIComponent(token)}`);
}

export async function joinRoomByInvite(token: string): Promise<{ chat_id: number; room: ChatRoom }> {
  return apiFetch(`/api/v1/room-invites/${encodeURIComponent(token)}/join`, { method: 'POST' });
}

export async function leaveRoom(chatId: number): Promise<{ ok: true }> {
  return apiFetch(`/api/v1/chats/${chatId}/room/leave`, { method: 'POST' });
}

export type ChatSearchResult = {
  chat_id: number;
  message_id: number;
  chat_title: string;
  folder_id: number | null;
  created_at: number;
  snippet: string;
  rank: number;
};

export async function searchChats(query: string, limit = 20,filters:ChatListFilters={},signal?:AbortSignal): Promise<{ results: ChatSearchResult[] }> {
  const params=new URLSearchParams({q:query,limit:String(limit)});
  if(filters.promptId!==undefined)params.set('prompt_id',String(filters.promptId));
  if(filters.model)params.set('model',filters.model);
  if(filters.hasFiles)params.set('has_files','1');
  if(filters.hasImages)params.set('has_images','1');
  return apiFetch(`/api/v1/chats/search?${params}`,{signal});
}

export type CurrentChatMessageSearchResult = {
  message_id: number;
  snippet: string;
  created_at: number;
};

export async function searchCurrentChatMessages(
  chatId: number,
  query: string,
  limit = 500,
): Promise<{ results: CurrentChatMessageSearchResult[] }> {
  return apiFetch(`/api/v1/chats/${chatId}/messages/search?q=${encodeURIComponent(query)}&limit=${limit}`);
}

export type CreateChatOptions = {title?:string;promptId?:number|null;personaId?:number|null;activate?:boolean;firstMessage?:{
  content?:string;images?:({promptId:number}|{personaId:number}|{url:string})[]}|null};
const chatCreationBody = (options:CreateChatOptions) => ({title:options.title,prompt_id:options.promptId,persona_id:options.personaId,activate:false,
  first_message:options.firstMessage===null?null:options.firstMessage===undefined?undefined:{content:options.firstMessage.content,
    images:options.firstMessage.images?.map(image=>'promptId' in image?{prompt_id:image.promptId}:'personaId' in image?{persona_id:image.personaId}:{url:image.url})}});
export async function createChat(title?: string | CreateChatOptions): Promise<{ chat_id: number; message_id?:number|null; chat?: ChatInfo }> {
  return apiFetch('/api/v1/chats', {
    method: 'POST',
    body: JSON.stringify(chatCreationBody(typeof title==='object'?title:{title})),
  });
}

export async function forkChatFromMessage(
  sourceChatId: number,
  fromMessageId: number,
  title?: string
): Promise<{ chat_id: number; forked_messages: number }> {
  return apiFetch(`/api/v1/chats/${sourceChatId}/fork`, {
    method: 'POST',
    body: JSON.stringify({ from_message_id: fromMessageId, title, activate:false }),
  });
}

export async function renameChat(chatId: number, title: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/chats/${chatId}/rename`, {
    method: 'PUT',
    body: JSON.stringify({ title }),
  });
}

export async function setChatBotHidden(chatId: number, hidden: boolean): Promise<{ ok: boolean; bot_hidden: boolean }> {
  return apiFetch(`/api/v1/chats/${chatId}/bot-hidden`, {
    method: 'PUT',
    body: JSON.stringify({ hidden }),
  });
}

export async function deleteChat(chatId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/chats/${chatId}`, { method: 'DELETE' });
}

export async function getMessages(chatId: number, limit = 50, offset = 0): Promise<{ messages: Message[]; variants?: Message[] }> {
  return apiFetch(`/api/v1/chats/${chatId}/messages?limit=${limit}&offset=${offset}`, {}, captureDesktopRequestScope());
}

export async function deleteMessage(chatId: number, messageId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/chats/${chatId}/messages/${messageId}`, { method: 'DELETE' });
}

export async function editMessage(chatId: number, messageId: number, content: string): Promise<{ ok: boolean; token_count: number }> {
  return apiFetch(`/api/v1/chats/${chatId}/messages/${messageId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
}

export type ChatMediaItem = {
  message_id: number;
  url: string;
  type: MessageImage['type'];
  created_at: number;
  chat_id?: number;
  chat_title?: string;
};

export async function getChatMedia(chatId: number, limit = 100, offset = 0): Promise<{ media: ChatMediaItem[] }> {
  return apiFetch(`/api/v1/chats/${chatId}/media?limit=${limit}&offset=${offset}`);
}

export async function getAllMedia(limit = 100, offset = 0): Promise<{ media: ChatMediaItem[] }> {
  return apiFetch(`/api/v1/media/all?limit=${limit}&offset=${offset}`);
}

export function resolveAuthenticatedAssetUrl(
  url: string,
  options: { width?: number; firstFrame?: boolean; preserveAnimation?: boolean } = {},
): string {
  if (!url.startsWith('/')) return url;
  const tokens = loadTokens();
  const resolved = new URL(`${API_BASE}${url}`);
  if (tokens?.access_token) resolved.searchParams.set('token', tokens.access_token);
  if (options.width && options.width > 0) resolved.searchParams.set('w', String(Math.round(options.width)));
  if (options.firstFrame) resolved.searchParams.set('frame', 'first');
  if (options.preserveAnimation) resolved.searchParams.set('animated', '1');
  return resolved.toString();
}

export function resolveImageUrl(url: string, thumbnailWidth?: number): string {
  return resolveAuthenticatedAssetUrl(url, { width: thumbnailWidth });
}

export async function sendMessageToTelegram(messageId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/messages/${messageId}/send-to-telegram`, { method: 'POST' });
}

export type ChatSendImage = {
  base64: string;
  mime_type: string;
  ttlDays?: number;
};

export type ChatSendDocument = {
  base64?: string;
  uploadId?: string;
  filename: string;
  mime_type?: string;
};

export type DisplayStatePayload = {
  mode?: 'face' | 'media';
  base_mood?: string;
  reactions?: string[];
  media_url?: string;
  loop_reaction?: string;
  clear_loop?: boolean;
};

export type GeneratedImage = {
  image_base64: string;
  image_url?: string;
  prompt_used: string;
};

export type ChatSendResponse = {
  reply_text: string;
  user_only?: boolean;
  reasoning_content?: string | null;
  message_id: number;
  user_message_id?: number;
  user_message_images?: MessageImage[];
  chat_id: number;
  generated_images?: GeneratedImage[];
  response_images?: MessageImage[];
  response_attachments?: MessageAttachment[];
  display_state?: DisplayStatePayload | null;
  model_fallback_notice?: string | null;
  preferred_model_reset?: boolean;
  aborted?: boolean;
  tool_calls?: ToolCall[];
  token_count?: number;
  reasoning_tokens?: number;
  prompt_id?: number | null;
  prompt_name?: string | null;
  agent_id?: number | null;
  model_name?: string | null;
  provider_name?: string | null;
  message_usage?: MessageUsage | null;
  usage?: {
    tokens_used: number;
    used_model: string;
    used_provider: string;
    prompt_tokens: number;
    completion_tokens: number;
    cache_hit_tokens: number;
    cache_miss_tokens: number;
    reasoning_tokens: number;
    calls: TokenUsageCall[];
  };
  /** Токены user-сообщения (если было сохранено новое). */
  user_token_count?: number;
  /** Результат броска d20 (1..20) в режиме Dice Roll Mode, иначе отсутствует. */
  dice_roll?: number;
  /** Полные trace ad-hoc субагентов (для UI-блока «Сабагенты»). */
  subagents?: SubagentTrace[];
};

export type ChatContextTokens = {
  messages_tokens: number;
  reasoning_tokens: number;
  archived_tokens: number;
  active_messages: number;
  archived_messages: number;
  system_prompt_tokens: number;
  latest_prompt_tokens: number;
  latest_completion_tokens: number;
  latest_total_tokens: number;
  latest_cache_usage_reported?: boolean;
  latest_cache_hit_tokens: number;
  latest_cache_miss_tokens: number;
  latest_reasoning_tokens: number;
  latest_model_name: string | null;
  current_context_tokens: number;
  context_source?:'provider'|'local';
  context_measurement_stale?:boolean;
  context_summary: ContextSummary | null;
};

export type ContextSummary = {
  content: string;
  through_timeline_index: number;
  source_message_count: number;
  token_count: number;
  context_limit: number;
  model_name: string | null;
  provider_name: string | null;
  updated_at: number;
};

export async function getChatContextTokens(chatId: number): Promise<ChatContextTokens> {
  return apiFetch(`/api/v1/chats/${chatId}/context-tokens`);
}

export async function sendChatMessage(text: string, chatId: number, images?: ChatSendImage[], displayManifest?: { moods: string[]; reactions: string[] }, currentDisplayState?: DisplayStatePayload | null): Promise<ChatSendResponse> {
  const body: Record<string, unknown> = { text, is_desktop:true };
  if(!Number.isSafeInteger(chatId)||chatId<=0)throw Error('chat_id_required');
  if (chatId) body.chat_id = chatId;
  if (images && images.length > 0) body.images = images;
  const scopeCurrent = captureDesktopRequestScope();
  const count = await countThemeTools(chatId);
  if (!scopeCurrent()) throw Error('chat_scope_changed');
  if (count) body.theme_tool_count = count;
  if (displayManifest) body.display_manifest = displayManifest;
  if (currentDisplayState) body.current_display_state = currentDisplayState;
  return apiFetch('/api/v1/chat/send', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

// ---------- SSE Streaming (fallback, kept for reference) ----------

export type DesktopActionPayload = {
  /** Originating conversation. value.chat_id can instead be the target of a link. */
  chat_id?: number;
  action: 'open_widget' | 'close_widget' | 'set_widget_data' | 'open_note' | 'read_widget_state' | 'toggle_panel' | 'execute_macro' | 'suggest_macro' | 'suggest_appearance' | 'suggest_widget' | 'suggest_skill' | 'suggest_chat_layout' | 'devops_confirmation' | 'suggest_devops_runbook' | 'suggest_server_creds_update' | 'mcp_confirmation' | 'mcp_install_progress' | 'pc_command_confirmation' | 'confirmation_resolved' | 'browser_action_confirmation' | 'browser_action_confirmation_resolved' | 'browser_download_confirmation' | 'browser_download_confirmation_resolved' | 'file_action_confirmation' | 'edit_file_lines_confirmation' | 'email_confirmation' | 'chat_title_update' | 'screen_capture_confirmation' | 'webcam_capture_confirmation' | 'suggest_chat_link';
  target?: string;
  value?: { projectId?: string; scope?: string; name?: string; version?: string; proposal_id?: string; profile?: import('./appearance-schema').AppearanceProfile | import('./chat-layout-schema').ChatLayoutProfile; local_draft?: string; title?: string; content?: string; note_id?: number; macro_name?: string; target_path?: string; description?: string; commands?: string[]; confirmation_id?: string; server_name?: string; server_id?: number; host?: string; command?: string; current_username?: string; new_username?: string; reason?: string; use_ssh_key?: boolean; remove_password?: boolean; chat_id?: number; from?: string; to?: string; subject?: string; body?: string; purpose?: string; camera_name?: string };
};

export type TransitStop = {
  coords: [number, number]; // [lat, lng]
  name: string;
};

export type NearbyPlace = {
  id: number;
  lat: number;
  lng: number;
  name: string;
  address?: string;
  hours?: string;
  category?: string;
};

export type MapUpdatePayload = {
  action: 'show_place' | 'draw_route' | 'transit_route' | 'poi_search';
  lat?: number;
  lng?: number;
  label?: string;
  from?: { lat: number; lng: number; label: string };
  to?: { lat: number; lng: number; label: string };
  route?: [number, number][];
  // transit_route fields
  routeName?: string;
  path?: [number, number][]; // [lat, lng][] — full route polyline
  stops?: TransitStop[];
  // poi_search fields
  places?: NearbyPlace[];
  query?: string;
};

export type StreamCallbacks = {
  onIntermediate?: (text: string) => void;
  onDisplayState?: (state: DisplayStatePayload) => void;
  onDesktopAction?: (action: DesktopActionPayload) => void;
  onToolStatus?: (text: string) => void;
  onMapUpdate?: (data: MapUpdatePayload) => void;
  onDiceRoll?: (roll: number) => void;
  onUserMessageSaved?: (data: { message_id: number; images?: MessageImage[] }) => void;
  /** Стрим текстовых токенов от модели в реальном времени (оттроттлено бэкендом). */
  onStreamToken?: (text: string) => void;
  /** Стрим reasoning-токенов в реальном времени. */
  onReasoningStream?: (text: string) => void;
  onDone?: (result: ChatSendResponse) => void;
  onError?: (err: string, message?: string) => void;
};

// ---------- WebSocket ----------

let ws: WebSocket | null = null;
const resourceEvents = createRuntimeResourceEvents(captureDesktopRequestScope);
export const onRuntimeResourceUpdate = resourceEvents.subscribe;
export const receiveNativeWidgetResource = resourceEvents.relay;
const pendingBrowserDownloadEvents = new Map<string, Record<string, unknown>>();
let browserDownloadBridgeInitialized = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let wsTokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let wsAuthRefreshAckTimer: ReturnType<typeof setTimeout> | null = null;
const WS_RECONNECT_ATTEMPTS = 5;
const WS_RECONNECT_DELAY_MS = 5_000;
// Scheduled backups and restarts can outlast the usual five attempts.
const WS_UPDATE_RECONNECT_ATTEMPTS = Math.ceil(5 * 60_000 / WS_RECONNECT_DELAY_MS);
const WS_CONNECT_TIMEOUT_MS = 5_000;
let reconnectAttempt = 0, reconnectEpoch = 0;
let wsConnectTimer: ReturnType<typeof setTimeout> | null = null;
let wsLivenessTimer: ReturnType<typeof setTimeout> | null = null;
export type WebSocketConnectionState = { status: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed'; attempt: number; maxAttempts: number; serverUpdating: boolean };
let wsConnectionState: WebSocketConnectionState = { status: 'idle', attempt: 0, maxAttempts: WS_RECONNECT_ATTEMPTS, serverUpdating: false };
const wsConnectionListeners = new Set<() => void>();
export const getWebSocketConnectionState = () => wsConnectionState;
export const onWebSocketConnectionState = (listener: () => void) => { wsConnectionListeners.add(listener); return () => { wsConnectionListeners.delete(listener); }; };
function publishWsConnection(status: WebSocketConnectionState['status'], attempt = reconnectAttempt, serverUpdating = wsConnectionState.serverUpdating) {
  const maxAttempts = serverUpdating ? WS_UPDATE_RECONNECT_ATTEMPTS : WS_RECONNECT_ATTEMPTS;
  wsConnectionState = { status, attempt, maxAttempts, serverUpdating };
  for (const listener of [...wsConnectionListeners]) { try { listener(); } catch {} }
}
function scheduleWsReconnect(refresh = false) {
  if (reconnectTimer || wsConnectionState.status === 'failed') return;
  if (reconnectAttempt >= (refresh ? WS_RECONNECT_ATTEMPTS : wsConnectionState.maxAttempts)) { publishWsConnection('failed'); return; }
  reconnectAttempt++;
  publishWsConnection('reconnecting');
  const epoch = reconnectEpoch;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void (async () => {
      if (epoch !== reconnectEpoch) return;
      if (refresh) {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        let refreshed = false;
        try { refreshed = await Promise.race([refreshWebSocketAccessToken(), new Promise<boolean>(resolve => { timeout = setTimeout(() => resolve(false), WS_CONNECT_TIMEOUT_MS); })]); }
        catch {} finally { clearTimeout(timeout); }
        if (epoch !== reconnectEpoch) return;
        if (!refreshed) { scheduleWsReconnect(true); return; }
      }
      initWebSocket();
    })();
  }, WS_RECONNECT_DELAY_MS);
}

// Only results are replayed after reconnect; execute_ipc is never replayed.
const ipcResultOutbox = new Map<string, { payload: Record<string, unknown>; current: () => boolean; timer: ReturnType<typeof setTimeout> }>();
function acknowledgeIpcResult(id: string) { const result = ipcResultOutbox.get(id); if (result) clearTimeout(result.timer); ipcResultOutbox.delete(id); }
function flushIpcResults() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  for (const [id, result] of ipcResultOutbox) {
    if (!result.current()) { acknowledgeIpcResult(id); continue; }
    try { ws.send(JSON.stringify(result.payload)); } catch { break; }
  }
}
function queueIpcResult(payload: Record<string, unknown> & { request_id: string }, current: () => boolean) {
  if (!current()) return;
  acknowledgeIpcResult(payload.request_id);
  while (ipcResultOutbox.size >= 100) acknowledgeIpcResult(ipcResultOutbox.keys().next().value!);
  ipcResultOutbox.set(payload.request_id, { payload, current, timer: setTimeout(() => acknowledgeIpcResult(payload.request_id), 120_000) });
  flushIpcResults();
}
let wsTokenRefreshPromise: Promise<boolean> | null = null;

export type RoomEvent = { stream_id?: string; sequence?: number; can_queue_messages?: boolean; content?: string; reasoning_content?: string; created_at?: number; regenerate_message_id?: number | null } & (
  | { type: 'room_user_message'; chat_id: number; message_id: number | null; timeline_index?: number; sender_user_id: number; text: string; view_id?:string; images?: MessageImage[]; attachments?: MessageAttachment[]; questionnaire_response?: import('./message-questionnaires').QuestionnaireResponse }
  | { type: 'chat_agent_start'; chat_id: number; agent_id: number | null; agent_name: string; owner_user_id: number; initiator_user_id?: number; is_voice?: boolean; view_id?: string; voice_request_id?: string; speech_text?: string; speech_intermediates?: string[]; intermediate_messages?: string[]; conversation_worker_result?: boolean; reason: 'mention' | 'auto' | 'manual'; prompt_id?: number | null; prompt_name?: string | null; prompt_image_url?: string | null }
  | ConversationWorkerReady
  | { type: 'chat_conversation_worker_delivery_failed'; chat_id: number; worker_id: string; owner_user_id: number; view_id?: string }
  | { type: 'chat_conversation_worker_consumed'; chat_id: number; worker_id: string; owner_user_id: number }
  | { type: 'chat_conversation_worker_delivery'; chat_id: number; worker_id: string; view_id: string; voice_request_id: string; status: 'started' | 'busy' | 'missing' }
  | { type: 'chat_agent_token'; chat_id: number; agent_id: number | null; text: string; speech_delta?: string }
  | { type: 'chat_agent_reasoning'; chat_id: number; agent_id: number | null; text: string }
  | { type: 'chat_agent_done'; chat_id: number; agent_id: number | null; owner_user_id: number; initiator_user_id: number; is_voice?: boolean; view_id?:string; voice_request_id?: string; conversation_worker_result?: boolean; result: any }
  | { type: 'chat_agent_error'; chat_id: number; agent_id: number | null; initiator_user_id?: number; is_voice?: boolean; view_id?: string; voice_request_id?: string; error: string; message?: string }
  | { type: 'room_message_variant_changed'; chat_id: number; message: Message; initiator_user_id: number }
  | { type: 'chat_conversation_playback_interrupted'; chat_id: number; message: Message }
  | { type: 'chat_subagent_trace'; chat_id: number; message_id?: number; variant_index?: number; trace: SubagentTrace }
  | { type: 'chat_intermediate'; chat_id: number; text: string; speech?: string }
  | { type: 'chat_tool_status'; chat_id: number; text: string; call?: ToolCall }
  | { type: 'chat_intuition'; chat_id: number; agent_id: number | null; snapshot: import('./intuition-service').IntuitionSnapshot | null }
  | { type: 'chat_desktop_action'; chat_id: number; action: string; target?: string; value?: any }
  | { type: 'chat_display_state'; chat_id: number; [key: string]: any }
  | { type: 'chat_map_update'; chat_id: number; [key: string]: any }
  | { type: 'chat_dice_roll'; chat_id: number; roll: number }
  | { type: 'room_members_updated'; chat_id: number }
  | { type: 'room_message_deleted'; chat_id: number; message_id: number; initiator_user_id: number }
  | { type: 'room_message_edited'; chat_id: number; message_id: number; initiator_user_id: number; content: string }
  | { type: 'chat_user_message_saved'; chat_id: number; message_id: number | null; view_id?:string; text?:string; sender_user_id?:number; attachments?:MessageAttachment[]; timeline_index?: number; images?: MessageImage[]; questionnaire_response?: import('./message-questionnaires').QuestionnaireResponse }
  | { type: 'chat_pending_messages_changed'; chat_id: number }
  | { type: 'chat_queue_done'; chat_id: number });

type WsCallbacks = StreamCallbacks & {
  onConnect?: () => void;
  onDisconnect?: () => void;
  onModelCatalogUpdated?: (change?: ModelPreferenceChange) => void;
  onMcpSettingsUpdated?: () => void;
  onTaskResult?: (data: { chat_id: number; text: string; is_new_chat: boolean }) => void;
  onNewspaperRunEvent?: (run: NewspaperRun) => void;
  onRoomEvent?: (event: RoomEvent) => void;
  onChatUpdated?: (data: {
    chat_id: number;
    message_id: number;
    phase: 'user' | 'assistant';
  }) => void;
};

let wsCallbacks: WsCallbacks = {};
export function localMcpScope(userId?:number):string {
  const id=userId??JSON.parse(localStorage.getItem('chatter_user')||'null')?.id;
  if(!Number.isSafeInteger(id)||id<=0)throw new Error('mcp_account_not_ready');
  return accountScope(id);
}
export function localSkillScope() {
  return DEVICE_SCOPE;
}

export async function enabledLocalSkills(scope = localSkillScope()) {
  const entries = await window.electronAPI?.skills?.list(scope) ?? [];
  return entries.filter(s => s.enabled).map(({ name, description }) => ({ name, description }));
}

let skillSyncRevision = 0;
export async function syncLocalSkills(socket = ws) {
  if (!socket || socket.readyState !== WebSocket.OPEN || !window.electronAPI?.skills) return;
  const scope = localSkillScope(), revision = ++skillSyncRevision;
  const skills = await enabledLocalSkills(scope);
  if (revision !== skillSyncRevision || ws !== socket || socket.readyState !== WebSocket.OPEN || scope !== localSkillScope()) return;
  socket.send(JSON.stringify({ type: 'skills_local_sync', skills: skills.slice(0, 64).map(({ name, description }) =>
    ({ name, description: description.slice(0, 240) })), total: skills.length, management: !!window.electronAPI.skills.manage }));
}

export async function syncLocalMcp(socket=ws){
  if(!socket||socket.readyState!==WebSocket.OPEN||!window.electronAPI?.localMcpManage)return;
  const scope=localMcpScope();
  const list=await window.electronAPI.localMcpManage({action:'list',scope});
  if(ws!==socket||socket.readyState!==WebSocket.OPEN||scope!==localMcpScope())return;
  const connections=list.map(({id,name,enabled,mode,timeout_seconds,selected_tools,tool_mode_exceptions,tools,resources,resource_templates,capabilities,server_info,approval_policy,config_revision,installed_version}:any)=>
    ({id,name,enabled,mode,timeout_seconds,selected_tools,tool_mode_exceptions,tools,resources,resource_templates,capabilities,server_info,approval_policy,config_revision,installed_version}));
  if(JSON.stringify(connections).length>2_000_000)throw new Error('mcp_local_snapshot_too_large');
  socket.send(JSON.stringify({type:'mcp_local_sync',connections}));
}
const localMcpRequests=new Set<string>();
const commandRequests = new Map<string, WebSocket | null>();

// Multi-subscriber room events (newspaper reader chat etc.), filtered by chat_id.
const roomEventSubscribers = new Set<(event: RoomEvent) => void>();
const activeChatSse = new Map<number, () => boolean>();

/** Subscribe to the unified chat event stream (chat_agent_*, room_*, chat_*).
 *  Returns an unsubscribe function. */
export function subscribeRoomEvents(cb: (event: RoomEvent) => void): () => void {
  roomEventSubscribers.add(cb);
  return () => {
    roomEventSubscribers.delete(cb);
  };
}

const dispatchRoomEvent = (event: RoomEvent) => {
  wsCallbacks.onRoomEvent?.(event);
  for (const cb of roomEventSubscribers) {
    try { cb(event); } catch (err) {
      console.warn('[ws] room event subscriber failed:', err);
    }
  }
};

const flushBrowserDownloadEvents = (socket: WebSocket) => {
  if (socket.readyState !== WebSocket.OPEN) return;
  for (const download of pendingBrowserDownloadEvents.values()) {
    socket.send(JSON.stringify({ type: 'browser_download_requested', download }));
  }
};

const ensureBrowserDownloadBridge = () => {
  if (browserDownloadBridgeInitialized || !window.electronAPI?.onBrowserDownloadRequested) return;
  browserDownloadBridgeInitialized = true;
  window.electronAPI.onBrowserDownloadRequested((download) => {
    if (!download?.download_id) return;
    pendingBrowserDownloadEvents.set(download.download_id, download as unknown as Record<string, unknown>);
    if (ws?.readyState === WebSocket.OPEN) flushBrowserDownloadEvents(ws);
  });
  window.electronAPI.onBrowserDownloadResolved(({ download_id }) => {
    if (download_id) pendingBrowserDownloadEvents.delete(download_id);
  });
};

const refreshWebSocketAccessToken = (): Promise<boolean> => {
  if (wsTokenRefreshPromise) return wsTokenRefreshPromise;

  wsTokenRefreshPromise = (async () => {
    const tokens = loadTokens();
    if (!tokens?.refresh_token) return false;
    const refreshTokenUsed = tokens.refresh_token;

    const refreshed = await refreshToken(refreshTokenUsed);
    if (!refreshed) return false;

    // The user may have logged out or another request may already have rotated
    // the stored token while this refresh was in flight.
    if (loadTokens()?.refresh_token !== refreshTokenUsed) return false;

    saveTokens(refreshed);
    return true;
  })().finally(() => {
    wsTokenRefreshPromise = null;
  });

  return wsTokenRefreshPromise;
};

const getAccessTokenTiming = (token: string): { issuedAtMs: number; expiresAtMs: number } | null => {
  try {
    const encoded = token.split('.')[1];
    if (!encoded) return null;
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const payload = JSON.parse(atob(padded)) as { iat?: number; exp?: number };
    if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return null;
    return {
      issuedAtMs: Number(payload.iat) * 1000,
      expiresAtMs: Number(payload.exp) * 1000,
    };
  } catch {
    return null;
  }
};

const scheduleWebSocketTokenRefresh = (socket: WebSocket) => {
  if (wsTokenRefreshTimer) clearTimeout(wsTokenRefreshTimer);
  wsTokenRefreshTimer = null;

  const accessToken = loadTokens()?.access_token;
  const timing = accessToken ? getAccessTokenTiming(accessToken) : null;
  if (!timing) return;

  const tokenLifetimeMs = Math.max(0, timing.expiresAtMs - timing.issuedAtMs);
  const refreshAheadMs = Math.min(60_000, Math.max(5_000, tokenLifetimeMs * 0.1));
  const delayMs = Math.max(1_000, timing.expiresAtMs - Date.now() - refreshAheadMs);

  wsTokenRefreshTimer = setTimeout(() => {
    wsTokenRefreshTimer = null;
    void refreshWebSocketAccessToken().then((refreshed) => {
      if (ws !== socket) return;
      if (refreshed) {
        const accessToken = loadTokens()?.access_token;
        if (!accessToken || socket.readyState !== WebSocket.OPEN) {
          reconnectAuthenticatedWebSocket();
          return;
        }

        try {
          socket.send(JSON.stringify({ type: 'auth_refresh', token: accessToken }));
          if (wsAuthRefreshAckTimer) clearTimeout(wsAuthRefreshAckTimer);
          wsAuthRefreshAckTimer = setTimeout(() => {
            wsAuthRefreshAckTimer = null;
            if (ws === socket) reconnectAuthenticatedWebSocket();
          }, 10_000);
        } catch {
          reconnectAuthenticatedWebSocket();
        }
        return;
      }

      // A temporary refresh failure should not immediately kill a still-valid socket.
      wsTokenRefreshTimer = setTimeout(() => {
        wsTokenRefreshTimer = null;
        if (ws === socket) scheduleWebSocketTokenRefresh(socket);
      }, 10_000);
    });
  }, delayMs);
};

const taskResultSubscribers=new Set<NonNullable<WsCallbacks['onTaskResult']>>();
const chatUpdatedSubscribers=new Set<NonNullable<WsCallbacks['onChatUpdated']>>();
const connectionSubscribers=new Set<NonNullable<WsCallbacks['onConnect']>>();
const notifySubscribers=<T extends (...args:any[])=>void>(subscribers:Set<T>,...args:Parameters<T>)=>{for(const subscriber of [...subscribers])try{subscriber(...args);}catch(error){console.warn('[ws] subscriber failed',error);}};
/** Register a global handler for task_result events (scheduler push). */
export function onTaskResult(cb: WsCallbacks['onTaskResult']) {
  if(!cb)return()=>{};taskResultSubscribers.add(cb);return()=>{taskResultSubscribers.delete(cb);};
}

export function onNewspaperRunEvent(cb: WsCallbacks['onNewspaperRunEvent']) {
  wsCallbacks.onNewspaperRunEvent = cb;
  return () => {
    if (wsCallbacks.onNewspaperRunEvent === cb) {
      wsCallbacks.onNewspaperRunEvent = undefined;
    }
  };
}

/** Register a global handler for multi-user room events. */
export function onRoomEvent(cb: WsCallbacks['onRoomEvent']) {
  wsCallbacks.onRoomEvent = cb;
  return () => {
    if (wsCallbacks.onRoomEvent === cb) {
      wsCallbacks.onRoomEvent = undefined;
    }
  };
}

/** Register a handler for messages added to a chat by another client, such as Telegram. */
export function onChatUpdated(cb: NonNullable<WsCallbacks['onChatUpdated']>) {
 chatUpdatedSubscribers.add(cb);return()=>{chatUpdatedSubscribers.delete(cb);};
}

/** Register a persistent handler for desktop actions that may arrive after a chat request has finished. */
export function onDesktopAction(cb: StreamCallbacks['onDesktopAction']) {
  wsCallbacks.onDesktopAction = cb;
  return () => {
    if (wsCallbacks.onDesktopAction === cb) {
      wsCallbacks.onDesktopAction = undefined;
    }
  };
}

/** Register a persistent handler for map updates initiated outside the desktop chat. */
export function onMapUpdate(cb: StreamCallbacks['onMapUpdate']) {
  wsCallbacks.onMapUpdate = cb;
  return () => {
    if (wsCallbacks.onMapUpdate === cb) {
      wsCallbacks.onMapUpdate = undefined;
    }
  };
}

/** Refresh model-dependent UI after a real WS connection or reconnection. */
export function onWebSocketConnect(cb: NonNullable<WsCallbacks['onConnect']>) {
 connectionSubscribers.add(cb);return()=>{connectionSubscribers.delete(cb);};
}

/** Refresh model-dependent UI after an explicit server catalog update. */
export function onModelCatalogUpdated(cb: NonNullable<WsCallbacks['onModelCatalogUpdated']>) {
  wsCallbacks.onModelCatalogUpdated = cb;
  return () => {
    if (wsCallbacks.onModelCatalogUpdated === cb) wsCallbacks.onModelCatalogUpdated = undefined;
  };
}

export function onMcpSettingsUpdated(cb: NonNullable<WsCallbacks['onMcpSettingsUpdated']>) {
  wsCallbacks.onMcpSettingsUpdated = cb;
  return () => {
    if (wsCallbacks.onMcpSettingsUpdated === cb) wsCallbacks.onMcpSettingsUpdated = undefined;
  };
}

export function onMcpOAuthCompleted(callback: (connectionId: number) => void) {
  const listener = (event: Event) => callback((event as CustomEvent<number>).detail);
  window.addEventListener('mcp-oauth-completed', listener);
  return () => window.removeEventListener('mcp-oauth-completed', listener);
}

export function initWebSocket(callbacks?: WsCallbacks) {
  if (callbacks) wsCallbacks = { ...wsCallbacks, ...callbacks };
  ensureBrowserDownloadBridge();
  if (wsConnectionState.status === 'failed') return;

  // Already connecting or open — skip
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) {
    return;
  }

  const tokens = loadTokens();
  if (!tokens?.access_token) return;

  const wsBase = API_BASE.replace(/^http/, 'ws');
  const socket = new WebSocket(`${wsBase}/ws?token=${tokens.access_token}`);
  ws = socket;
  if (!reconnectAttempt) publishWsConnection('connecting');
  wsConnectTimer = setTimeout(() => { if (ws === socket && socket.readyState === WebSocket.CONNECTING) socket.close(); }, WS_CONNECT_TIMEOUT_MS);
  const touchSocket = () => { if (wsLivenessTimer) clearTimeout(wsLivenessTimer); wsLivenessTimer = setTimeout(() => { if (ws === socket) socket.close(); }, 90_000); };
  const receiveResourceEvent = resourceEvents.connect(() => ws === socket);

  socket.onopen = () => {
    if (ws !== socket) return;
    try { socket.send(JSON.stringify({ type: 'ping' })); } catch { /* socket already closed */ }
    if (wsConnectTimer) clearTimeout(wsConnectTimer); wsConnectTimer = null;
    publishWsConnection('connected'); touchSocket(); flushIpcResults();
    console.log('[ws] connected');
    scheduleWebSocketTokenRefresh(socket);
    wsCallbacks.onConnect?.();notifySubscribers(connectionSubscribers);
    wsCallbacks.onMcpSettingsUpdated?.();
    void syncLocalMcp(socket).catch(error=>console.warn('[mcp] sync failed',error?.message));
    void syncLocalSkills(socket).catch(() => console.warn('[skills] sync failed'));
    flushBrowserDownloadEvents(socket);
    const current = captureDesktopRequestScope();
    void import('./speechRecognition').then(module => {
      if (current() && ws === socket) module.syncIncomingVoicePreference();
    }).catch(() => {});
  };

  socket.onmessage = (ev) => {
    if(ws!==socket)return;
    touchSocket();
    try {
      const msg = JSON.parse(ev.data as string);

      switch (msg.type) {
        case 'room_session':
          roomSessionListeners.forEach((_, listener) => listener(msg));
          break;
        case 'terminal':
          sshTerminalListeners.forEach(listener => listener(msg));
          break;
        case 'browser_release':
          if (typeof msg.key === 'string') void window.electronAPI?.releaseBrowserAgent?.(msg.key);
          break;
        case 'command_output':
          acceptCommandOutput(msg);
          break;
        case 'ipc_result_ack':
          if (typeof msg.request_id === 'string') acknowledgeIpcResult(msg.request_id);
          break;
        case 'resource_changed':
          receiveResourceEvent(msg);
          break;
        case 'task_result': {const data={chat_id:msg.chat_id,text:msg.text,is_new_chat:msg.is_new_chat};wsCallbacks.onTaskResult?.(data);notifySubscribers(taskResultSubscribers,data);break;}
        case 'newspaper_run_updated': wsCallbacks.onNewspaperRunEvent?.(msg.run); break;
        case 'model_catalog_updated': wsCallbacks.onModelCatalogUpdated?.(); break;
        case 'model_preferences_updated': wsCallbacks.onModelCatalogUpdated?.(msg); break;
        case 'mcp_settings_updated':
          wsCallbacks.onMcpSettingsUpdated?.();
          if (Number.isSafeInteger(msg.oauth_connection_id))
            window.dispatchEvent(new CustomEvent('mcp-oauth-completed', { detail: msg.oauth_connection_id }));
          if(msg.resync_local)void syncLocalMcp(socket).catch(error=>console.warn('[mcp] sync failed',error?.message));
          break;
        case 'mcp_local_synced':
          window.dispatchEvent(new CustomEvent('mcp-local-sync',{detail:{error:msg.error||null}}));
          break;
        case 'chat_conversation_worker_ready':
        case 'chat_conversation_playback_interrupted':
        case 'chat_subagent_trace':
        case 'chat_conversation_worker_delivery_failed':
        case 'chat_conversation_worker_consumed':
        case 'chat_conversation_worker_delivery':
        case 'chat_agent_start':
        case 'chat_agent_token':
        case 'chat_agent_reasoning':
        case 'chat_agent_done':
        case 'chat_agent_error':
        case 'chat_intermediate':
        case 'chat_tool_status':
        case 'chat_intuition':
        case 'chat_desktop_action':
        case 'chat_display_state':
        case 'chat_map_update':
        case 'chat_dice_roll':
        case 'chat_user_message_saved':
        case 'room_user_message':
        case 'room_members_updated':
        case 'room_message_deleted':
        case 'room_message_edited':
        case 'room_message_variant_changed':
        case 'chat_queue_done':
        case 'chat_pending_messages_changed':
          if (msg.type === 'chat_conversation_worker_ready') {
            console.info('[conversation-worker] ready websocket', {
              chatId: msg.chat_id, alsoSse: Boolean(msg.also_sse), activeSse: Boolean(activeChatSse.get(msg.chat_id)?.()),
            });
          }
          if (msg.also_sse && activeChatSse.get(msg.chat_id)?.()) break;
          dispatchRoomEvent(msg);
          break;
        // Legacy push channel still used for unwrapped backend events,
        // including automatic titles and confirmation cards. Do not remove.
        case 'desktop_action':
          wsCallbacks.onDesktopAction?.(msg);
          break;
        case 'chat_updated':
          const update = {
            chat_id: Number(msg.chat_id),
            message_id: Number(msg.message_id),
            phase: (msg.phase === 'assistant' ? 'assistant' : 'user') as 'assistant'|'user',
          };
          wsCallbacks.onChatUpdated?.(update);notifySubscribers(chatUpdatedSubscribers,update);
          break;
        case 'auth_refreshed':
          if (wsAuthRefreshAckTimer) clearTimeout(wsAuthRefreshAckTimer);
          wsAuthRefreshAckTimer = null;
          scheduleWebSocketTokenRefresh(socket);
          break;
        case 'auth_refresh_required':
          // Server-side init: access token is about to expire (or just expired).
          // Refresh proactively and send the new token without dropping the socket.
          void refreshWebSocketAccessToken().then((refreshed) => {
            if (ws !== socket) return;
            if (!refreshed) {
              reconnectAuthenticatedWebSocket();
              return;
            }
            const accessToken = loadTokens()?.access_token;
            if (!accessToken || socket.readyState !== WebSocket.OPEN) {
              reconnectAuthenticatedWebSocket();
              return;
            }
            try {
              socket.send(JSON.stringify({ type: 'auth_refresh', token: accessToken }));
              if (wsAuthRefreshAckTimer) clearTimeout(wsAuthRefreshAckTimer);
              wsAuthRefreshAckTimer = setTimeout(() => {
                wsAuthRefreshAckTimer = null;
                if (ws === socket) reconnectAuthenticatedWebSocket();
              }, 10_000);
            } catch {
              reconnectAuthenticatedWebSocket();
            }
          });
          break;
        case 'execute_ipc':
          void trackDesktopOperation(handleExecuteIpc(msg));
          break;
        case 'cancel_ipc':
          if (msg.ipc_type === 'transcribe_voice' && typeof msg.request_id === 'string') {
            cancelIncomingVoiceRequest(incomingVoiceRequests.get(msg.request_id));
          } else if (msg.ipc_type === 'convert_video') {
            (window as any).electronAPI?.cancelVideoConversion(msg.request_id).catch(console.error);
          } else if (msg.ipc_type === 'google_ai') {
            (window as any).electronAPI?.cancelGoogleAi(googleAiRequestChats.get(msg.request_id)).catch(console.error);
          } else if (msg.ipc_type === 'mcp_control') {
            void window.electronAPI?.cancelLocalMcp?.(msg.request_id);
          } else if (msg.ipc_type === 'execute_commands' && commandRequests.get(msg.request_id) === socket) {
            void window.electronAPI?.cancelCommands?.(msg.request_id);
          } else if (msg.ipc_type === 'browser_control') {
            (window as any).electronAPI?.cancelBrowserControl?.(msg.request_id).catch(console.error);
          } else if (msg.ipc_type === 'read_webpage') {
            (window as any).electronAPI?.cancelWebPageRead().catch(console.error);
          } else if (msg.ipc_type === 'widget_workspace' || msg.ipc_type === 'ui_inspection') {
            widgetCaptureRequests.get(msg.request_id)?.abort();
          }
          break;
        case 'error':
          if (['file_too_large', 'user_storage_full', 'server_storage_full', 'upload_expired', 'upload_failed'].includes(msg.error) && Number.isSafeInteger(msg.chat_id) && msg.chat_id > 0) {
            dispatchRoomEvent({ type: 'chat_agent_error', chat_id: msg.chat_id, agent_id: null, error: msg.error, view_id: msg.view_id });
          }
          break;
        case 'ping':
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'pong', t: msg.t || Date.now() }));
          }
          break;
        case 'server_update':
        case 'pong': {
          // A restarted server has no memory of the old lock. The authenticated
          // ping reply is our snapshot, including after a rollback to an older API.
          if (msg.type === 'pong') {
            reconnectAttempt = 0;
            receiveResourceEvent(msg);
          } else if (typeof msg.server_updating !== 'boolean') break;
          const updating = msg.server_updating === true;
          if (updating !== wsConnectionState.serverUpdating) {
            publishWsConnection('connected', reconnectAttempt, updating);
          }
          break;
        }
      }
    } catch { /* ignore malformed JSON */ }
  };

  socket.onclose = (ev) => {
    console.warn('[ws] closed', { code: ev.code, reason: ev.reason });
    const wasCurrentSocket = ws === socket;
    for (const [id, owner] of commandRequests) {
      if (owner === socket) void window.electronAPI?.cancelCommands?.(id);
    }
    for (const request of incomingVoiceRequests.values()) if (request.socket === socket) cancelIncomingVoiceRequest(request);
    if (wasCurrentSocket) {
      ws = null;
      void window.electronAPI?.releaseBrowserAgent?.();
    }
    if (wasCurrentSocket && wsTokenRefreshTimer) {
      clearTimeout(wsTokenRefreshTimer);
      wsTokenRefreshTimer = null;
    }
    if (wasCurrentSocket && wsAuthRefreshAckTimer) {
      clearTimeout(wsAuthRefreshAckTimer);
      wsAuthRefreshAckTimer = null;
    }
    if (wasCurrentSocket) {
      for(const id of localMcpRequests)void window.electronAPI?.cancelLocalMcp?.(id);
      for (const controller of widgetCaptureRequests.values()) controller.abort();
      wsCallbacks.onDisconnect?.();
    }

    if (wasCurrentSocket) {
      if (wsConnectTimer) clearTimeout(wsConnectTimer); wsConnectTimer = null;
      if (wsLivenessTimer) clearTimeout(wsLivenessTimer); wsLivenessTimer = null;
      if (ev.code === 4002) publishWsConnection('failed');
      else scheduleWsReconnect(ev.code === 4001);
    }
  };

  socket.onerror = () => {
    console.warn('[ws] error');
  };
}

export function closeWebSocket(preserveUpdate = false) {
  if (!preserveUpdate) void window.electronAPI?.releaseBrowserAgent?.();
  if (!preserveUpdate) clearCommandOutput();
  reconnectEpoch++; reconnectAttempt = 0;
  publishWsConnection('idle', 0, preserveUpdate && wsConnectionState.serverUpdating);
  if (wsConnectTimer) clearTimeout(wsConnectTimer); wsConnectTimer = null;
  if (wsLivenessTimer) clearTimeout(wsLivenessTimer); wsLivenessTimer = null;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (wsTokenRefreshTimer) clearTimeout(wsTokenRefreshTimer);
  if (wsAuthRefreshAckTimer) clearTimeout(wsAuthRefreshAckTimer);
  reconnectTimer = null;
  wsTokenRefreshTimer = null;
  wsAuthRefreshAckTimer = null;
  ws?.close(1000);
  ws = null;
}

export function reconnectWebSocket() {
  closeWebSocket(true);
  initWebSocket();
}

// Token maintenance must not silently restart an exhausted user-visible budget.
function reconnectAuthenticatedWebSocket() {
  if (wsConnectionState.status === 'idle' || wsConnectionState.status === 'failed') return;
  const attempt = reconnectAttempt;
  closeWebSocket(true);
  reconnectAttempt = attempt;
  if (attempt) publishWsConnection('reconnecting');
  initWebSocket();
}

type SessionListener = (message: import('../../main/room-session-types').RoomSessionNotice & { id: string }) => void;
const roomSessionListeners = new Map<SessionListener, () => boolean>();
export function onRoomSession(listener: SessionListener, joined: () => boolean) {
  roomSessionListeners.set(listener, joined);
  return () => { roomSessionListeners.delete(listener); };
}
export function sendRoomSession(message: Record<string, unknown>) {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify({ ...message, type: 'room_session' }));
  return true;
}

const sshTerminalListeners = new Set<(event: import('../../main/terminal-types').TerminalEvent) => void>();
export function onSshTerminal(listener: (event: import('../../main/terminal-types').TerminalEvent) => void) {
  sshTerminalListeners.add(listener);
  return () => { sshTerminalListeners.delete(listener); };
}
export async function sendSshTerminal(message: import('../../main/terminal-types').TerminalRequest) {
  if (ws?.readyState !== WebSocket.OPEN) throw new Error('not_connected');
  ws.send(JSON.stringify({ ...message, type: 'terminal' }));
}

export function isWsConnected(): boolean {
  return ws !== null && ws.readyState === WebSocket.OPEN;
}

// ── Send chat_send via WS (unified) ──

/** Unified trigger. Streaming is delivered via unified chat events.
 * Resolves to false when the trigger could not be delivered at all
 * (WS send failed and the SSE fallback failed to open). */
type ChatTriggerInput = {
  questionnaire_submission?: import('./message-questionnaires').QuestionnaireSubmission;
  text: string;
  chatId: number;
  viewId?: string;
  images?: ChatSendImage[];
  documents?: ChatSendDocument[];
  displayManifest?: { moods: string[]; reactions: string[] };
  currentDisplayState?: DisplayStatePayload | null;
  isVoice?: boolean;
  conversation_mode?: boolean;
  conversation_playback?: ConversationPlayback;
  voiceRequestId?: string;
  preferredModel?: string | null;
  regenerate_hint?: string;
  skip_user_history?: boolean;
  regenerate_from_history?: boolean;
  regenerate_message_id?: number;
  dice_mode?: 'normal' | 'always_one' | 'always_twenty';
  agentId?: number;
  userOnly?: boolean;
  countAsUserMessage?: boolean;
  newspaperContext?: NewspaperChatContext;
};

async function countThemeTools(chatId: number): Promise<number> {
  try {
    const count = await (window.electronAPI as any)?.customThemeTool?.({ action: 'count', chatId });
    return Number.isInteger(count) && count > 0 && count <= 64 ? count : 0;
  } catch {
    // Older desktop builds or a closing shell must not block sending a message.
    return 0;
  }
}

function serializeChatTrigger(payload: Omit<ChatTriggerInput, 'chatId'> & { chatId?: number; themeToolCount?: number }) {
  const msg: Record<string, unknown> = { text: payload.text };
  if (payload.questionnaire_submission) msg.questionnaire_submission = payload.questionnaire_submission;
  if (payload.chatId) msg.chat_id = payload.chatId;
  if (payload.viewId) msg.view_id = payload.viewId;
  if (payload.images?.length) msg.images = payload.images;
  if (payload.documents?.length) msg.documents = payload.documents;
  if (payload.themeToolCount) msg.theme_tool_count = payload.themeToolCount;
  if (payload.displayManifest) msg.display_manifest = payload.displayManifest;
  if (payload.currentDisplayState) msg.current_display_state = payload.currentDisplayState;
  if (payload.isVoice) msg.is_voice = true;
  if (payload.conversation_mode) {
    msg.conversation_mode = true;
    if (payload.conversation_playback) msg.conversation_playback = payload.conversation_playback;
  }
  if (payload.voiceRequestId) msg.voice_request_id = payload.voiceRequestId;
  if (payload.preferredModel) msg.preferred_model = payload.preferredModel;
  if (payload.regenerate_hint) msg.regenerate_hint = payload.regenerate_hint;
  if (payload.skip_user_history) msg.skip_user_history = true;
  if (payload.regenerate_from_history) msg.regenerate_from_history = true;
  if (payload.regenerate_message_id) msg.regenerate_message_id = payload.regenerate_message_id;
  if (payload.dice_mode) msg.dice_mode = payload.dice_mode;
  if (payload.agentId) msg.agent_id = payload.agentId;
  if (payload.userOnly) msg.user_only = true;
  if (payload.countAsUserMessage === false) msg.count_as_user_message = false;
  if (payload.newspaperContext) msg.newspaper_context = payload.newspaperContext;
  return msg;
}

export async function sendChatTrigger(input: ChatTriggerInput) {
  const payload: ChatTriggerInput & { themeToolCount?: number } = { ...input };
  const scopeCurrent = captureDesktopRequestScope();
  if(!Number.isSafeInteger(payload.chatId)||payload.chatId<=0)throw Error('chat_id_required');
  await pendingVariantActivations.get(variantActivationKey(payload.chatId));
  if (scopeCurrent() && payload.agentId == null && !payload.conversation_mode && !payload.userOnly)
    payload.themeToolCount = await countThemeTools(payload.chatId);
  if(!scopeCurrent())throw Error('chat_scope_changed');
  if (ws && ws.readyState === WebSocket.OPEN) {
    const msg = { type: 'chat_send', ...serializeChatTrigger(payload) };
    let wsSent = false;
    try {
      ws.send(JSON.stringify(msg));
      wsSent = true;
    } catch (err) {
      console.warn('[ws] failed to send chat_send, falling back to SSE:', err);
    }
    if (wsSent) return true;
  }

  // Fallback: SSE (same unified event stream).
  return trackDesktopOperation(sendChatTriggerSSE(payload, scopeCurrent));
}

// ── Stop chat generation ──
/** Resolve on persistence, not merely on successful transport delivery. */
export function sendQuestionnaireTrigger(payload: Parameters<typeof sendChatTrigger>[0] & { chatId: number; questionnaire_submission: import('./message-questionnaires').QuestionnaireSubmission }): Promise<void> {
  return new Promise((resolve, reject) => {
    const submission = payload.questionnaire_submission;
    const finish = (error?: Error) => { clearTimeout(timer); unsubscribe(); error ? reject(error) : resolve(); };
    const unsubscribe = subscribeRoomEvents(event => {
      if (event.chat_id !== payload.chatId) return;
      if(event.type==='chat_user_message_saved'&&payload.viewId&&event.view_id&&payload.viewId!==event.view_id)return;
      if (event.type === 'chat_user_message_saved' && event.message_id && event.questionnaire_response) {
        const r = event.questionnaire_response;
        if (r.source_message_id === submission.source_message_id && r.source_variant_index === submission.source_variant_index && r.form_id === submission.form_id && r.schema === submission.schema) finish();
      } else if (event.type === 'chat_agent_error') finish(new Error(event.error));
    });
    const timer = setTimeout(() => finish(new Error('questionnaire_ack_timeout')), 60_000);
    void sendChatTrigger(payload).then(delivered => { if (!delivered) finish(new Error('connection_lost')); }, error => finish(error instanceof Error ? error : new Error('connection_lost')));
  });
}


/** Stop the currently running chat run (single or room). */
export function stopRoomStream(chatId: number) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'room_stop', chat_id: chatId }));
  }
  const tokens = loadTokens();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (tokens?.access_token) headers['Authorization'] = `Bearer ${tokens.access_token}`;
  fetch(`${API_BASE}/api/v1/chats/${chatId}/room/stop`, { method: 'POST', headers }).catch(() => {});
}

// ── SSE fallback (kept for when WS is not connected) ──

async function sendChatTriggerSSE(payload: ChatTriggerInput, scopeCurrent: () => boolean = captureDesktopRequestScope()) {
  const attempt = async (isRetry = false): Promise<boolean> => {
    if(!scopeCurrent())throw Error('chat_scope_changed');
    const tokens = loadTokens();
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...getServerConnectionHeaders() };
    if (tokens?.access_token) headers['Authorization'] = `Bearer ${tokens.access_token}`;

    const body = { ...serializeChatTrigger(payload), is_desktop: true };

    const res = await fetch(`${API_BASE}/api/v1/chat/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    if(!scopeCurrent()){await res.body?.cancel();throw Error('chat_scope_changed');}
    if (res.status === 401 && !isRetry && tokens?.refresh_token) {
      const refreshed = await refreshToken(tokens.refresh_token);
      if(!scopeCurrent())throw Error('chat_scope_changed');
      if (refreshed) {
        saveTokens(refreshed);
        return attempt(true);
      }
      clearTokens();
      throw new Error('Session expired');
    }

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, body.error || 'unknown_error', body);
    }
    if (!res.body) throw new Error('ReadableStream not supported');

    // Stream opened — the trigger is delivered. Keep reading in the
    // background: the unified events below drive the UI, and mid-stream
    // transport failures surface as a synthetic chat_agent_error so the
    // client can reset its composer state.
    const sseChatId = payload.chatId ?? null;
    if (sseChatId) activeChatSse.set(sseChatId, scopeCurrent);
    void (async () => {
      const reader = res.body!.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if(!scopeCurrent()){await reader.cancel();return;}
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split('\n\n');
          buffer = chunks.pop() || '';

          for (const chunk of chunks) {
            if (!chunk.trim() || chunk.startsWith(':')) continue;

            const lines = chunk.split('\n');
            let dataStr = '';
            for (const line of lines) {
              if (line.startsWith('data:')) dataStr = line.slice(5).trim();
            }

            if (dataStr) {
              try {
                const data = JSON.parse(dataStr);
                if (data?.type) dispatchRoomEvent(data);
              } catch {
                // ignore malformed JSON
              }
            }
          }
        }
      } catch (err: any) {
        console.warn('[sse] unified chat stream failed mid-stream:', err?.message || String(err));
        if (sseChatId && scopeCurrent()) {
          dispatchRoomEvent({ type: 'chat_agent_error', chat_id: sseChatId, agent_id: null, error: 'connection_lost',
            is_voice: payload.isVoice, view_id: payload.viewId, voice_request_id: payload.voiceRequestId });
        }
      } finally {
        if (sseChatId && activeChatSse.get(sseChatId) === scopeCurrent) activeChatSse.delete(sseChatId);
      }
    })();
    return true;
  };

  try {
    return await attempt();
  } catch (err: any) {
    console.warn('[sse] unified chat trigger failed:', err?.message || String(err));
    if (err instanceof ApiError && ['file_too_large', 'user_storage_full', 'server_storage_full', 'upload_expired', 'upload_failed'].includes(err.code)) throw err;
    return false;
  }
}

// ── Handle execute_ipc from server ──

const googleAiRequestChats = new Map<string, number | undefined>();
const widgetCaptureRequests = new Map<string, AbortController>();

type IncomingVoiceRequest = { id: string; socket: WebSocket | null; cancelled: boolean };
const incomingVoiceRequests = new Map<string, IncomingVoiceRequest>();

function cancelIncomingVoiceRequest(request?: IncomingVoiceRequest) {
  if (!request || request.cancelled) return;
  request.cancelled = true;
  void window.electronAPI.cancelIncomingVoice(request.id).catch(() => {});
}

async function handleExecuteIpc(msg: { request_id: string; ipc_type: string; payload: any; chat_id?: number }) {
  const { request_id, ipc_type, payload } = msg;
  const requestSocket = ws;
  const currentRequest = captureDesktopRequestScope();
  const scopedMcp = ipc_type === 'mcp_control' && ['install', 'read_settings', 'update_settings'].includes(payload?.action);
  const scopedAppearance = ipc_type === 'appearance_workspace'||ipc_type==='widget_workspace'||ipc_type==='ui_inspection';
  const scopedImageRead = ipc_type === 'read_file' && payload?.format === 'image';
  const stopProgress = (ipc_type === 'mcp_control' || ipc_type === 'google_ai' || (ipc_type === 'browser_control' && payload?.action === 'fill'))
    ? window.electronAPI?.onBrowserInputProgress?.(progress => {
        const socket = ws;
        if (progress.request_id === request_id && currentRequest() && socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ipc_progress', ...progress }));
        }
      })
    : undefined;

  let incomingVoiceRequest: IncomingVoiceRequest | undefined;
  try {
    let result: any;

    if (ipc_type === 'transcribe_voice') {
      if (typeof window.electronAPI?.transcribeIncomingVoice !== 'function') throw Error('voice_desktop_unavailable');
      const audio = payload?.audio_base64;
      if (typeof audio !== 'string' || !audio.length || audio.length > MAX_INCOMING_VOICE_BASE64) throw Error('voice_desktop_invalid_audio');
      if (incomingVoiceRequests.has(request_id)) return;
      const request = { id: crypto.randomUUID(), socket: requestSocket, cancelled: false };
      incomingVoiceRequest = request;
      incomingVoiceRequests.set(request_id, request);
      const { getIncomingVoicePreferences } = await import('./speechRecognition');
      if (!currentRequest() || request.cancelled) throw Error('voice_desktop_cancelled');
      result = await window.electronAPI.transcribeIncomingVoice(request.id, audio, getIncomingVoicePreferences());
      if (request.cancelled) throw Error('voice_desktop_cancelled');
    } else if (ipc_type === 'manage_skills') {
      if (!currentRequest() || !window.electronAPI?.skills?.manage) throw Error('skill_unavailable');
      const scope = localSkillScope();
      const reply = await window.electronAPI.skills.manage(scope, payload);
      if (!currentRequest() || scope !== localSkillScope()) throw Error('skill_unavailable');
      if (payload.action === 'edit' || payload.action === 'install') window.dispatchEvent(new Event('skills-changed'));
      if (reply.proposal) {
        if (!wsCallbacks.onDesktopAction) throw Error('skill_desktop_not_ready');
        wsCallbacks.onDesktopAction({ action: 'suggest_skill', chat_id: msg.chat_id, value: {
          ...reply.proposal, scope, proposal_id: crypto.randomUUID(),
        } });
      }
      result = reply.result;
    } else if (ipc_type === 'read_skill') {
      if (!currentRequest() || !window.electronAPI?.skills) throw Error('skill_unavailable');
      result = await window.electronAPI.skills.read(localSkillScope(), payload);
    } else if (ipc_type === 'ui_inspection') {
      const requestId = crypto.randomUUID();
      const controller = new AbortController(); widgetCaptureRequests.set(request_id, controller);
      let scope: string | undefined;
      const abort = () => { if (scope) void window.electronAPI.inspectUi(scope, { action: 'cancel', request_id: requestId }); };
      controller.signal.addEventListener('abort', abort, { once: true });
      try {
        const me = await fetchMe();
        if (!currentRequest() || controller.signal.aborted) throw Error('ui_scope_changed');
        scope = accountScope(me.id);
        const css = getComputedStyle(document.documentElement);
        const palette = Object.fromEntries([...css].filter(key => key.startsWith('--')).map(key => [key, css.getPropertyValue(key)]));
        const { widgetFont } = await import('./widget-shell-state'); palette['--font-ui'] = widgetFont();
        result = await window.electronAPI.inspectUi(scope, { ...payload, request_id: requestId, palette,
          dark: payload.dark ?? document.documentElement.dataset.theme === 'dark' });
        if (!currentRequest() || controller.signal.aborted) {
          if (result?.session_id) void window.electronAPI.inspectUi(scope, { action: 'close', session_id: result.session_id });
          throw Error('ui_scope_changed');
        }
      } finally { controller.signal.removeEventListener('abort', abort); }
    } else if(ipc_type==='widget_workspace'){
      if (!['docs', 'preview'].includes(payload?.action)) throw Error('widget_bad_command');
      const me = await fetchMe();
      if (ws !== requestSocket) throw Error('widget_scope_changed');
      const scope = accountScope(me.id);
      if (payload.action === 'docs') result = await window.electronAPI.localWidgets({ action: 'docs', scope });
      else {
        const preview = await window.electronAPI.localWidgets({ action: 'preview', scope, projectId: payload.id, diagnostics: true,
          checkTypes: payload.checkOnly === true && payload.screenshots === undefined });
        if (ws !== requestSocket) throw Error('widget_scope_changed');
        if (preview.error) return queueIpcResult({ type: 'ipc_result', request_id, data: preview }, currentRequest);
        let inspection: any;
        if (payload.screenshots !== undefined) {
          const { captureWidgetPreview } = await import('./widget-preview');
          const controller = new AbortController();
          widgetCaptureRequests.set(request_id, controller);
          inspection = await captureWidgetPreview({ scope, projectId: preview.profile.id }, payload.screenshots, payload.wait_ms,
            () => ws === requestSocket && requestSocket?.readyState === WebSocket.OPEN, controller.signal);
          if (inspection.version !== preview.version) throw Error('widget_draft_changed');
          const current = await window.electronAPI.localWidgets({ action: 'preview', scope, projectId: payload.id });
          if (current.version !== preview.version) throw Error('widget_draft_changed');
          if (ws !== requestSocket) throw Error('widget_scope_changed');
        }
        if (payload.screenshots !== undefined || payload.checkOnly === true) result = { status: 'valid', id: preview.profile.id, name: preview.profile.name };
        else {
          if (!wsCallbacks.onDesktopAction) throw Error('widget_desktop_not_ready');
          wsCallbacks.onDesktopAction({ action: 'suggest_widget', chat_id: msg.chat_id, value: { proposal_id: crypto.randomUUID(), projectId: preview.profile.id,
            name: preview.profile.name, version: preview.version, scope } });
          result = { status: 'proposed', id: preview.profile.id, name: preview.profile.name, message: 'Sent for user preview and explicit application. Files remain a draft.' };
        }
        if (inspection) Object.assign(result, { version: preview.version, captures: inspection.captures });
      }
    } else if (scopedAppearance) {
      const service = await import('./appearance-service');
      result = await service.executeAppearanceWorkspace(payload, wsCallbacks.onDesktopAction ? profile => {
        if (ws !== requestSocket || requestSocket?.readyState !== WebSocket.OPEN) throw new Error('appearance_scope_changed');
        wsCallbacks.onDesktopAction?.({ action: 'suggest_appearance', chat_id: msg.chat_id, value: { proposal_id: crypto.randomUUID(), profile, local_draft: profile.id } });
      } : undefined);
    } else if(ipc_type==='theme_tool'){
      result=await (window.electronAPI as any)?.customThemeTool(payload);
      if(ws!==requestSocket)throw Error('theme_tool_scope_changed');
    } else if(ipc_type==='mcp_control'){
      if(!window.electronAPI?.localMcpControl)throw new Error('mcp_desktop_upgrade_required');
      localMcpRequests.add(request_id);
      result=await window.electronAPI.localMcpControl({...payload,config_revision:payload.config_revision,scope:localMcpScope(),request_id});
      if(payload.action==='install'||payload.action==='update_settings'){
        await syncLocalMcp(requestSocket).catch(()=>{});
        if (currentRequest() && requestSocket === ws) wsCallbacks.onMcpSettingsUpdated?.();
      } else if(payload.action==='discover')void syncLocalMcp(requestSocket).catch(()=>{});
    } else if(ipc_type==='mcp_permission'){
      result=await window.electronAPI.localMcpManage({action:'configure',scope:localMcpScope(),id:payload.local_id,patch:{approval_policy:payload.approval_policy,expected_revision:payload.config_revision}});
      void syncLocalMcp(requestSocket).catch(()=>{});
    } else if (ipc_type === 'execute_commands') {
      if (commandRequests.has(request_id)) return;
      const outputId = payload.output_id;
      const stopOutput = outputId ? window.electronAPI?.onCommandOutput?.(value => {
        if (currentRequest()) acceptCommandOutput(value, outputId);
      }) : undefined;
      try {
        commandRequests.set(request_id, requestSocket);
        result = await window.electronAPI?.executeCommands(payload.commands, { background: payload.background === true, outputId, requestId: request_id });
      } finally {
        commandRequests.delete(request_id);
        stopOutput?.();
      }
    } else if (ipc_type === 'read_directory') {
      result = await (window as any).electronAPI?.readDirectory(payload.target_path);
    } else if (ipc_type === 'convert_video') {
      result = await (window as any).electronAPI?.convertVideo({ ...payload, request_id });
    } else if (ipc_type === 'get_file_info') {
      result = await (window as any).electronAPI?.getFileInfo(payload);
    } else if (ipc_type === 'list_monitors') {
      result = await (window as any).electronAPI?.listMonitors();
    } else if (ipc_type === 'capture_screen') {
      result = await (window as any).electronAPI?.captureScreen();
    } else if (ipc_type === 'capture_webcam') {
      result = await (window as any).electronAPI?.captureWebcam(payload);

    } else if (ipc_type === 'visual_click') {
      result = await (window as any).electronAPI?.visualClick(payload);
    } else if (ipc_type === 'read_file') {
      result = await window.electronAPI?.readFile(payload);
      if (scopedImageRead && result?.source) {
        const { prepareImageForInspection } = await import('./imageCompression');
        result = await prepareImageForInspection(result.source, payload.crop);
      }
    } else if (ipc_type === 'search_file_keywords') {
      result = await (window as any).electronAPI?.searchFileKeywords(payload);
    } else if (ipc_type === 'write_file') {
      result = await (window as any).electronAPI?.writeFile(payload);
    } else if (ipc_type === 'edit_file_lines') {
      result = await (window as any).electronAPI?.editFileLines(payload);
    } else if (ipc_type === 'grant_session_write_workspace') {
      result = await (window as any).electronAPI?.grantDetectedSessionWriteFolder(payload?.file_path);
    } else if (ipc_type === 'browser_control') {
      if (payload.agent) {
        const { controlAgentBrowser } = await import('./browser-placement');
        result = await controlAgentBrowser({ ...payload, request_id });
      } else {
        result = await (window as any).electronAPI?.browserControl({ ...payload, request_id });
      }
    } else if (ipc_type === 'web_search') {
      const searchWeb = (window as any).electronAPI?.searchWeb;
      if (typeof searchWeb !== 'function') throw new Error('desktop_search_unsupported');
      result = await searchWeb(payload);
    } else if (ipc_type === 'read_webpage') {
      const readWebPage = (window as any).electronAPI?.readWebPage;
      if (typeof readWebPage !== 'function') throw new Error('desktop_web_reader_unsupported');
      result = await readWebPage(payload);
    } else if (ipc_type === 'google_ai') {
      const googleAi = (window as any).electronAPI?.googleAi;
      if (typeof googleAi !== 'function') throw new Error('desktop_google_ai_unsupported');
      googleAiRequestChats.set(request_id, Number.isInteger(payload?.chat_id) ? Number(payload.chat_id) : undefined);
      result = await googleAi({ ...payload, request_id });
    } else {
      throw new Error(`unknown ipc_type: ${ipc_type}`);
    }

    queueIpcResult({ type: 'ipc_result', request_id, data: result }, currentRequest);
  } catch (err: any) {
    console.error('[ipc] renderer error', {
      requestId: request_id,
      ipcType: ipc_type,
      error: 'ipc_execution_failed',
      wsReadyState: ws?.readyState,
    });
    const ipcErrorMessage = err?.message || String(err);
    const mcpErrorCode = (ipc_type === 'mcp_control' || ipc_type === 'mcp_permission')
      ? /(?:^|Error: )(mcp_[a-z_]+)$/.exec(ipcErrorMessage)?.[1] : undefined;
    const voiceError = ipc_type === 'transcribe_voice'
      ? /(?:^|Error: )(voice_desktop_[a-z_]+)$/.exec(ipcErrorMessage)?.[1] || 'voice_desktop_unavailable' : undefined;
    queueIpcResult({ type: 'ipc_result', request_id, error: voiceError || mcpErrorCode || ipcErrorMessage }, currentRequest);
  } finally {
    stopProgress?.();
    googleAiRequestChats.delete(request_id);
    localMcpRequests.delete(request_id);
    widgetCaptureRequests.delete(request_id);
    if (incomingVoiceRequest && incomingVoiceRequests.get(request_id) === incomingVoiceRequest) incomingVoiceRequests.delete(request_id);
  }
}

// ---------- Telegram Link ----------

export type LinkGenerateResponse = {
  code: string;
  expires_in: number;
};

export type LinkStatusResponse = {
  linked: boolean;
  tg_id?: number;
  tg_username?: string;
  can_unlink?: boolean;
  pending_code?: string;
  expires_in?: number;
};

export async function generateLinkCodeApi(): Promise<LinkGenerateResponse> {
  return apiFetch('/api/v1/link/generate', { method: 'POST' });
}

export async function getLinkStatus(): Promise<LinkStatusResponse> {
  return apiFetch('/api/v1/link/status');
}

export type UnlinkDataOwner = 'desktop' | 'telegram';

export type TelegramUnlinkResponse = AuthResponse & {
  ok: true;
  split: {
    data_owner: UnlinkDataOwner;
    data_account_id: number;
    desktop_account_id: number;
    telegram_account_id: number;
    detached_account_id: number;
    telegram_id: number;
    telegram_username: string | null;
  };
};

export async function unlinkTelegram(dataOwner: UnlinkDataOwner): Promise<TelegramUnlinkResponse> {
  const res = await apiFetch<TelegramUnlinkResponse>('/api/v1/link/unlink', {
    method: 'POST',
    body: JSON.stringify({ data_owner: dataOwner }),
  });
  saveTokens(res);
  return res;
}

// ---------- Prompts ----------

export type PromptInfo = {
  id: number;
  name: string;
  description: string;
  is_default: number;
};

export type CustomPromptInfo = {
  id: number;
  name: string;
  description: string;
  content: string;
  image_url: string | null;
  character_card?: { first_message_present: boolean } | null;
};

export type {
  CharacterCardPreview,
  CharacterCardFile,
  PersonaImportEntry,
  PersonaImportPreview,
  SillyTavernChatFile,
  SillyTavernChatPreview,
  SillyTavernBackupPreview,
  SillyTavernBackupImportResult,
} from '../../main/settings-import-types';
import type {
  CharacterCardPreview,
  CharacterCardFile,
  PersonaImportPreview,
  SillyTavernChatFile,
  SillyTavernChatPreview,
  SillyTavernBackupPreview,
  SillyTavernBackupImportResult,
} from '../../main/settings-import-types';

export async function previewSillyTavernBackup(
  data: Blob,
): Promise<{ import_id: string; preview: SillyTavernBackupPreview }> {
  return apiFetch('/api/v1/data/import/sillytavern/backup/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: data,
  });
}

export type BackupImportProgress = {
  status: 'ready' | 'running' | 'complete' | 'failed' | 'cancelled';
  stage: string;
  done: number;
  total: number;
  result?: SillyTavernBackupImportResult;
  error?: string;
};
export async function cancelSillyTavernBackup(importId: string) {
  await apiFetch('/api/v1/data/import/sillytavern/backup/' + encodeURIComponent(importId), {
    method: 'DELETE',
  });
}
function backupImportDelay(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const cancel = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('settings_request_canceled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, 2000);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}
export async function importSillyTavernBackup(
  importId: string,
  onProgress?: (progress: BackupImportProgress) => void,
  signal?: AbortSignal,
): Promise<{ result: SillyTavernBackupImportResult }> {
  const url = '/api/v1/data/import/sillytavern/backup/' + encodeURIComponent(importId);
  let progress = (await apiFetch(url, { signal })) as BackupImportProgress;
  if (progress.status === 'ready')
    await apiFetch('/api/v1/data/import/sillytavern/backup', {
      method: 'POST',
      body: JSON.stringify({ import_id: importId }),
      signal,
    });
  let failures = 0;
  while (true) {
    signal?.throwIfAborted();
    try {
      progress = (await apiFetch(url, { signal })) as BackupImportProgress;
      failures = 0;
    } catch (error) {
      signal?.throwIfAborted();
      if (++failures >= 10) throw error;
      await backupImportDelay(signal);
      continue;
    }
    onProgress?.(progress);
    if (progress.status === 'complete' && progress.result) return { result: progress.result };
    if (progress.status === 'failed' || progress.status === 'cancelled')
      throw new Error(progress.error || 'sillytavern_backup_import_failed');
    await backupImportDelay(signal);
  }
}

export async function previewSillyTavernChats(files: SillyTavernChatFile[]): Promise<{ previews: SillyTavernChatPreview[] }> {
  return apiFetch('/api/v1/data/import/sillytavern/chats/preview', { method: 'POST', body: JSON.stringify({ files }) });
}

const pendingVariantActivations = new Map<string, Promise<unknown>>();
const variantActivationKey = (chatId: number) => `${API_BASE}:${chatId}`;

export async function activateMessageVariant(
  chatId: number,
  messageId: number,
  variantIndex: number,
): Promise<{ ok: boolean; message?: Message }> {
  const key = variantActivationKey(chatId);
  const request = apiFetch<{ ok: boolean; message?: Message }>(`/api/v1/chats/${chatId}/messages/${messageId}/variants/${variantIndex}/activate?return_message=0`, { method: 'POST' });
  pendingVariantActivations.set(key, request);
  try { return await request; }
  finally { if (pendingVariantActivations.get(key) === request) pendingVariantActivations.delete(key); }
}

export async function importSillyTavernChats(files: SillyTavernChatFile[]): Promise<{
  results: Array<{ file_name: string; chat_id: number; status: 'created' | 'existing'; message_count: number }>;
}> {
  return apiFetch('/api/v1/data/import/sillytavern/chats', { method: 'POST', body: JSON.stringify({ files }) });
}

export async function previewSillyTavernPersonas(file: CharacterCardFile): Promise<{ preview: PersonaImportPreview }> {
  return apiFetch('/api/v1/memory/personas/import/sillytavern/preview', { method: 'POST', body: JSON.stringify(file) });
}

export async function importSillyTavernPersonas(file: CharacterCardFile): Promise<{ created: number; updated: number; active_persona_id: number | null }> {
  return apiFetch('/api/v1/memory/personas/import/sillytavern', { method: 'POST', body: JSON.stringify(file) });
}

export async function setPersonaImage(personaId: number, image: { base64: string; mime_type: string }): Promise<{ ok: boolean; image_url: string }> {
  return apiFetch(`/api/v1/memory/personas/${personaId}/image`, { method: 'PUT', body: JSON.stringify(image) });
}

export async function deletePersonaImage(personaId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/memory/personas/${personaId}/image`, { method: 'DELETE' });
}

export async function previewCharacterCard(file: CharacterCardFile): Promise<{ preview: CharacterCardPreview }> {
  return apiFetch('/api/v1/prompts/import/character-card/preview', { method: 'POST', body: JSON.stringify(file) });
}

export async function importCharacterCard(file: CharacterCardFile): Promise<{ ok: boolean; prompt: CustomPromptInfo }> {
  return apiFetch('/api/v1/prompts/import/character-card', { method: 'POST', body: JSON.stringify(file) });
}

export async function startCharacterCardChat(promptId: number,options:Omit<CreateChatOptions,'promptId'>={}): Promise<{ chat_id: number; message_id: number | null; chat?: ChatInfo }> {
  return apiFetch(`/api/v1/prompts/${promptId}/start-chat`, { method: 'POST',body:JSON.stringify(chatCreationBody(options)) });
}

export type PromptsResponse = {
  prompts: PromptInfo[];
  custom_prompts: CustomPromptInfo[];
  selected_prompt_id: number | null;
  custom_prompt_content: string | null;
  /** Plan-derived max length (chars) of a custom prompt. */
  max_custom_prompt_length?: number;
};

export async function getPrompts(): Promise<PromptsResponse> {
  return apiFetch('/api/v1/prompts');
}

export async function selectPrompt(promptId: number): Promise<{ ok: boolean }> {
  return apiFetch('/api/v1/prompts/select', {
    method: 'POST',
    body: JSON.stringify({ prompt_id: promptId }),
  });
}

/** Create a new custom prompt. Auto-selects it server-side. */
export async function createCustomPrompt(data: {
  name: string;
  select?: boolean;
  description?: string;
  content: string;
}): Promise<{ ok: boolean; prompt_id: number }> {
  return apiFetch('/api/v1/prompts/custom', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Update an existing custom prompt (by selected_id, i.e. <= -1000). */
export async function updateCustomPromptById(
  selectedId: number,
  data: { name?: string; description?: string; content?: string }
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/prompts/custom/${selectedId}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Delete a custom prompt (by selected_id). */
export async function deleteCustomPrompt(selectedId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/prompts/custom/${selectedId}`, {
    method: 'DELETE',
  });
}

export async function setCustomPromptImage(
  selectedId: number,
  image: { base64: string; mime_type: string },
): Promise<{ ok: boolean; image_url: string }> {
  return apiFetch(`/api/v1/prompts/custom/${selectedId}/image`, {
    method: 'PUT',
    body: JSON.stringify(image),
  });
}

export async function deleteCustomPromptImage(selectedId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/prompts/custom/${selectedId}/image`, {
    method: 'DELETE',
  });
}

/** Legacy: update the single custom_prompt_content field. */
export async function updateCustomPrompt(content: string): Promise<{ ok: boolean }> {
  return apiFetch('/api/v1/prompts/custom', {
    method: 'PUT',
    body: JSON.stringify({ content }),
  });
}

/** AI-generate a prompt using the user's preferred model. */
export async function generatePrompt(data: {
  instruction: string;
  current_content?: string;
  detail?: 'minimal' | 'medium' | 'detailed' | 'none';
  preferred_model?: string;
}, signal?:AbortSignal, onProgress?: import('./utility-ai').GenerationOptions['onProgress']): Promise<{ generated_prompt: string }> {
  if (signal && onProgress) {
    const {generateUtility} = await import('./utility-ai');
    return generateUtility('/api/v1/prompts/generate', data, {signal,onProgress});
  }
  return apiFetch('/api/v1/prompts/generate', {
    method: 'POST',
    body: JSON.stringify(data),
    signal,
  });
}

// ---------- Notes ----------

export type NoteDto = {
  id: number;
  title: string;
  content: string;
  created_at: number;
  updated_at: number;
};

export async function listNotes(limit = 20, offset = 0, query = ''): Promise<{ notes: NoteDto[]; total: number }> {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  if (query.trim()) params.set('query', query.trim());
  return apiFetch(`/api/v1/notes?${params.toString()}`);
}

export async function getNoteById(noteId: number): Promise<{ note: NoteDto }> {
  return apiFetch(`/api/v1/notes/${noteId}`);
}

export async function createNote(title: string, content: string): Promise<{ note_id?: number; error?: string }> {
  return apiFetch('/api/v1/notes', {
    method: 'POST',
    body: JSON.stringify({ title, content }),
  });
}

export async function deleteNote(noteId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/notes/${noteId}`, { method: 'DELETE' });
}

// ---------- Tasks ----------

export type TaskType = 'message' | 'smart_home' | 'ai_instruction';
export type TaskStatus = 'pending' | 'done' | 'error';
export type TaskRecurrenceType = 'once' | 'daily' | 'weekly';
export type TaskTargetMode = 'chat' | 'new_chat';
export type TaskNotifyMode = 'always' | 'never' | 'on_error';

export type TaskDto = {
  id: number;
  execute_at: number;
  task_type: TaskType;
  payload: string;
  status: TaskStatus;
  recurrence_type: TaskRecurrenceType;
  recurrence_weekday: number | null;
  timezone_offset: number | null;
  notify_mode: TaskNotifyMode | null;
  target_mode: TaskTargetMode;
  target_chat_id: number | null;
  target_chat_title?: string | null;
  redirect_notify?: boolean;
  /** Tool whitelist for ai_instruction runs: null = all available tools,
   *  [] = run without tools. */
  allowed_tools?: string[] | null;
};

export async function listTasks(limit = 50, status: 'pending' | 'done' | 'error' | 'all' = 'pending', offset = 0): Promise<{ tasks: TaskDto[]; total?: number; has_more?: boolean; next_offset?: number | null }> {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  params.set('status', status);
  params.set('offset', String(offset));
  return apiFetch(`/api/v1/tasks?${params.toString()}`);
}

export type TaskOptions = {
  active_chat_id: number;
  chats: Array<{ id: number; title: string }>;
  tools: string[];
};

export type TaskUpdateInput = {
  execute_at?: number;
  payload?: string;
  recurrence_type?: TaskRecurrenceType;
  recurrence_weekday?: number | null;
  timezone_offset?: number | null;
  notify_mode?: TaskNotifyMode | null;
  target_mode?: TaskTargetMode;
  target_chat_id?: number | null;
  redirect_notify?: boolean;
  allowed_tools?: string[] | null;
};

export async function getTaskOptions(): Promise<TaskOptions> {
  return apiFetch('/api/v1/tasks/options?client=desktop');
}

export async function updateTask(taskId: number, input: TaskUpdateInput): Promise<{ ok: boolean; task: TaskDto }> {
  return apiFetch(`/api/v1/tasks/${taskId}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function deleteTask(taskId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/tasks/${taskId}`, { method: 'DELETE' });
}

/** POST /api/v1/tasks/:id/test — run without finishing the task. */
export type TaskTestResult = {
  ok: boolean;
  chatId: number | null;
  chatTitle: string | null;
  isNewChat: boolean;
  roomRedirect: boolean;
  resultText: string;
  delivered: boolean;
  error: string | null;
};

export async function testTask(taskId: number): Promise<TaskTestResult> {
  return apiFetch(`/api/v1/tasks/${taskId}/test`, { method: 'POST' });
}

// ---------- Newspapers ----------

export type NewspaperStyle = 'wizarding' | 'broadsheet' | 'deusEx' | 'massEffect';
export type NewspaperVolume = 'compact' | 'standard' | 'extended';
export type NewspaperWeatherMode = 'off' | 'today' | 'week' | 'auto';
export type NewspaperDeliveryFrequency = 'manual' | 'daily' | 'every_two_days' | 'weekly';
export type NewspaperIssueStatus = 'draft' | 'ready' | 'failed' | 'cancelled';
export type NewspaperRunStatus = 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
export type NewspaperAgentRunStatus = 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';

export type NewspaperSource = { title: string; url: string };
export type NewspaperNote = { id?: string; title?: string; text?: string; long_text?: string; url?: string; image_url?: string; sources?: NewspaperSource[] };
type NewspaperBlockBase = { id: string; title?: string };
export type NewspaperBlock =
  | (NewspaperBlockBase & { type: 'article'; role: 'hero' | 'feature' | 'standard'; title: string; text: string; long_text?: string; url?: string; image_url?: string; sources?: NewspaperSource[] })
  | (NewspaperBlockBase & { type: 'note'; text?: string; long_text?: string; url?: string; image_url?: string; sources?: NewspaperSource[] })
  | (NewspaperBlockBase & { type: 'notes_list'; items: NewspaperNote[] })
  | (NewspaperBlockBase & { type: 'weather'; location: string; condition: string; details?: string; periods: Array<{ label: string; temperature: number; condition?: string }> })
  | (NewspaperBlockBase & { type: 'image'; title: string; image_url?: string; caption?: string; prompt?: string });

// TODO: Add note variants only when templates have meaningfully different
// renderers for news, humor, recommendations, quotes, and other note kinds.

export type NewspaperIssueDocument = {
  version: 1;
  title: string;
  subtitle?: string;
  date: string;
  blocks: NewspaperBlock[];
};

export type NewspaperIssueSummary = {
  id: number;
  newspaper_id: number;
  issue_number: number;
  title: string;
  subtitle: string;
  status: NewspaperIssueStatus;
  blocks_count: number;
  published_at: number;
};

export type NewspaperIssue = NewspaperIssueSummary & { document: NewspaperIssueDocument };

export type Newspaper = {
  id: number;
  name: string;
  editorial_brief: string;
  interests: string;
  preferences: string;
  source_recommendations: string;
  issue_volume: NewspaperVolume;
  weather_mode: NewspaperWeatherMode;
  weather_location: string;
  delivery_frequency: NewspaperDeliveryFrequency;
  style: NewspaperStyle;
  enabled: boolean;
  issue_count: number;
  latest_issue: NewspaperIssueSummary | null;
  created_at: number;
  updated_at: number;
};

export type NewspaperAgentRun = {
  id: number;
  run_id: number;
  agent_type: string;
  task: string;
  status: NewspaperAgentRunStatus;
  tools_used: string[];
  result: unknown;
  trace: unknown;
  error: string;
  created_at: number;
  started_at: number;
  finished_at: number | null;
};

export type NewspaperRun = {
  id: number;
  newspaper_id: number;
  user_id: number;
  status: NewspaperRunStatus;
  phase: string;
  log_deferred?: boolean;
  draft: unknown;
  editor_trace: unknown;
  issue_id: number | null;
  error: string;
  agents: NewspaperAgentRun[];
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
};

export async function listNewspapers(): Promise<{ newspapers: Newspaper[] }> {
  return apiFetch('/api/v1/newspapers');
}

/** Reading-context payload for the newspaper reader's temporary chat. */
export type NewspaperChatContext = {
  issue_id: number;
  page: number;
  page_count: number;
  /** Stable renderer-side identity of the exact paginated page. */
  page_id?: string;
  /** Page view: ids of blocks visible on the current page. */
  block_ids?: string[];
  /** Visible notes_list item ids, keyed by the source block id. */
  block_item_ids?: Record<string, string[]>;
  /** Material view: the article/note (or notes_list item) the reader opened. */
  block_id?: string;
  block_kind?: string;
};

/** The reader's temp chat id — keeps its events out of the main chat UI. */
let newspaperChatId: number | null = null;

export const isNewspaperChat = (chatId: number | null | undefined): boolean =>
  Number.isFinite(Number(chatId)) && Number(chatId) === newspaperChatId;

/** Ensure (or reuse) the temporary newspaper chat; counts as TTL activity. */
export async function getNewspaperChat(): Promise<{ chat_id: number }> {
  const result = await apiFetch<{ chat_id: number }>('/api/v1/newspapers/chat', { method: 'POST' });
  if (Number.isFinite(Number(result?.chat_id))) newspaperChatId = Number(result.chat_id);
  return result;
}

/** Wipe the reader chat's history; the chat itself stays temporary. */
export async function clearNewspaperChat(): Promise<{ ok: boolean; chat_id: number }> {
  return apiFetch('/api/v1/newspapers/chat/messages', { method: 'DELETE' });
}

/** Move the reader chat into the normal chat list. Afterwards the reader's
 *  temp slot frees up: the next open starts a fresh temporary chat. */
export async function keepNewspaperChat(title: string): Promise<{ ok: boolean; chat_id: number }> {
  const result = await apiFetch<{ ok: boolean; chat_id: number }>('/api/v1/newspapers/chat/keep', {
    method: 'POST',
    body: JSON.stringify({ title }),
  });
  newspaperChatId = null;
  return result;
}

export async function updateNewspaper(newspaperId: number, input: Partial<Pick<Newspaper,
  | 'name'
  | 'editorial_brief'
  | 'interests'
  | 'preferences'
  | 'source_recommendations'
  | 'issue_volume'
  | 'weather_mode'
  | 'weather_location'
  | 'delivery_frequency'
  | 'style'
  | 'enabled'
>>): Promise<{ ok: boolean; newspaper: Newspaper }> {
  return apiFetch(`/api/v1/newspapers/${newspaperId}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export type NewspaperSettingsSuggestion = Pick<Newspaper,
  'interests' | 'preferences' | 'source_recommendations' | 'weather_location'
>;

export async function suggestNewspaperSettings(newspaperId: number): Promise<{ settings: NewspaperSettingsSuggestion }> {
  return apiFetch(`/api/v1/newspapers/${newspaperId}/suggest-settings`, { method: 'POST' });
}

export async function listNewspaperIssues(newspaperId: number, limit = 30): Promise<{ issues: NewspaperIssueSummary[] }> {
  return apiFetch(`/api/v1/newspapers/${newspaperId}/issues?limit=${limit}`);
}

export async function getNewspaperIssue(issueId: number): Promise<{ issue: NewspaperIssue }> {
  return apiFetch(`/api/v1/newspaper-issues/${issueId}`);
}

export async function listNewspaperRuns(newspaperId: number, limit = 10, summary = false): Promise<{ runs: NewspaperRun[] }> {
  return apiFetch(`/api/v1/newspapers/${newspaperId}/runs?limit=${limit}${summary ? '&summary=1' : ''}`);
}

export async function getNewspaperRun(runId: number): Promise<{ run: NewspaperRun }> {
  return apiFetch(`/api/v1/newspaper-runs/${runId}`);
}

export async function startNewspaperRun(newspaperId: number): Promise<{ run: NewspaperRun }> {
  return apiFetch(`/api/v1/newspapers/${newspaperId}/runs`, { method: 'POST' });
}

export async function cancelNewspaperRun(runId: number): Promise<{ ok: boolean; run: NewspaperRun }> {
  return apiFetch(`/api/v1/newspaper-runs/${runId}/cancel`, { method: 'POST' });
}

export async function cancelNewspaperAgentRun(runId: number, agentId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/newspaper-runs/${runId}/agents/${agentId}/cancel`, { method: 'POST' });
}

export async function createDemoNewspaperIssue(): Promise<{ issue: NewspaperIssue }> {
  return apiFetch('/api/v1/newspapers/demo', { method: 'POST' });
}

export async function deleteNewspaperIssue(issueId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/newspaper-issues/${issueId}`, { method: 'DELETE' });
}

// ---------- Map Pins ----------

export type MapPinDto = {
  id: number;
  lat: number;
  lng: number;
  label: string;
  created_at: number;
  updated_at: number;
};

export async function listMapPins(): Promise<{ pins: MapPinDto[] }> {
  return apiFetch('/api/v1/map-pins');
}

export async function createMapPin(lat: number, lng: number, label = ''): Promise<{ pin_id: number }> {
  return apiFetch('/api/v1/map-pins', {
    method: 'POST',
    body: JSON.stringify({ lat, lng, label }),
  });
}

export async function updateMapPin(pinId: number, updates: { lat?: number; lng?: number; label?: string }): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/map-pins/${pinId}`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
}

export async function deleteMapPin(pinId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/map-pins/${pinId}`, { method: 'DELETE' });
}

// ── Models ──

export type ModelCatalogEntry = {
  source?: 'pc' | 'server';
  id: string;
  name: string;
  description: string;
  reasoning_levels?: ReasoningLevel[] | null;
  supported_params?: string[];
  supports_vision?: boolean;
  is_free?: boolean;
  /** Admin-set display tier 1..3 (null = not set). */
  intel_tier?: 1 | 2 | 3 | null;
  /** Admin-set display tier 1..3 (null = not set). */
  price_tier?: 1 | 2 | 3 | null;
  /** Locally measured generation speed (EMA, tokens/sec; null = no stats yet). */
  avg_tokens_per_second?: number | null;
  /** Maximum total context accepted by the configured model/provider. */
  context_length?: number | null;
};

export type ChatModelPreferences = { model_id?: string | null; reasoning_level?: ReasoningLevel | null };
export type ModelPreferenceChange =
  | { chat_id: number; preferences: ChatModelPreferences }
  | { preferred_model: string | null }
  | { reasoning_level: ReasoningLevel | null };

export async function setChatModel(chatId: number, field: keyof ChatModelPreferences, value?: string | null): Promise<{ chat_id: number; preferences: ChatModelPreferences }> {
  return apiFetch(`/api/v1/chats/${chatId}/model`, {
    method: 'PUT',
    body: JSON.stringify({ field, value, inherit: value === undefined }),
  });
}

export async function getModels(includeLinked = false): Promise<{ models: ModelCatalogEntry[]; preferred_model: string | null; reasoning_level?: ReasoningLevel | null; chat_preferences?: Record<number, ChatModelPreferences>; model_selection_reset?: boolean; model_selection_reset_notice?: string | null; auto_reasoning_levels?: ReasoningLevel[]; auto_supports_vision?: { pro: boolean; lite: boolean } }> {
  const catalog = await apiFetch<Awaited<ReturnType<typeof getModels>>>('/api/v1/models');
  // Linked models currently serve conversation turns only.
  if (!includeLinked) {
    const linked = (id: string) => /^link_[a-f0-9]{40}$/.test(id);
    catalog.models = catalog.models.filter(model => !model.source || !linked(model.id));
    if (catalog.preferred_model && !catalog.models.some(m => m.id === catalog.preferred_model))
      catalog.preferred_model = null;
  }
  return catalog;
}

export async function setPreferredModel(modelId: string | null, request: JsonFetch = apiFetch): Promise<{ ok: boolean; preferred_model: string | null }> {
  return request('/api/v1/user/preferred-model', {
    method: 'PUT',
    body: JSON.stringify({ model_id: modelId }),
  });
}

export type SubagentCatalogEntry = { id: string; name: string; description: string; icon: string };
export async function getSubagentCatalog(language?: string): Promise<{ agents: SubagentCatalogEntry[] }> {
  return apiFetch(`/api/v1/subagents/catalog${language ? `?language=${encodeURIComponent(language)}` : ''}`);
}

export async function getSubagentModel(): Promise<{ subagent_model: string | null }> {
  return apiFetch('/api/v1/user/subagent-model');
}

export async function setSubagentModel(modelId: string | null): Promise<{ ok: boolean; subagent_model: string | null }> {
  return apiFetch('/api/v1/user/subagent-model', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model_id: modelId }),
  });
}

export type ReasoningLevel = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export async function getReasoningLevel(): Promise<{ reasoning_level: ReasoningLevel | null }> {
  return apiFetch('/api/v1/user/reasoning-level');
}

export async function setReasoningLevel(level: ReasoningLevel | null): Promise<{ ok: boolean; reasoning_level: ReasoningLevel | null }> {
  return apiFetch('/api/v1/user/reasoning-level', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reasoning_level: level }),
  });
}

export async function getSubagentReasoningLevel(): Promise<{ reasoning_level: ReasoningLevel | null }> {
  return apiFetch('/api/v1/user/subagent-reasoning-level');
}

export async function setSubagentReasoningLevel(level: ReasoningLevel | null): Promise<{ ok: boolean; reasoning_level: ReasoningLevel | null }> {
  return apiFetch('/api/v1/user/subagent-reasoning-level', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reasoning_level: level }),
  });
}

// ---------- Model settings (temperature, penalties, etc.) ----------

/**
 * Per-model generation settings.
 * Каждое поле опционально: null/undefined = использовать серверный дефолт.
 */
export type ModelSettings = {
  temperature?: number | null;
  top_p?: number | null;
  top_k?: number | null;
  frequency_penalty?: number | null;
  presence_penalty?: number | null;
  repetition_penalty?: number | null;
  max_tokens?: number | null;
};

/** Map: modelId → settings */
export type ModelSettingsMap = Record<string, ModelSettings>;

export async function getModelSettings(): Promise<{ model_settings: ModelSettingsMap }> {
  return apiFetch('/api/v1/user/model-settings');
}

export async function setModelSettings(modelId: string, settings: ModelSettings): Promise<{ ok: boolean; model_settings: ModelSettingsMap }> {
  return apiFetch('/api/v1/user/model-settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model_id: modelId, settings }),
  });
}

export async function deleteModelSettings(modelId: string): Promise<{ ok: boolean; model_settings: ModelSettingsMap }> {
  return apiFetch(`/api/v1/user/model-settings/${encodeURIComponent(modelId)}`, {
    method: 'DELETE',
  });
}

// ---------- Feature flags (tool restrictions) ----------

export type FeatureFlags = {
  disable_prompt_injection_protection?: boolean;
  disable_memory_write: boolean;
  disable_pc_control_lite: boolean;
  disable_pc_control_full: boolean;
  disable_pc_commands: boolean;
  disable_internet: boolean;
  disable_personal: boolean;
  disable_specialized_subagents: boolean;
  disable_adhoc_subagents: boolean;
  disable_avatar_control: boolean;
  hide_pixel_avatar?: boolean;
};

export async function getFeatureFlags(): Promise<{ flags: FeatureFlags }> {
  return apiFetch('/api/v1/user/feature-flags');
}

export type MemoryPreferences = {
  automatic_memory: boolean;
  result_limit: number | null;
  admin_result_limit: number;
  effective_result_limit: number;
};

export function getMemoryPreferences(): Promise<{ preferences: MemoryPreferences }> {
  return apiFetch('/api/v1/user/memory-preferences');
}
export function patchMemoryPreferences(patch: Partial<Pick<MemoryPreferences, 'automatic_memory' | 'result_limit'>>): Promise<{ preferences: MemoryPreferences }> {
  return apiFetch('/api/v1/user/memory-preferences', { method: 'PATCH', body: JSON.stringify(patch) });
}

export async function setFeatureFlags(flags: Partial<FeatureFlags>): Promise<{ ok: boolean; flags: FeatureFlags }> {
  return apiFetch('/api/v1/user/feature-flags', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ flags }),
  });
}

// ---------- UI settings ----------

export async function getUiSettings(scopeCurrent?: () => boolean): Promise<{ settings: UiSettings }> {
  return apiFetch('/api/v1/user/ui-settings', {}, scopeCurrent);
}

export async function setUiSettings(settings: Partial<UiSettings>, scopeCurrent?: () => boolean): Promise<{ ok: boolean; settings: UiSettings }> {
  return apiFetch('/api/v1/user/ui-settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings }),
  }, scopeCurrent);
}

// ---------- Interface language ----------

export async function getUserLanguage(): Promise<{ language: string | null }> {
  return apiFetch('/api/v1/user/language');
}

export async function setUserLanguage(language: string): Promise<{ ok: boolean; language: string }> {
  return apiFetch('/api/v1/user/language', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language }),
  });
}

export async function setUserName(name: string): Promise<{ ok: boolean; name: string }> {
  return apiFetch('/api/v1/user/name', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}
export function changeAccountPassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean }> {
  return apiFetch('/api/v1/user/password', { method: 'PUT', body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) });
}
export function changeAccountLogin(currentPassword: string, newLogin: string): Promise<{ ok: boolean; login: string }> {
  return apiFetch('/api/v1/user/login', { method: 'PUT', body: JSON.stringify({ password: currentPassword, new_login: newLogin.trim() }) });
}

export async function setUserTimezone(timezoneOffset: number): Promise<{
  ok: boolean;
  timezone_offset: number;
  timezone_confirmed: boolean;
}> {
  return apiFetch('/api/v1/user/timezone', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ timezone_offset: timezoneOffset }),
  });
}

// ---------- Context Token Limit ----------

export type ContextTokenLimit = {
  max_context_tokens: number;
  max_context_tokens_limit: number;
};

export async function getContextTokenLimit(): Promise<ContextTokenLimit> {
  return apiFetch('/api/v1/user/context-tokens-limit');
}

export async function setContextTokenLimit(maxContextTokens: number): Promise<ContextTokenLimit> {
  return apiFetch('/api/v1/user/context-tokens-limit', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ max_context_tokens: maxContextTokens }),
  });
}

// ---------- Attachment Token Limit ----------

export type AttachmentTokenLimit = {
  attachment_max_tokens: number;
  attachment_max_tokens_limit: number;
  max_context_tokens: number;
};

export async function getAttachmentTokenLimit(): Promise<AttachmentTokenLimit> {
  return apiFetch('/api/v1/user/attachment-tokens-limit');
}

export async function setAttachmentTokenLimit(attachmentMaxTokens: number): Promise<AttachmentTokenLimit> {
  return apiFetch('/api/v1/user/attachment-tokens-limit', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ attachment_max_tokens: attachmentMaxTokens }),
  });
}

// ---------- Weekly Quota / Budget ----------

export type QuotaEntry = { used: number; limit: number };

export type QuotaPeriodInfo = {
  /** Unix seconds. */
  period: { starts_at: number; ends_at: number };
  web_search: QuotaEntry;
  web_reader: QuotaEntry;
  image_gen: QuotaEntry;
};

export type QuotaInfo = {
  billing_mode: 'tokens' | 'budget';
  percent: number;
  tokens: { used: number; quota: number };
  cost: { used: number; quota: number };
  resets_at: number | null;
  /**
   * Monthly limits (search / page reads / image generations) from the current
   * quota period — the single source of truth. Null when the backend has no
   * active period for the account.
   */
  quota?: QuotaPeriodInfo | null;
};

export async function fetchQuota(signal?: AbortSignal): Promise<QuotaInfo> {
  return apiFetch('/api/v1/account/quota', { signal });
}

// ---------- Chat Attachments (Documents) ----------

export type ChatAttachmentItem = {
  message_id: number;
  name: string;
  size_bytes: number;
  mime_type: string;
  url: string;
  filename: string;
  created_at: number;
};

export async function getChatAttachments(chatId: number): Promise<{ attachments: ChatAttachmentItem[] }> {
  return apiFetch(`/api/v1/chats/${chatId}/attachments`);
}

export async function deleteAttachment(chatId: number, messageId: number, filename: string): Promise<{ ok: boolean; token_count?: number }> {
  return apiFetch(`/api/v1/chats/${chatId}/messages/${messageId}/attachments/${encodeURIComponent(filename)}`, {
    method: 'DELETE',
  });
}

// ---------- Standalone JSON Document Extractor ----------

export type ExtractionJobStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
export type ExtractionItemStatus = 'incomplete' | 'review' | 'confirmed';

export type ExtractionJobSummary = {
  id: number;
  file_id: number;
  instruction: string;
  example: Record<string, unknown>;
  start_page: number;
  end_page: number;
  overlap_pages: boolean;
  auto_confirm: boolean;
  status: ExtractionJobStatus;
  current_page: number;
  processed_batches: number;
  total_batches: number;
  error: string | null;
  created_at: number;
  updated_at: number;
};

export type ExtractionItem = {
  id: number;
  job_id: number;
  data: Record<string, unknown>;
  status: ExtractionItemStatus;
  identity_key: string | null;
  source_pages: number[];
  created_at: number;
  updated_at: number;
};

export type ExtractionJob = ExtractionJobSummary & { items: ExtractionItem[] };

export type ExtractionFile = {
  id: number;
  name: string;
  mime_type: string;
  size_bytes: number;
  char_count: number;
  approximate_tokens: number;
  page_count: number;
  created_at: number;
  updated_at: number;
  latest_job: ExtractionJobSummary | null;
};

export async function listExtractionFiles(): Promise<{ files: ExtractionFile[] }> {
  return apiFetch('/api/v1/document-extractor/files');
}

export async function uploadExtractionFile(file: File): Promise<{ file: ExtractionFile }> {
  const dataBase64 = await trackDesktopOperation(new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('file_read_failed'));
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.readAsDataURL(file);
  }));
  return apiFetch('/api/v1/document-extractor/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: file.name, mime_type: file.type, data_base64: dataBase64 }),
  });
}

export async function renameExtractionFile(fileId: number, name: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/document-extractor/files/${fileId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export async function deleteExtractionFile(fileId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/document-extractor/files/${fileId}`, { method: 'DELETE' });
}

export async function listExtractionJobs(fileId: number): Promise<{ jobs: ExtractionJobSummary[] }> {
  return apiFetch(`/api/v1/document-extractor/files/${fileId}/jobs`);
}

export async function createExtractionJob(input: {
  file_id: number;
  instruction: string;
  example: Record<string, unknown>;
  start_page: number;
  end_page: number;
  overlap_pages: boolean;
  auto_confirm: boolean;
}): Promise<{ job: ExtractionJob }> {
  return apiFetch('/api/v1/document-extractor/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export async function getExtractionJob(jobId: number): Promise<{ job: ExtractionJob }> {
  return apiFetch(`/api/v1/document-extractor/jobs/${jobId}`);
}

export async function cancelExtractionJob(jobId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/document-extractor/jobs/${jobId}/cancel`, { method: 'POST' });
}

export async function updateExtractionItem(
  jobId: number,
  itemId: number,
  input: { data?: Record<string, unknown>; status?: 'review' | 'confirmed' },
): Promise<{ item: ExtractionItem }> {
  return apiFetch(`/api/v1/document-extractor/jobs/${jobId}/items/${itemId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export async function confirmExtractionItems(jobId: number, itemIds?: number[]): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/document-extractor/jobs/${jobId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(itemIds ? { item_ids: itemIds } : {}),
  });
}

export async function deleteExtractionItem(jobId: number, itemId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/document-extractor/jobs/${jobId}/items/${itemId}`, {
    method: 'DELETE',
  });
}

export async function deleteMessageImage(messageId: number, imageUrl: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v1/messages/${messageId}/images?url=${encodeURIComponent(imageUrl)}`, {
    method: 'DELETE',
  });
}

// ---------- TTS ----------

export type RemoteTtsVoice = {
  id: string;
  name: string;
  description?: string;
  language?: string;
  gender?: string;
  tagline?: string;
  country?: string;
  accents?: Array<{ accent: string; locale: string; is_native: boolean }>;
};

export type RemoteTtsProvider = {
  id: string;
  name: string;
  voices: RemoteTtsVoice[];
  streamedAudio?: boolean;
};

export async function fetchTtsProviders(scopeCurrent?: () => boolean): Promise<{ providers: RemoteTtsProvider[] }> {
  return apiFetch('/api/v1/tts/providers', {}, scopeCurrent);
}

export type TranscriptionStatus = {
  enabled: boolean;
  available: boolean;
  provider: 'openrouter' | 'custom';
  model: string;
  checkedAt: number;
  error: string | null;
};

export async function fetchTranscriptionStatus(): Promise<TranscriptionStatus> {
  return apiFetch('/api/v1/transcription/status');
}

export async function transcribeAudioOnServer(audioBase64: string, language: string, signal?: AbortSignal, scope?: () => boolean): Promise<{ text: string }> {
  return apiFetch('/api/v1/transcription', {
    method: 'POST',
    signal,
    body: JSON.stringify({ audio_base64: audioBase64, language }),
  }, scope);
}

export async function fetchTtsVoicePreview(
  voiceId: string,
  language: string = 'ru',
  text?: string,
): Promise<{ audio_url: string }> {
  const params = new URLSearchParams({ voice_id: voiceId, language });
  if (text) params.set('text', text);
  return apiFetch(`/api/v1/tts/preview?${params.toString()}`);
}

export interface ServerTtsStreamRequest {
  speech_text?: string;
  parallel_phrases?: boolean;
  provider: string;
  voice_id: string;
  language: string;
  text: string;
  message_id?: number;
  message_content?: string;
  regenerate?: boolean;
  live_id?: string;
  part?: number;
  recover_phrase?: boolean;
}

let activeTtsStreams = 0;
export async function* streamServerTts(request: ServerTtsStreamRequest, scopeCurrent?: () => boolean,
  options?: { onOpen?: () => void; signal?: AbortSignal }): AsyncGenerator<
  { bytes: Uint8Array; sampleRate: number }, MessageAudio | undefined
> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  activeTtsStreams++;
  try {
    const response = await apiFetchResponse('/api/v1/tts/stream', {
      method: 'POST',
      body: JSON.stringify(request),
      signal: options?.signal,
    }, scopeCurrent);
    if (!response.body) throw new Error('tts_stream_missing_body');
    options?.onOpen?.();
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      if (done && pending) pending += '\n';
      let newline = pending.indexOf('\n');
      while (newline !== -1) {
        const line = pending.slice(0, newline).trim();
        pending = pending.slice(newline + 1);
        newline = pending.indexOf('\n');
        if (!line) continue;
        const frame = JSON.parse(line);
        if (frame.type === 'error') throw new Error(frame.error || 'tts_stream_error');
        if (frame.type === 'done') return frame.audio;
        if (frame.type !== 'audio' || typeof frame.data !== 'string' || !Number.isInteger(frame.sample_rate)
            || frame.sample_rate < 8_000 || frame.sample_rate > 96_000) throw new Error('tts_stream_invalid_frame');
        const bytes = Uint8Array.from(atob(frame.data), char => char.charCodeAt(0));
        if (bytes.length === 0 || bytes.length % 2 !== 0) throw new Error('tts_stream_invalid_audio');
        yield { bytes, sampleRate: frame.sample_rate };
      }
      if (pending.length > 2_000_000) throw new Error('tts_stream_invalid_frame');
      if (done) throw new Error('tts_stream_incomplete');
    }
  } finally {
    activeTtsStreams--;
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
}

export async function finishServerTtsStream(liveId: string, messageId: number, text: string, parts: number[],
  messageContent?: string, scopeCurrent?: () => boolean): Promise<MessageAudio> {
  const { audio } = await apiFetch<{ audio: MessageAudio }>('/api/v1/tts/stream/finish', {
    method: 'POST',
    body: JSON.stringify({ live_id: liveId, message_id: messageId, text, parts, message_content: messageContent }),
  }, scopeCurrent);
  return audio;
}

/**
 * Download audio file from server as ArrayBuffer.
 * Uses ?token= query param for auth (same pattern as images).
 */
export async function fetchAudioBuffer(audioUrl: string): Promise<ArrayBuffer> {
  const tokens = loadTokens();
  const token = tokens?.access_token || '';
  const separator = audioUrl.includes('?') ? '&' : '?';
  const res = await fetch(`${API_BASE}${audioUrl}${separator}token=${encodeURIComponent(token)}`);
  if (!res.ok) throw new Error(`Audio fetch failed: ${res.status}`);
  return res.arrayBuffer();
}

// ---------- Mail accounts ----------

export type MailProvider = 'google' | 'yandex' | 'custom';

export type MailAccountDto = {
  id: number;
  provider: MailProvider;
  label: string | null;
  email: string;
  login: string;
  imap_host: string;
  imap_port: number;
  imap_secure: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  is_active: boolean;
};

export type MailAccountsResponse = {
  accounts: MailAccountDto[];
  active_account_id: number | null;
};

export type MailAccountSetup = {
  provider: MailProvider;
  label?: string;
  email: string;
  app_password: string;
  login?: string;
  imap_host?: string;
  imap_port?: number;
  imap_secure?: boolean;
  smtp_host?: string;
  smtp_port?: number;
  smtp_secure?: boolean;
};

export async function getMailAccounts(): Promise<MailAccountsResponse> {
  return apiFetch('/api/v1/mail/accounts');
}

export async function setupMailAccount(input: MailAccountSetup): Promise<MailAccountsResponse> {
  return apiFetch('/api/v1/mail/accounts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function activateMailAccount(accountId: number): Promise<MailAccountsResponse> {
  return apiFetch(`/api/v1/mail/accounts/${accountId}/activate`, { method: 'POST' });
}

export async function deleteMailAccount(accountId: number): Promise<MailAccountsResponse> {
  return apiFetch(`/api/v1/mail/accounts/${accountId}`, { method: 'DELETE' });
}

// ---------- Smart Home ----------

export type SmartDeviceDto = {
  id: string;
  name: string;
  room_name: string | null;
  provider: string;
  is_group: boolean;
  type: string | null;
  capabilities: string[];
};

export type SmartHomeSettingsDto = {
  provider: string;
  has_token: boolean;
  synced_at: number | null;
};

export async function getSmartHomeSettings(): Promise<{ settings: SmartHomeSettingsDto[] }> {
  return apiFetch('/api/v1/smart-home/settings');
}

export async function getSmartHomeDevices(): Promise<{ devices: SmartDeviceDto[] }> {
  return apiFetch('/api/v1/smart-home/devices');
}

// ── Yandex ──
export async function setSmartHomeToken(token: string): Promise<{ ok: boolean }> {
  return apiFetch('/api/v1/smart-home/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

export async function deleteSmartHomeToken(): Promise<{ ok: boolean }> {
  return apiFetch('/api/v1/smart-home/token', { method: 'DELETE' });
}

// ── Zigbee (MQTT) ──
export async function setZigbeeBroker(brokerUrl: string): Promise<{ ok: boolean }> {
  return apiFetch('/api/v1/smart-home/zigbee/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ broker_url: brokerUrl }),
  });
}

export async function deleteZigbeeBroker(): Promise<{ ok: boolean }> {
  return apiFetch('/api/v1/smart-home/zigbee/token', { method: 'DELETE' });
}

// ── Sync (provider-aware) ──
export async function syncSmartHomeDevices(provider: string = 'yandex'): Promise<{ synced: number }> {
  return apiFetch('/api/v1/smart-home/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider }),
  });
}
