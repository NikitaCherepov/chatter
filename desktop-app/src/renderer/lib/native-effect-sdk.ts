import { appearanceConversation } from '../../main/appearance-shell-types';
import { captureDesktopRequestScope, onRuntimeResourceUpdate } from './api';
import { effectDestination } from './native-effect-targets';
import type { EffectActions } from './native-effect-actions';
import { localWidgetSpeechSource } from './native-widget-speech';
import { createWidgetWorkspaceBridge, readRuntimeRequest } from './widget-workspace';

type Access = 'navigate' | 'service';
export type EffectPermission = { kind: Access; resolve: (allowed: boolean) => void };

// The trusted renderer owns the account, conversation and storage key. Only the
// WindowOverlay controller can connect. A layer cannot forward arbitrary IPC.
export function connectEffectSdk(port: MessagePort, actions: EffectActions, themeId: string,
  scene: { visible: boolean }, ask: (permission: EffectPermission | null) => void) {
  const ownsSession = captureDesktopRequestScope();
  const { inspection } = actions;
  let disposed = false, watching = false, wantsLevel = false, wantsResources = false;
  let stopLevel: (() => void) | undefined, stopResources: (() => void) | undefined;
  // Never bundle permission to use account tools with permission to navigate.
  const decisions = new Map<Access, Promise<boolean>>();
  let prompt: EffectPermission | null = null;
  let granted = false;
  function consent(kind: Access): Promise<boolean> {
    const known = decisions.get(kind);
    if (known) return known;
    if (disposed || !ownsSession() || !scene.visible) return Promise.resolve(false);
    if (prompt) return decisions.get(prompt.kind)!.then(() => consent(kind));
    const decision = new Promise<boolean>(resolve => {
      prompt = { kind, resolve(allowed) {
        if (prompt?.kind !== kind) return;
        prompt = null;
        if (kind === 'service') granted = allowed;
        ask(null);
        refresh();
        resolve(allowed);
      } };
      ask(prompt);
    });
    decisions.set(kind, decision);
    return decision;
  }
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
      if (!(await consent('service'))) throw Error('runtime_access_denied');
      context.signal.throwIfAborted();
      if (!ownsSession()) throw Error('runtime_scope_changed');
      if (inspection) return inspection.service(request);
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
    if (!inspection && granted && wantsResources && scene.visible) {
      stopResources ??= onRuntimeResourceUpdate(event => send('resources', event));
    } else {
      stopResources?.();
      stopResources = undefined;
    }
  }
  let unsubscribe: (() => void) | undefined;
  let storing = false, navigating = false;
  async function navigate(id: string, target: unknown, action: unknown) {
    if (navigating) return error(id, 'runtime_busy');
    if (!scene.visible || !effectDestination(actions, target, action)) return error(id, 'target_unavailable');
    navigating = true;
    try {
      if (!(await consent('navigate'))) return error(id, 'runtime_access_denied');
      if (disposed || !ownsSession() || !scene.visible) return error(id, 'runtime_scope_changed');
      const perform = effectDestination(actions, target, action);
      if (!perform) return error(id, 'target_unavailable');
      perform();
      send('result', { requestId: id, result: true });
    } catch {
      error(id, 'target_unavailable');
    } finally { navigating = false; }
  }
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
        if (value.method === 'navigate') return void navigate(id, value.target, value.action);
        if (value.method === 'storage') {
          if (storing) return error(id, 'theme_storage_busy');
          storing = true;
          const operation = inspection
            ? inspection.storage(value.request)
            : window.electronAPI.effectStorage(actions.scope, themeId, value.request);
          void operation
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
      prompt?.resolve(false);
    },
  };
}
