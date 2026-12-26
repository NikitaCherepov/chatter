import { useActivity, useSdkCapabilities, useSpeechLevel } from './chat-sdk';
import { useThemeStorage } from './theme-storage-sdk';
import { useChannel, channels } from './channels-sdk';
import { useThemeTools } from './custom-tools-sdk';
import { useClock, useTool, useToolResource, useToolCatalog } from './runtime-sdk';
import type { ThemeStorageRequest } from '../main/theme-storage-types';
import type { RuntimeResourceEvent, RuntimeServiceContext } from '../main/runtime-services-types';

const sdk = { useActivity, useSdkCapabilities, useSpeechLevel, useThemeStorage,
  useTool, useToolResource, useToolCatalog, useClock, useThemeTools, useChannel, channels };

// Only the applied Runtime has a live port. The other layers can use these same
// imports and render fallback values, including in an offline preview.
export function effectSdk(port: MessagePort, enabled: boolean, visible: boolean) {
  Object.assign(window, sdk, { __effectSdk: sdk });
  if (!enabled) return;
  const environment = new Set<(value: { visible: boolean }) => void>();
  const pending = new Map<string, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  const send = (sdk: string, value?: unknown) => port.postMessage({ sdk, value });
  function subscription<T>(name: string) {
    const listeners = new Set<(value: T) => void>();
    return {
      subscribe(listener: (value: T) => void) {
        listeners.add(listener);
        if (listeners.size === 1) send(name, true);
        return () => { if (listeners.delete(listener) && !listeners.size) send(name, false); };
      },
      notify(value: T) { listeners.forEach(fn => fn(value)); },
    };
  }
  const state = subscription<{ conversation: { viewId: string } }>('state');
  const levels = subscription<void>('level');
  const resources = subscription<RuntimeResourceEvent>('resources');
  let sample: { messageId: number; level: number } | null = null;
  let revision: string | undefined;
  let sequence = 0;
  function request(requestId: string, data: object) {
    return new Promise((resolve, reject) => {
      if (pending.size >= 16 || pending.has(requestId)) return reject(Error('runtime_busy'));
      send('request', { ...data, requestId });
      pending.set(requestId, { resolve, reject });
    });
  }
  function finish({ requestId, result, error }: { requestId: string; result?: unknown; error?: string }) {
    const job = pending.get(requestId);
    pending.delete(requestId);
    if (error) job?.reject(Error(error));
    else job?.resolve(result);
  }
  let channelListener: ((msg: unknown) => void) | undefined;
  Object.assign(window, { chatter: {
    sendChannel: (message: unknown) => port.postMessage({ channelMessage: message }),
    listenChannel: (fn: (msg: unknown) => void) => { channelListener = fn; },
    subscribe: state.subscribe,
    subscribeSpeechLevel: levels.subscribe,
    getSpeechLevel: (id: number) => sample?.messageId === id ? sample.level : null,
    getThemeEnvironment: () => ({ visible }),
    subscribeThemeEnvironment(listener: (value: { visible: boolean }) => void) {
      environment.add(listener);
      return () => environment.delete(listener);
    },
    // Single writer. ThemeStorageClient shares its cache and notifications across hooks.
    subscribeThemeStorage: () => () => {},
    requestThemeStorage: (value: ThemeStorageRequest) => request('storage-' + ++sequence, { method: 'storage', request: value }),
    subscribeRuntimeResources: resources.subscribe,
    callService: (operation: string, params: object, id: string, context?: RuntimeServiceContext) =>
      request(id, { method: 'service', operation, params, context: context ?? 'chat', viewId: revision }),
    cancelServiceRequest(id: string) {
      if (!pending.has(id)) return false;
      send('cancel', id);
      finish({ requestId: id, error: 'runtime_canceled' });
      return true;
    },
  } });
  function receive(name: string, value: any) {
    switch (name) {
      case 'channel': channelListener?.(value); break;
      case 'state':
        revision = value.conversation.viewId;
        state.notify(value);
        break;
      case 'level': sample = value; levels.notify(); break;
      case 'resources': resources.notify(value); break;
      case 'result': finish(value); break;
      case 'visible':
        visible = value;
        environment.forEach(fn => fn({ visible }));
        break;
    }
  }
  type Point = { x: number; y: number };
  const control = (id: number, action: 'move' | 'minimize', point?: Point) =>
    request('window-' + ++sequence, { method: 'window', id, action, point }).then(result => result === true, () => false);
  // Keep the latest pointer position per window while consent or an OS call is pending.
  type Move = { point: Point; resolve: (accepted: boolean) => void };
  const moving = new Map<number, Move | undefined>();
  async function moveWindow(id: number, point: Point): Promise<boolean> {
    if (moving.has(id)) {
      moving.get(id)?.resolve(false);
      return new Promise(resolve => moving.set(id, { point, resolve }));
    }
    moving.set(id, undefined);
    const accepted = await control(id, 'move', point);
    const next = moving.get(id);
    moving.delete(id);
    if (next) {
      if (accepted) void moveWindow(id, next.point).then(next.resolve);
      else next.resolve(false);
    }
    return accepted;
  }
  return { receive, moveWindow, minimizeWindow: (id: number) => control(id, 'minimize'),
    navigate: (target: string, action: 'open' | 'close') =>
    request('navigation-' + ++sequence, { method: 'navigate', target, action }) };
}
