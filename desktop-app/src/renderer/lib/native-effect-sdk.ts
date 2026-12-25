import { appearanceConversation } from '../../main/appearance-shell-types';
import { captureDesktopRequestScope, onRuntimeResourceUpdate } from './api';
import type { EffectActions } from './native-effect-actions';
import { localWidgetSpeechSource } from './native-widget-speech';
import { createWidgetWorkspaceBridge, readRuntimeRequest } from './widget-workspace';

// The trusted renderer owns the account, conversation and storage key. Only the
// WindowOverlay controller can connect. A layer cannot forward arbitrary IPC.
export function connectEffectSdk(port: MessagePort, actions: EffectActions, themeId: string,
  scene: { visible: boolean }, ask: (resolve: ((allowed: boolean) => void) | null) => void) {
  const ownsSession = captureDesktopRequestScope();
  let disposed = false, watching = false, wantsLevel = false, wantsResources = false;
  let stopLevel: (() => void) | undefined, stopResources: (() => void) | undefined;
  let consent: Promise<boolean> | undefined, decide: ((allowed: boolean) => void) | undefined;
  let granted = false;
  let previous = '';
  let previousSample: { messageId: number; level: number } | null = null;
  let conversation = appearanceConversation(actions.current());
  let revision = 1;
  const send = (sdk: string, value: unknown) => {
    if (!disposed) port.postMessage({ sdk, value });
  };
  const error = (requestId: string, error: string) => send('result', { requestId, error });
  const workspace = createWidgetWorkspaceBridge(() => ({
    state: actions.current(), visible: scene.visible && !disposed,
    onAction: actions.handle,
    async onRequest(request, context) {
      if (request.method !== 'service' || !ownsSession()) throw Error('runtime_unavailable');
      if (!consent) {
        consent = new Promise<boolean>(resolve => {
          decide = allowed => {
            decide = undefined;
            granted = allowed;
            ask(null);
            refresh();
            resolve(allowed);
          };
          ask(decide);
        });
      }
      if (!(await consent)) throw Error('runtime_access_denied');
      context.signal.throwIfAborted();
      if (!ownsSession()) throw Error('runtime_scope_changed');
      const result = await readRuntimeRequest(request, context, conversation.chatId, 'widget');
      if (!ownsSession()) throw Error('runtime_scope_changed');
      return result;
    },
  }), (channel, value) => {
    if (channel === 'appearance-shell:result') send('result', value);
  });

  function sample() {
    const current = localWidgetSpeechSource.sample(actions.current());
    if (current?.messageId === previousSample?.messageId && current?.level === previousSample?.level) return;
    previousSample = current && { messageId: current.messageId, level: current.level };
    send('level', previousSample);
  }
  function refresh() {
    if (disposed) return;
    const state = actions.current(), next = appearanceConversation(state);
    if (next.chatId !== conversation.chatId || next.viewId !== conversation.viewId) {
      conversation = next;
      revision++;
    }
    workspace.refresh();
    if (watching && scene.visible) {
      // Use an opaque conversation revision instead of exposing user/chat identifiers.
      const snapshot = {
        scopeId: 'effect', conversation: { viewId: String(revision), chatId: next.chatId === null ? null : revision },
        sending: state.sending, generation: state.generation,
        speech: { status: state.speech.status, messageId: state.speech.messageId },
        voice: { status: state.voice?.status, call: { status: state.voice?.call?.status, muted: state.voice?.call?.muted } },
      };
      const key = JSON.stringify(snapshot);
      if (key !== previous) {
        previous = key;
        send('state', snapshot);
      }
    }
    if (wantsLevel && scene.visible && state.speech.status === 'playing') {
      stopLevel ??= localWidgetSpeechSource.subscribe(sample);
      sample();
    } else {
      stopLevel?.();
      stopLevel = undefined;
      if (previousSample !== null) send('level', null);
      previousSample = null;
    }
    if (granted && wantsResources && scene.visible) {
      stopResources ??= onRuntimeResourceUpdate(event => send('resources', event));
    } else {
      stopResources?.();
      stopResources = undefined;
    }
  }
  let unsubscribe: (() => void) | undefined;
  let storing = false;
  return {
    refresh,
    receive(name: string, value: any) {
      if (disposed) return;
      if (name === 'state') {
        watching = value === true;
        previous = '';
        if (watching) unsubscribe ??= actions.subscribe(refresh);
        else { unsubscribe?.(); unsubscribe = undefined; }
      }
      else if (name === 'level') wantsLevel = value === true;
      else if (name === 'resources') wantsResources = value === true;
      else if (name === 'cancel') workspace.send('appearance-shell:cancel-request', value);
      else if (name === 'request') {
        const id = value?.requestId;
        if (typeof id !== 'string' || id.length > 100) return;
        if (!ownsSession()) return error(id, 'runtime_scope_changed');
        if (value.method === 'storage') {
          if (storing) return error(id, 'theme_storage_busy');
          storing = true;
          void window.electronAPI.effectStorage(actions.scope, themeId, value.request)
            .then(result => send('result', { requestId: id, result }),
              reason => error(id, /theme_storage_\w+/.exec(String(reason))?.[0] ?? 'theme_storage_unavailable'))
            .finally(() => { storing = false; });
        } else if (value.method === 'service' && (value.context === 'account' || value.viewId === String(revision))) {
          workspace.send('appearance-shell:request', {
            method: 'service', requestId: id, operation: value.operation, params: value.params,
            context: value.context === 'account' ? 'account' : 'chat', scopeId: actions.current().scopeId,
          });
        } else error(id, 'runtime_scope_changed');
      } else return;
      refresh();
    },
    dispose() {
      disposed = true;
      unsubscribe?.();
      workspace.dispose();
      stopLevel?.();
      stopResources?.();
      decide?.(false);
    },
  };
}
