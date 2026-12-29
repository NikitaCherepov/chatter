import { useEffect, useRef } from 'react';

type Kind = 'widget' | 'theme' | 'shell';
export type ChannelSource = { peer: string; kind: Kind; widget?: { projectId: string; instanceId: string; name: string } };
export type ChannelSpec = { description?: string; parameters?: { type: 'object'; properties: Record<string, unknown>; required?: string[] } };
export type ChannelInfo = ChannelSource & { name: string; events: (ChannelSpec & { name: string })[] };
type Handlers = Record<string, (payload: any, source: ChannelSource & { signal: AbortSignal }) => unknown>;
type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

const handlers = new Map<string, () => Handlers>();
const pending = new Map<string, Pending>();
const leases = new Map<string, AbortController>();
const running = new Map<string, AbortController>();
// A shared endpoint may lose one recipient while other calls stay live.
const disconnects = new WeakMap<AbortSignal, () => void>();
export function disconnectCall(signal: AbortSignal) { disconnects.get(signal)?.(); }
let connected = false;
function bridge() {
  const api = (window as any).chatter;
  if (!api?.sendChannel) return;
  if (!connected) {
    connected = true;
    api.listenChannel(async (msg: any) => {
      const { id, type } = msg;
      if (type === 'released') {
        const lease = leases.get(id);
        leases.delete(id);
        lease?.abort();
      } else if (type === 'reply') {
        const job = pending.get(id);
        if (!job) return;
        pending.delete(id);
        clearTimeout(job.timer);
        if (msg.error) job.reject(Error(msg.error));
        else job.resolve(msg.result);
      } else if (type === 'cancel') {
        running.get(id)?.abort();
        running.delete(id);
      } else if (type === 'event') {
        const control = new AbortController();
        running.set(id, control);
        let held = false;
        const clear = () => {
          disconnects.delete(control.signal);
          running.delete(id);
        };
        control.signal.addEventListener('abort', clear, { once: true });
        disconnects.set(control.signal, () => {
          if (control.signal.aborted) return;
          control.abort();
          api.sendChannel({ type: 'result', id, cancelled: true });
        });
        try {
          const actions = handlers.get(msg.key)?.();
          if (!actions || !Object.prototype.hasOwnProperty.call(actions, msg.event)) throw Error('channel_unavailable');
          const result = await actions[msg.event](msg.payload, { ...msg.source, signal: control.signal });
          if (!control.signal.aborted) {
            api.sendChannel({ type: 'result', id, result: result ?? null });
            held = msg.hold && result === true;
          }
        } catch {
          if (!control.signal.aborted) api.sendChannel({ type: 'result', id, error: true });
        } finally {
          if (!held) clear();
        }
      }
    });
  }
  return api;
}

function request<T>(message: object, lease?: AbortController, id = crypto.randomUUID()): Promise<T> {
  return new Promise((resolve, reject) => {
    const api = bridge();
    if (!api) return reject(Error('channel_unavailable'));
    if (pending.size >= 16) return reject(Error('channel_busy'));
    if (lease) {
      leases.set(id, lease);
      lease.signal.addEventListener('abort', () => {
        if (leases.delete(id)) api.sendChannel({ type: 'release', id });
      }, { once: true });
    }
    const timer = setTimeout(() => { pending.delete(id); reject(Error('channel_timeout')); }, 5500);
    pending.set(id, { resolve, reject, timer });
    try { api.sendChannel({ ...message, id }); }
    catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
  });
}

/** @internal Retain the receiver's abort signal until release, expiry or disconnect. */
export async function holdInteraction(channel: string, peer: string, payload: unknown, ttl: number, lease: AbortController, autoRenew = false) {
  const id = crypto.randomUUID();
  const accepted = await request<boolean>({ type: 'emit', channel, event: 'reserve', peer, payload, ttl }, lease, id);
  // A stalled or disconnected controller stops renewing. The host still owns expiry.
  if (accepted && autoRenew && !lease.signal.aborted) {
    const api = bridge();
    const timer = setInterval(() => api.sendChannel({ type: 'renew', id }), ttl / 2);
    lease.signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  }
  return accepted;
}

export const channels = {
  list: (channel?: string) => request<ChannelInfo[]>({ type: 'list', channel }),
  emit(channel: string, event: string, payload: unknown = null, target?: ChannelSource | { peer: string } | { kind: string; peer?: string }) {
    // A failed lookup must not deliver the event to a different, sole remaining receiver.
    if (arguments.length >= 4 && !target?.peer) return Promise.reject(Error('channel_invalid'));
    return request<unknown>({ type: 'emit', channel, event, payload, peer: target?.peer });
  },
};

/** One registration per channel in the root. Metadata describes payloads. Validate incoming data in the handler. */
export function useChannel(channel: string, actions: Handlers, specs: Record<string, ChannelSpec> = {}) {
  const latest = useRef(actions);
  latest.current = actions;
  const manifest = JSON.stringify(Object.keys(actions).map(name => ({ ...specs[name], name })));
  useEffect(() => {
    const api = bridge();
    if (!api || !channel) return;
    const id = crypto.randomUUID();
    handlers.set(id, () => latest.current);
    api.sendChannel({ type: 'subscribe', id, channel, events: JSON.parse(manifest) });
    return () => {
      handlers.delete(id);
      api.sendChannel({ type: 'unsubscribe', id, channel });
    };
  }, [channel, manifest]);
}
