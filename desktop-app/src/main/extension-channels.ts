import { randomUUID } from 'node:crypto';
import { boundedCustomToolJson } from './custom-tool-registration';
import type { WidgetIdentity } from './widget-native-tools-types';

type Kind = 'theme' | 'widget' | 'shell';
type EventSpec = { name: string; description?: string; parameters?: Record<string, unknown> };
type Subscription = { key: string; events: EventSpec[] };
type Peer = {
  id: string; kind: Kind; widget?: WidgetIdentity; scope: () => string | undefined;
  send: (value: unknown) => void; channels: Map<string, Subscription>;
  since: number; count: number;
};
type Pending = {
  from: Peer; to: Peer; scope: string; channel: string;
  request: string; ttl?: number; held?: boolean; timer: ReturnType<typeof setTimeout>;
};
const valid = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,79}$/.test(s);

// One broker for installed extensions. Neither routing tokens nor account IDs leave the host.
export class ExtensionChannels {
  private peers = new Set<Peer>();
  private pending = new Map<string, Pending>();

  attach(kind: Kind, scope: Peer['scope'], send: Peer['send'], widget?: WidgetIdentity) {
    const peer: Peer = { id: randomUUID(), kind, widget, scope, send, channels: new Map(), since: 0, count: 0 };
    this.peers.add(peer);
    const suspend = () => {
      for (const [id, call] of this.pending)
        if (call.from === peer || call.to === peer) this.finish(id, call, 'channel_disconnected');
    };
    return {
      id: peer.id, suspend,
      receive: (value: unknown) => { if (this.peers.has(peer)) this.receive(peer, value); },
      dispose: () => { this.peers.delete(peer); suspend(); },
    };
  }

  private finish(id: string, call: Pending, error?: string, result?: unknown) {
    if (!this.pending.delete(id)) return;
    clearTimeout(call.timer);
    if ((error || call.held) && this.peers.has(call.to)) call.to.send({ type: 'cancel', id });
    if (!this.peers.has(call.from)) return;
    // A suspended guest must drop its local reservation too, even without an active scope.
    if (call.held) call.from.send({ type: 'released', id: call.request });
    else if (call.from.scope() === call.scope)
      call.from.send({ type: 'reply', id: call.request, error, result });
  }

  private receive(peer: Peer, msg: any) {
    if (!msg || !valid(msg.id)) return;
    const { type, id, channel, event } = msg;
    const reply = (error?: string, result?: unknown) => peer.send({ type: 'reply', id, error, result });
    const scope = peer.scope();
    // Release is scoped to the requester and must work even at the message limit.
    if (type === 'release' || type === 'renew') {
      for (const [key, call] of this.pending) {
        if (!call.ttl || call.from !== peer || call.request !== id) continue;
        if (type === 'release' || scope !== call.scope || call.to.scope() !== call.scope)
          this.finish(key, call, 'channel_disconnected');
        else if (call.held) call.timer.refresh();
      }
      return;
    }
    if (type === 'result') {
      const call = this.pending.get(id);
      if (!call || call.to !== peer) return;
      if (scope !== call.scope) return this.finish(id, call, 'channel_disconnected');
      if (msg.cancelled === true) return this.finish(id, call, 'channel_disconnected');
      if (call.held) return;
      if (call.ttl && !msg.error && msg.result === true) {
        // Keep the existing cancellation path alive for the lifetime of the lease.
        call.held = true;
        clearTimeout(call.timer);
        call.timer = setTimeout(() => this.finish(id, call), call.ttl);
        call.from.send({ type: 'reply', id: call.request, result: true });
        return;
      }
      if (msg.error || !boundedCustomToolJson(msg.result)) return this.finish(id, call, 'channel_handler_failed');
      return this.finish(id, call, undefined, JSON.parse(JSON.stringify(msg.result)));
    }
    if (type === 'subscribe' || type === 'unsubscribe') {
      if (!valid(channel)) return;
      const previous = peer.channels.get(channel);
      if (type === 'unsubscribe') {
        if (previous?.key !== id) return;
        peer.channels.delete(channel);
      } else {
        const events: EventSpec[] = msg.events;
        if ((!previous && peer.channels.size >= 16) || !Array.isArray(events) || !events.length || events.length > 32
          || !boundedCustomToolJson(events) || !events.every(e => valid(e?.name)
            && (e.description === undefined || typeof e.description === 'string' && e.description.length <= 512)
            && (e.parameters === undefined || e.parameters?.type === 'object'))) return;
        const specs = events.map(({ name, description, parameters }) => ({ name, description, parameters }));
        peer.channels.set(channel, { key: id, events: JSON.parse(JSON.stringify(specs)) });
      }
      if (previous) for (const [key, call] of this.pending)
        if (call.to === peer && call.channel === channel) this.finish(key, call, 'channel_disconnected');
      return;
    }
    if (!scope) return reply('channel_unavailable');
    const now = Date.now();
    if (now - peer.since >= 1000) { peer.since = now; peer.count = 0; }
    if (++peer.count > 60) return reply('channel_busy');
    if (channel !== undefined && !valid(channel)) return reply('channel_invalid');
    const peers = [...this.peers].filter(p => p !== peer && p.scope() === scope);
    if (type === 'list') {
      const list = [];
      for (const p of peers) for (const [name, sub] of p.channels) {
        if (channel && channel !== name) continue;
        list.push({ name, peer: p.id, kind: p.kind, widget: p.widget, events: sub.events });
        if (list.length > 128) return reply('channel_list_too_large');
      }
      return boundedCustomToolJson(list) ? reply(undefined, list) : reply('channel_list_too_large');
    }
    if (type !== 'emit' || !valid(channel) || !valid(event) || !boundedCustomToolJson(msg.payload))
      return reply('channel_invalid');
    // Only explicitly addressed object actions may loop back into this controller.
    const spatial = channel.startsWith('spatial.') && (event === 'invoke' || event === 'reserve');
    if (spatial && msg.peer === peer.id) peers.push(peer);
    const ttl = spatial && event === 'reserve' ? msg.ttl : undefined;
    if (spatial && event === 'reserve' && (!Number.isInteger(ttl) || ttl < 1 || ttl > 60000 || !msg.peer))
      return reply('channel_invalid');
    const dest = peers.filter(p => (msg.peer === undefined || msg.peer === p.id)
      && p.channels.get(channel)?.events.some(e => e.name === event));
    if (dest.length !== 1) return reply(dest.length ? 'channel_ambiguous' : 'channel_unavailable');
    const to = dest[0];
    // Held seats never consume the slots needed to actually invoke their actions.
    const group = [...this.pending.values()].filter(c => !!c.ttl === !!ttl);
    if (group.length >= 128 || group.filter(c => c.from === peer || c.to === to).length >= 16)
      return reply('channel_busy');
    const key = to.channels.get(channel)!.key;
    const callId = randomUUID();
    const timer = setTimeout(() => {
      const call = this.pending.get(callId);
      if (call) this.finish(callId, call, 'channel_timeout');
    }, 5000);
    this.pending.set(callId, { from: peer, to, scope, channel, request: id, timer, ttl });
    to.send({ type: 'event', id: callId, key, event, hold: !!ttl, payload: JSON.parse(JSON.stringify(msg.payload)), source: { peer: peer.id, kind: peer.kind, widget: peer.widget } });
  }
}
export function offlineChannel(msg: any, send: Peer['send']) {
  if (valid(msg?.id) && (msg.type === 'list' || msg.type === 'emit'))
    send({ type: 'reply', id: msg.id, result: [], error: msg.type === 'emit' ? 'channel_unavailable' : undefined });
}

export type ChannelPeer = ReturnType<ExtensionChannels['attach']>;
