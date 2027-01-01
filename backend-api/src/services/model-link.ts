import { randomBytes, randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { sendToDesktop, WS_HEARTBEAT_GRACE_MS, WS_HEARTBEAT_INTERVAL_MS } from '../ws-clients.js';

export const decisionId = 'service:decision';
type Catalog = { decision?: string; instance: string; account: number; models: any[] };
const levels = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'auto']);
const stringList = (items: unknown) => Array.isArray(items) && items.every(item => typeof item === 'string');

// Only public display fields cross into the chat catalog. Discard a malformed
// snapshot as a unit so old choices cannot survive a failed permission update.
function readCatalog(value: any): Catalog | undefined {
  if (!value || typeof value.instance !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value.instance)
    || !Number.isSafeInteger(value.account) || value.account < 1 || !Array.isArray(value.models)) return;
  const models = [];
  const ids = new Set<string>();
  for (const entry of value.models) {
    if (!entry || typeof entry !== 'object') return;
    const { id, name, description, reasoning_levels, supported_params, supports_vision, supports_tools,
      is_free, intel_tier, price_tier, avg_tokens_per_second, context_length, max_output_tokens } = entry;
    if (typeof id !== 'string' || !id.trim() || ids.has(id) || typeof name !== 'string' || !name.trim()
      || typeof description !== 'string' || !stringList(supported_params)
      || (reasoning_levels != null && (!stringList(reasoning_levels) || !reasoning_levels.every(level => levels.has(level))))
      || ![supports_vision, supports_tools, is_free].every(flag => typeof flag === 'boolean')
      || [intel_tier, price_tier].some(tier => tier != null && ![1, 2, 3].includes(tier))
      || (avg_tokens_per_second != null && (!Number.isFinite(avg_tokens_per_second) || avg_tokens_per_second < 0))
      || [context_length, max_output_tokens].some(n => n != null && (!Number.isSafeInteger(n) || n < 1))) return;
    ids.add(id);
    models.push({ id, name, description, reasoning_levels, supported_params, supports_vision, supports_tools,
      is_free, intel_tier, price_tier, avg_tokens_per_second, context_length, max_output_tokens });
  }
  const decision = value.decision;
  if (decision != null && (typeof decision !== 'string' || !decision.trim() || decision.length > 200)) return;
  return { instance: value.instance, account: value.account, models, ...(decision && { decision }) };
}
type Emit = (data: any) => void;
type Executor = {
  decision?(userId: number): string | undefined;
  catalog(userId: number): any[];
  run(userId: number, id: string, request: any, signal: AbortSignal, emit: Emit): Promise<any>;
};
let executor: Executor;
export function registerModelExecutor(value: Executor) { executor = value; }

const links = new Map<number, ModelLink>();
export function linkedCatalog(userId: number): Catalog | undefined {
  return links.get(userId)?.remote;
}
export function refreshLinkedCatalog() {
  for (const link of links.values()) link.publish();
}

const cancelled = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
const allowedErrors = new Set(['model_link_unavailable', 'quota_exceeded', 'context_length_exceeded', 'model_access_denied']);
function publicError(error: any) {
  const code = error?.code ?? error?.message;
  return allowedErrors.has(code) ? code : 'model_link_failed';
}

type Pending = { emit: Emit; finish: (error?: Error, value?: any) => void };

// Each socket carries both directions, independently of the current UI session.
// A request belongs to exactly one socket. Never replay a possibly billed call.
class ModelLink {
  remote?: Catalog;
  private running = new Map<string, AbortController>();
  private pending = new Map<string, Pending>();
  private lastPong = Date.now();
  private timer: NodeJS.Timeout;
  constructor(readonly socket: WebSocket, readonly userId: number, readonly instance: string,
    private share: boolean, private valid: () => boolean) {
    links.get(userId)?.stop(4002);
    links.set(userId, this);
    socket.on('message', raw => {
      if (links.get(userId) !== this || socket.readyState !== WebSocket.OPEN) return;
      try { this.receive(JSON.parse(raw.toString())); }
      catch { this.stop(1008); }
    });
    socket.on('close', () => this.stop());
    socket.on('error', () => this.stop());
    socket.on('pong', () => { this.lastPong = Date.now(); });
    this.timer = setInterval(() => {
      if (!valid()) return this.stop(4001);
      if (Date.now() - this.lastPong > WS_HEARTBEAT_GRACE_MS) return this.stop();
      if (socket.readyState === WebSocket.OPEN) socket.ping();
    }, WS_HEARTBEAT_INTERVAL_MS).unref();
    this.publish();
  }

  stop(code?: number) {
    if (links.get(this.userId) !== this) return;
    links.delete(this.userId);
    clearInterval(this.timer);
    for (const ac of this.running.values()) ac.abort();
    for (const item of this.pending.values()) item.finish(new Error('model_link_disconnected'));
    if (code) this.socket.close(code); else this.socket.terminate();
    if (this.remote) sendToDesktop(this.userId, { type: 'model_catalog_updated' });
  }

  private send(frame: object) {
    if (links.get(this.userId) !== this || this.socket.readyState !== WebSocket.OPEN) return false;
    try {
      if (this.socket.bufferedAmount > 16 * 1024 * 1024) throw Error();
      this.socket.send(JSON.stringify(frame), (err: Error) => { if (err) this.stop(); });
      return true;
    } catch { this.stop(); return false; }
  }

  publish(share = this.share) {
    if (!share) for (const ac of this.running.values()) ac.abort();
    this.share = share;
    const value = share ? readCatalog({ instance: this.instance, account: this.userId, decision: executor.decision?.(this.userId), models: executor.catalog(this.userId) }) ?? null : null;
    this.send({ type: 'catalog', value });
  }

  private receive(msg: any) {
    if (msg.type === 'catalog') {
      this.remote = readCatalog(msg.value);
      sendToDesktop(this.userId, { type: 'model_catalog_updated' });
      return;
    }
    const key = msg.key;
    if (typeof key !== 'string' || key.length > 64) throw Error();
    if (msg.type === 'run') {
      if (!this.valid()) return this.stop(4001);
      if (this.running.has(key)) throw Error();
      if (!this.share || msg.instance !== this.instance || msg.account !== this.userId ||
        !(msg.id === decisionId ? executor.decision?.(this.userId) : executor.catalog(this.userId).some(model => model.id === msg.id))) {
        this.send({ type: 'error', key, code: 'model_link_unavailable' });
        return;
      }
      void this.run(key, msg.id, msg.request);
    } else if (msg.type === 'cancel') {
      this.running.get(key)?.abort();
    } else {
      const item = this.pending.get(key);
      if (!item) return;
      if (msg.type === 'event') item.emit(msg.data);
      else if (msg.type === 'done') item.finish(undefined, msg.data);
      else if (msg.type === 'error') item.finish(msg.code === 'AbortError' ? cancelled() : new Error(publicError(msg)));
    }
  }

  private async run(key: string, id: string, request: any) {
    const ac = new AbortController();
    this.running.set(key, ac);
    try {
      const data = await executor.run(this.userId, id, request, ac.signal, event => {
        if (!ac.signal.aborted) this.send({ type: 'event', key, data: event });
      });
      if (ac.signal.aborted) throw cancelled();
      this.send({ type: 'done', key, data });
    } catch (error: any) {
      this.send({ type: 'error', key, code: error?.name === 'AbortError' ? 'AbortError' : publicError(error) });
    } finally { this.running.delete(key); }
  }

  async call(instance: string, account: number, id: string, request: any, signal: AbortSignal | undefined, emit: Emit) {
    if (signal?.aborted) throw cancelled();
    if (!this.valid() || this.socket.readyState !== WebSocket.OPEN || this.remote?.instance !== instance || this.remote.account !== account ||
      !(id === decisionId ? this.remote.decision : this.remote.models.some(m => m.id === id))) throw Error('model_link_unavailable');
    const key = randomUUID();
    return new Promise<any>((resolve, reject) => {
      const abort = () => {
        finish(cancelled());
        this.send({ type: 'cancel', key });
      };
      const finish = (error?: Error, value?: any) => {
        signal?.removeEventListener('abort', abort);
        this.pending.delete(key);
        if (error) reject(error); else resolve(value);
      };
      this.pending.set(key, { emit, finish });
      signal?.addEventListener('abort', abort, { once: true });
      if (!this.send({ type: 'run', key, instance, account, id, request: { ...request, origin: this.instance } })) finish(new Error('model_link_unavailable'));
    });
  }
}

export async function callLinked(userId: number, instance: string, account: number, id: string,
  request: any, signal: AbortSignal | undefined, emit: Emit): Promise<any> {
  const link = links.get(userId);
  if (!link) throw Error('model_link_unavailable');
  return link.call(instance, account, id, request, signal, emit);
}

// A ticket only authorizes this channel. It expires if never used or if the PC
// fails to reconnect within the heartbeat grace period. No secret in URLs.
type Ticket = { userId: number; valid: () => boolean; expiry?: NodeJS.Timeout };
const tickets = new Map<string, Ticket>();
function expire(token: string, ticket: Ticket) {
  ticket.expiry = setTimeout(() => tickets.delete(token), WS_HEARTBEAT_GRACE_MS).unref();
}
export function issueModelTicket(userId: number, valid: () => boolean) {
  const token = randomBytes(32).toString('base64url');
  const ticket = { userId, valid };
  tickets.set(token, ticket);
  expire(token, ticket);
  return token;
}

export function acceptModelSocket(socket: WebSocket, token: string, instance: string) {
  const ticket = tickets.get(token);
  if (!ticket || !ticket.valid()) return socket.close(4001);
  clearTimeout(ticket.expiry);
  for (const [other, entry] of tickets) {
    if (entry.userId === ticket.userId && other !== token) {
      clearTimeout(entry.expiry);
      tickets.delete(other);
    }
  }
  new ModelLink(socket, ticket.userId, instance, true, ticket.valid);
  socket.on('close', code => {
    if (code === 4002 || code === 4001 || code === 1000) tickets.delete(token);
    else if (tickets.has(token)) expire(token, ticket);
  });
}

type Target = { type: 'model-link'; url: string | null; token?: string; share?: boolean };
type Destination = { url: string; token: string; share: boolean; socket?: WebSocket };
let destination: Destination | undefined;

export function configureModelLink(message: Target, owner: number, instance: string) {
  const { url, token } = message;
  if (url && (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token))) return;
  const share = message.share === true;
  if (destination && url === destination.url && token === destination.token) {
    if (destination.share !== share) {
      destination.share = share;
      const link = links.get(owner);
      if (link && link.socket === destination.socket) link.publish(share);
    }
    return;
  }
  const old = destination;
  destination = undefined;
  const active = links.get(owner);
  if (active && active.socket === old?.socket) active.stop(1000);
  else old?.socket?.terminate();
  if (!url || !token) return;
  let endpoint: URL;
  try { endpoint = new URL(url); } catch { return; }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return;
  if (endpoint.protocol === 'https:') endpoint.protocol = 'wss:';
  else if (endpoint.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)) endpoint.protocol = 'ws:';
  else return;
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/ws';
  endpoint.searchParams.set('model_link', '1');
  const target: Destination = destination = { url, token, share };
  const connect = () => {
    if (destination !== target) return;
    const socket = target.socket = new WebSocket(endpoint, {
      headers: { Authorization: 'Bearer ' + token }, handshakeTimeout: 15_000,
    });
    socket.on('error', () => socket.terminate());
    socket.once('open', () => {
      if (destination !== target) return socket.close(1000);
      new ModelLink(socket, owner, instance, target.share, () => destination === target);
    });
    socket.once('close', code => {
      if (destination !== target) return;
      if (code === 4001 || code === 4002) {
        destination = undefined;
        if (code === 4001 && process.connected) process.send?.({ type: 'model-link-expired', token });
      } else setTimeout(connect, 3000).unref();
    });
  };
  connect();
}
