import { useLayoutEffect, useReducer, useRef, useSyncExternalStore } from 'react';
import { channels, disconnectCall, holdInteraction, useChannel } from './channels-sdk';
import type { WorldAnchor } from './effect-world';

export type Actions = Parameters<typeof useChannel>[1];
type Offer = { objectId: string; channel: string; actions: string[] };
type Call = { objectId: string; id: number; action: string };
type Hold = { signal: AbortSignal; token: string; peer: string };
const prefix = 'spatial.';

// One endpoint per running controller. The host-assigned id distinguishes
// a newly published object from a previously removed one with the same name.
export function objectInteractions(subscribe: (listener: () => void) => () => void) {
  const channel = prefix + crypto.randomUUID();
  const handlers = new Map<string, { actions: Actions; holds: Map<string, Hold>; refresh: () => void }>();
  const calls = new Map<AbortSignal, Call>();
  const published = new Map<string, number>();
  function sync(objects: WorldAnchor[]) {
    published.clear();
    for (const a of objects) {
      if (a.self && a.objectId && (a.properties?.interactions as Offer | undefined)?.channel === channel)
        published.set(a.objectId, a.id);
    }
    for (const [signal, call] of calls) {
      if (published.get(call.objectId) !== call.id) disconnectCall(signal);
    }
  }

  function lookup({ objectId, id, action }: Call) {
    const handler = handlers.get(objectId);
    if (handler && typeof id === 'number' && published.get(objectId) === id && typeof action === 'string' &&
        Object.hasOwn(handler.actions, action) && typeof handler.actions[action] === 'function') return handler;
  }

  function useActions() {
    const active = useSyncExternalStore(subscribe, () => published.size > 0);
    useChannel(active ? channel : '', {
      reserve(request, { signal, peer }) {
        const { objectId, id, action, token } = request ?? {};
        const handler = lookup({ objectId, id, action });
        if (!handler || handler.holds.has(action) || typeof token !== 'string' || token.length !== 36) return false;
        // A normal invocation may have begun just before the reservation.
        for (const call of calls.values()) if (call.id === id && call.action === action) return false;
        handler.holds.set(action, { signal, token, peer });
        calls.set(signal, { objectId, id, action });
        signal.addEventListener('abort', () => {
          calls.delete(signal);
          handler.holds.delete(action);
          if (handlers.get(objectId) === handler) handler.refresh();
        }, { once: true });
        handler.refresh();
        return true;
      },
      async invoke(request, source) {
        const { objectId, id, action, payload, token } = request ?? {};
        const handler = lookup({ objectId, id, action });
        const hold = handler?.holds.get(action);
        if (!handler || (hold ? hold.peer !== source.peer || hold.token !== token : token !== undefined))
          throw Error('interaction_unavailable');
        const { signal } = source;
        const cancel = () => disconnectCall(signal);
        const clear = () => { calls.delete(signal); hold?.signal.removeEventListener('abort', cancel); };
        calls.set(signal, { objectId, id, action });
        signal.addEventListener('abort', clear, { once: true });
        hold?.signal.addEventListener('abort', cancel, { once: true });
        try { return await handler.actions[action](payload, source); }
        finally { signal.removeEventListener('abort', clear); clear(); }
      },
    });
  }

  function useInteractions(objectId: string, actions: Actions) {
    const [, refresh] = useReducer(n => n + 1, 0);
    const handler = useRef({ actions, refresh, holds: new Map<string, Hold>() }).current;
    useLayoutEffect(() => {
      handlers.set(objectId, handler);
      return () => {
        if (handlers.get(objectId) !== handler) return;
        handlers.delete(objectId);
        for (const [signal, call] of calls) if (call.objectId === objectId) disconnectCall(signal);
      };
    }, [objectId, handler]);
    useLayoutEffect(() => {
      handler.actions = actions;
      for (const [name, hold] of handler.holds)
        if (!Object.hasOwn(actions, name) || typeof actions[name] !== 'function') disconnectCall(hold.signal);
    });
    const available = Object.keys(actions).filter(k => typeof actions[k] === 'function' && !handler.holds.has(k));
    return { interactions: { objectId, channel, actions: available } };
  }
  return { useActions, useInteractions, sync };
}

export function offerFor(a: WorldAnchor, action: string) {
  const offer = a.properties?.interactions as Offer | undefined;
  if (a.kind === 'object' && a.peer && a.visible !== false && offer && a.objectId === offer.objectId &&
      typeof offer.channel === 'string' && offer.channel.startsWith(prefix) &&
      Array.isArray(offer.actions) && offer.actions.includes(action)) return offer;
}

function currentOffer(target: WorldAnchor, current: WorldAnchor | undefined, action: string) {
  const offer = current && offerFor(current, action);
  if (offer && current?.id === target.id && current.peer === target.peer &&
      offer.channel === offerFor(target, action)?.channel) return offer;
}

export async function interact(target: WorldAnchor, current: WorldAnchor | undefined, action: string, payload: unknown) {
  const offer = currentOffer(target, current, action);
  if (!offer || !current) throw Error('interaction_unavailable');
  return channels.emit(offer.channel, 'invoke', { id: current.id, objectId: offer.objectId, action, payload }, current);
}

export async function reserveInteraction(target: WorldAnchor, current: WorldAnchor | undefined, action: string,
  { signal, ttl = 15000, autoRenew = false }: { signal?: AbortSignal; ttl?: number; autoRenew?: boolean } = {}) {
  if (autoRenew && (!signal || ttl < 1000)) throw Error('interaction_renewal_requires_signal_and_ttl_at_least_1000');
  const offer = currentOffer(target, current, action);
  if (!offer || !current?.peer || signal?.aborted) return;
  const peer = current.peer;
  const lease = new AbortController();
  const release = () => lease.abort();
  signal?.addEventListener('abort', release, { once: true });
  lease.signal.addEventListener('abort', () => signal?.removeEventListener('abort', release), { once: true });
  const request = { id: current.id, objectId: offer.objectId, action, token: crypto.randomUUID() };
  try {
    if (await holdInteraction(offer.channel, peer, request, ttl, lease, autoRenew) && !lease.signal.aborted) {
      return {
        signal: lease.signal, release,
        async interact(payload: unknown = null) {
          if (lease.signal.aborted) throw Error('interaction_unavailable');
          return channels.emit(offer.channel, 'invoke', { ...request, payload }, { peer });
        },
      };
    }
  } catch (error) {
    if (!signal?.aborted) { release(); throw error; }
  }
  release();
}
