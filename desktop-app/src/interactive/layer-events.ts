import * as React from 'react';

export type LayerTarget = { chatId?: number; surface?: number; layer?: string };
export type LayerEvent = {
  name: string; json: string; source: { surface: number; layer: string };
};

export function layerEvents(port: Pick<MessagePort, 'postMessage'>) {
  type Listener = (payload: unknown, source: LayerEvent['source']) => void;
  const subscriptions = new Map<string, Set<Listener>>();
  const pending = new Map<number, (accepted: number) => void>();
  let sequence = 0;
  function useEvent(name: string, handler: Listener) {
    const ref = React.useRef(handler);
    ref.current = handler;
    React.useLayoutEffect(() => {
      const receive: Listener = (payload, source) => ref.current(payload, source);
      const group = subscriptions.get(name) ?? new Set<Listener>();
      if (!group.size) {
        subscriptions.set(name, group);
        port.postMessage({ listen: name, enabled: true });
      }
      group.add(receive);
      return () => {
        group.delete(receive);
        if (!group.size) {
          subscriptions.delete(name);
          port.postMessage({ listen: name, enabled: false });
        }
      };
    }, [name]);
  }
  function emit(name: string, payload: unknown = null, target?: LayerTarget) {
    const json = JSON.stringify(payload);
    if (!name || name.length > 128 || !json || json.length > 65536) throw Error('Invalid event name or payload');
    if (pending.size >= 64) return Promise.resolve(0);
    const id = ++sequence;
    port.postMessage({ emit: target === undefined ? { id, name, json } : { id, name, json, target } });
    return new Promise<number>(resolve => pending.set(id, resolve));
  }
  const receive = ({ layerEvent, emitted, accepted }: { layerEvent?: LayerEvent; emitted?: number; accepted: number }) => {
    if (layerEvent) {
      const group = subscriptions.get(layerEvent.name);
      if (!group) return;
      const payload = JSON.parse(layerEvent.json);
      for (const receive of group) receive(payload, layerEvent.source);
    } else if (emitted) {
      pending.get(emitted)?.(accepted);
      pending.delete(emitted);
    }
  };
  function reset() {
    for (const resolve of pending.values()) resolve(0);
    pending.clear();
  }
  function reconnect() {
    for (const listen of subscriptions.keys()) port.postMessage({ listen, enabled: true });
  }
  return { useEvent, emit, receive, reset, reconnect };
}
