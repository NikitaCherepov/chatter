import * as React from 'react';
import { layerEvents } from '../../interactive/layer-events';
import { cardProjection } from './card-projection';
import { widgetCard } from '../../interactive/widget-definition';
import type { ConnectWidgetView } from '../../main/embedded-widgets';

type Attach = (port: MessagePort) => () => void;
type LocalView = (attach?: Attach) => void;
const local = new Map<string, { attach?: Attach; cards: Set<LocalView> }>();

function route(key: string) {
  if (!local.has(key)) local.set(key, { cards: new Set() });
  return local.get(key)!;
}

// Reconstruct the allowed messages at the remote boundary. A card cannot
// select other surfaces or publish the controller's snapshot.
function forward(port: MessagePort, data: any) {
  if (data?.ready === true) port.postMessage({ ready: true });
  else if (typeof data?.widgetVisible === 'boolean') port.postMessage({ widgetVisible: data.widgetVisible });
  else if (typeof data?.listen === 'string' && data.listen.length <= 128 && typeof data.enabled === 'boolean')
    port.postMessage({ listen: data.listen, enabled: data.enabled });
  else if (data?.emit) {
    const { id, name, json } = data.emit;
    if (!Number.isSafeInteger(id) || typeof name !== 'string' || name.length > 128 ||
      typeof json !== 'string' || json.length > 65536) return;
    try { JSON.parse(json); } catch { return; }
    port.postMessage({ emit: { id, name, json } });
  }
}

export function subscribeWidgetViews(scope: string, instanceId: string, attach: Attach) {
  const key = JSON.stringify([scope, instanceId]);
  const entry = route(key);
  entry.attach = attach;
  for (const card of entry.cards) card(attach);
  const stop = instanceId.startsWith('preview-') ? undefined : window.electronAPI.watchWidgetViews?.(key, send => {
    const { port1, port2 } = new MessageChannel();
    const detach = attach(port1);
    port2.onmessage = ({ data }) => send(data);
    return {
      receive: data => forward(port2, data),
      close() { detach(); port1.close(); port2.close(); },
    };
  });
  return () => {
    stop?.();
    entry.attach = undefined;
    for (const card of entry.cards) card();
    if (!entry.cards.size) local.delete(key);
  };
}

function localCard(key: string, connect: ConnectWidgetView) {
  const entry = route(key);
  let close: (() => void) | undefined;
  const card: LocalView = attach => {
    close?.();
    close = undefined;
    if (!attach) return;
    const { port1, port2 } = new MessageChannel();
    const detach = attach(port1);
    const view = connect(data => port2.postMessage(data));
    port2.onmessage = ({ data }) => view.receive(data);
    close = () => { detach(); port1.close(); port2.close(); view.close(); };
  };
  entry.cards.add(card);
  card(entry.attach);
  return () => {
    entry.cards.delete(card);
    close?.();
    if (!entry.attach && !entry.cards.size) local.delete(key);
  };
}

export function widgetRuntimeView(key: string, token: string, fail: (error: unknown) => void) {
  let shared: unknown = null;
  let ready = false;
  let visible = false;
  let disposed = false;
  let send: ((data: unknown) => void) | undefined;
  const observers = new Set<() => void>();
  const subscribe = (notify: () => void) => {
    observers.add(notify);
    return () => { observers.delete(notify); };
  };
  const getShared = () => shared;
  const useShared = () => React.useSyncExternalStore(subscribe, getShared);
  function setShared(value: unknown) {
    shared = value;
    for (const notify of observers) notify();
  }
  // The card may commit before its controller. Keep only the bounded emits,
  // and replay the current subscriptions before signaling readiness.
  const queued: unknown[] = [];
  const events = layerEvents({
    postMessage(data) {
      if (send) send(data);
      else if (data.emit && !disposed) queued.push(data);
    },
  });
  const projection = cardProjection(events.emit, fail);
  const connect: ConnectWidgetView = post => {
    send = post;
    if (visible) post({ widgetVisible: true });
    events.reconnect();
    if (ready) post({ ready: true });
    for (const message of queued.splice(0)) post(message);
    return {
      receive(data) {
        if (data.cardError) fail(Error('Invalid controller view or tree larger than 65536 JSON characters'));
        else if (data.card) projection.update(data.card);
        else if (data.snapshot !== undefined) {
          if (data.snapshot === null) projection.reset();
          setShared(data.snapshot === null ? null : JSON.parse(data.snapshot));
        }
        else events.receive(data);
      },
      close() {
        send = undefined;
        projection.reset();
        events.reset();
        setShared(null);
      },
    };
  };
  const stop = window.electronAPI.openWidgetView?.(token, connect, fail) ?? localCard(key, connect);
  const emit = (name: string, payload?: unknown) => disposed ? Promise.resolve(0) : events.emit(name, payload);
  const controllerOnly = () => { throw Error('Call this hook in defineWidget.controller() and pass its result to view() as JSON. Send actions from the card.'); };
  const define = widgetCard(useShared, (name, payload) => shared === null ? Promise.resolve(0) : emit(name, payload));
  return {
    projection,
    // Mount the card and both readiness signals together, without a Suspense
    // fallback delay on each handoff.
    Content({ children }: React.PropsWithChildren) {
      const available = React.useSyncExternalStore(subscribe, () => shared !== null);
      return available ? children : null;
    },
    api: {
      useComputeWorker: controllerOnly,
      useWorkerTask: controllerOnly,
      usePixelCanvas: controllerOnly,
      useTool: controllerOnly,
      useToolResource: controllerOnly,
      useToolCatalog: controllerOnly,
      useRuntimeAction: controllerOnly,
      useRuntimeResource: controllerOnly,
      useAgent: controllerOnly,
      useDecision: controllerOnly,
      useAgentSessions: controllerOnly,
      useImageGenerator: controllerOnly,
      getShared,
      useShared,
      useEvent: events.useEvent,
      emit,
      defineWidget: define,
    },
    setVisible(value: boolean) {
      if (value === visible) return;
      visible = value;
      send?.({ widgetVisible: visible });
    },
    ready() {
      ready = true;
      send?.({ ready: true });
    },
    dispose() {
      disposed = true;
      observers.clear();
      queued.length = 0;
      projection.reset();
      events.reset();
      stop();
    },
  };
}
