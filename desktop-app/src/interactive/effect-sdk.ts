import { useAgent, useAgentSessions, useDecision, useImageGenerator } from './ai-sdk';
import type { WindowCommand } from '../main/effect-window-command';
import { useActivity, useSdkCapabilities, useSpeechLevel } from './chat-sdk';
import { useThemeStorage } from './theme-storage-sdk';
import { useChannel, channels } from './channels-sdk';
import { useThemeTools } from './custom-tools-sdk';
import { useClock, useTool, useToolResource, useToolCatalog } from './runtime-sdk';
import type { ThemeStorageRequest } from '../main/theme-storage-types';
import type { RuntimeResourceEvent, RuntimeServiceContext } from '../main/runtime-services-types';

const sdk = { useAgent, useAgentSessions, useDecision, useImageGenerator, useActivity, useSdkCapabilities, useSpeechLevel, useThemeStorage,
  useTool, useToolResource, useRuntimeAction: useTool, useRuntimeResource: useToolResource,
  useToolCatalog, useClock, useThemeTools, useChannel, channels };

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
  const progress = new Map<string, (event: unknown) => void>();
  const ai = (operation: string) => (params: object, listener?: (event: unknown) => void, key?: string) => {
    const id = key ?? 'ai-' + ++sequence;
    if (pending.has(id)) return Promise.reject(Error('ai_busy'));
    if (listener) progress.set(id, listener);
    return request(id, { method: 'ai', operation, params }).finally(() => progress.delete(id));
  };
  let channelListener: ((msg: unknown) => void) | undefined;
  Object.assign(window, { chatter: {
    runAgent: ai('runAgent'), generateImage: ai('generateImage'),
    runDecision: ai('runDecision'), agentSession: ai('agentSession'),
    cancelAiRequest(id: string) {
      if (!pending.has(id)) return false;
      send('cancel', id);
      finish({ requestId: id, error: 'ai_canceled' });
      return true;
    },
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
      case 'progress': progress.get(value.requestId)?.(value.event); break;
      case 'result': finish(value); break;
      case 'visible':
        visible = value;
        environment.forEach(fn => fn({ visible }));
        break;
    }
  }
  const control = (id: number, command: WindowCommand) =>
    request('window-' + ++sequence, { method: 'window', id, command }).then(result => result === true, () => false);
  // While a gesture is in flight, keep only the latest requested geometry per window.
  type Geometry = Extract<WindowCommand, { action: 'move' | 'resize' }>;
  type Pending = { command: Geometry; resolve: (accepted: boolean) => void };
  const adjusting = new Map<number, Pending | undefined>();
  async function adjustWindow(id: number, command: Geometry): Promise<boolean> {
    if (adjusting.has(id)) {
      adjusting.get(id)?.resolve(false);
      return new Promise(resolve => adjusting.set(id, { command, resolve }));
    }
    adjusting.set(id, undefined);
    const accepted = await control(id, command);
    const next = adjusting.get(id);
    adjusting.delete(id);
    if (next) {
      if (accepted) void adjustWindow(id, next.command).then(next.resolve);
      else next.resolve(false);
    }
    return accepted;
  }
  return { receive,
    moveWindow: (id: number, p: { x: number; y: number }) => adjustWindow(id, { action: 'move', x: p?.x, y: p?.y }),
    resizeWindow: (id: number, size: { width: number; height: number }) =>
      adjustWindow(id, { action: 'resize', width: size?.width, height: size?.height }),
    minimizeWindow: (id: number) => control(id, { action: 'minimize' }),
    maximizeWindow: (id: number) => control(id, { action: 'maximize' }),
    restoreWindow: (id: number) => control(id, { action: 'restore' }),
    navigate: (target: string, action: 'open' | 'close') =>
    request('navigation-' + ++sequence, { method: 'navigate', target, action }) };
}
