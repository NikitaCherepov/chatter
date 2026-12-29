import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { channels, disconnectCall, useChannel } from './channels-sdk';
import type { WorldAnchor } from './effect-world';

export type Actions = Parameters<typeof useChannel>[1];
type Offer = { objectId: string; channel: string; actions: string[] };
const prefix = 'spatial.';

// One endpoint per running controller. The host-assigned id distinguishes
// a newly published object from a previously removed one with the same name.
export function objectInteractions(subscribe: (listener: () => void) => () => void) {
  const channel = prefix + crypto.randomUUID();
  const handlers = new Map<string, { current: Actions }>();
  const calls = new Map<AbortSignal, { objectId: string; id: number }>();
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

  function useActions() {
    const active = useSyncExternalStore(subscribe, () => published.size > 0);
    useChannel(active ? channel : '', {
      async invoke(request, source) {
        const { objectId, id, action, payload } = request ?? {};
        const actions = handlers.get(objectId)?.current;
        if (!actions || typeof id !== 'number' || published.get(objectId) !== id || typeof action !== 'string' ||
            !Object.hasOwn(actions, action) || typeof actions[action] !== 'function') throw Error('interaction_unavailable');
        const { signal } = source;
        const clear = () => { calls.delete(signal); };
        calls.set(signal, { objectId, id });
        signal.addEventListener('abort', clear, { once: true });
        try { return await actions[action](payload, source); }
        finally { signal.removeEventListener('abort', clear); clear(); }
      },
    });
  }

  function useInteractions(objectId: string, actions: Actions) {
    const latest = useRef(actions);
    latest.current = actions;
    useLayoutEffect(() => {
      handlers.set(objectId, latest);
      return () => {
        if (handlers.get(objectId) !== latest) return;
        handlers.delete(objectId);
        for (const [signal, call] of calls) if (call.objectId === objectId) disconnectCall(signal);
      };
    }, [objectId]);
    return { interactions: { objectId, channel, actions: Object.keys(actions).filter(k => typeof actions[k] === 'function') } };
  }
  return { useActions, useInteractions, sync };
}

export function offerFor(a: WorldAnchor, action: string) {
  const offer = a.properties?.interactions as Offer | undefined;
  if (a.kind === 'object' && !a.self && a.peer && a.visible !== false && offer && a.objectId === offer.objectId &&
      typeof offer.channel === 'string' && offer.channel.startsWith(prefix) &&
      Array.isArray(offer.actions) && offer.actions.includes(action)) return offer;
}

export async function interact(target: WorldAnchor, current: WorldAnchor | undefined, action: string, payload: unknown) {
  const offer = current && offerFor(current, action);
  if (!offer || current?.id !== target.id || current?.peer !== target.peer ||
      offer.channel !== offerFor(target, action)?.channel) throw Error('interaction_unavailable');
  return channels.emit(offer.channel, 'invoke', { id: current.id, objectId: offer.objectId, action, payload }, current);
}
