import { parseWindowCommand } from '../../main/effect-window-command';
import { appearanceConversation } from '../../main/appearance-shell-types';
import { captureDesktopRequestScope, onRuntimeResourceUpdate } from './api';
import { effectDestination } from './native-effect-targets';
import type { EffectActions } from './native-effect-actions';
import type { effectRuntime } from './native-effect-runtime';
import { localWidgetSpeechSource } from './native-widget-speech';
import { createWidgetWorkspaceBridge, readRuntimeRequest } from './widget-workspace';
import { subscribePermissions, type ThemeAccess } from './theme-permissions';
import type { WidgetWorkspace } from './widget-workspace';

export type WidgetPreviewSdk = EffectActions & {
  preview: { token: string; request?: WidgetWorkspace['onRequest'] };
};

// The trusted renderer owns the account, conversation and storage key. Only the
// WindowOverlay controller can connect. A layer cannot forward arbitrary IPC.
export function connectEffectSdk(port: MessagePort, actions: EffectActions | WidgetPreviewSdk, themeId: string,
  scene: { visible: boolean; widgetVisible?: boolean }, access: ThemeAccess | null | undefined, runtime?: ReturnType<typeof effectRuntime>) {
  const ownsSession = captureDesktopRequestScope();
  const { inspection } = actions;
  const preview = 'preview' in actions ? actions.preview : undefined;
  let disposed = false, watching = false, wantsLevel = false, wantsResources = false;
  let stopLevel: (() => void) | undefined, stopResources: (() => void) | undefined;
  const active = () => scene.visible || !!scene.widgetVisible;
  let granted = false;
  const stopPermissions = access?.identity && subscribePermissions(() => {
    if (granted && !access.allowed('service')) {
      granted = false;
      stopResources?.();
      stopResources = undefined;
    }
  });
  async function consent(kind: 'service' | 'navigate' | 'windows') {
    if (!access || disposed || !ownsSession()) return false;
    if (kind === 'service' && !active()) return false;
    if (kind === 'navigate' && !scene.visible) return false;
    // Background requests can only use an existing grant.
    const allowed = await access.request(kind, scene.visible);
    if (!allowed || disposed || !access.allowed(kind)) return false;
    if (kind === 'service' && !granted) {
      granted = true;
      refresh();
    }
    return allowed;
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
    state: actions.current(), visible: active() && !disposed, retainOperations: !preview && !inspection,
    onAction: actions.handle,
    async onRequest(request, context) {
      if ((request.method !== 'service' && request.method !== 'ai') || !ownsSession()) throw Error('runtime_unavailable');
      if (preview) {
        if (!preview.request) throw Error('runtime_unavailable');
        const result = await preview.request(request, context);
        if (!ownsSession()) throw Error('runtime_scope_changed');
        return result;
      }
      if (!(await consent('service'))) throw Error('runtime_access_denied');
      context.signal.throwIfAborted();
      if (!ownsSession()) throw Error('runtime_scope_changed');
      if (inspection) {
        if (request.method === 'ai') throw Error('ai_unavailable');
        return inspection.service(request);
      }
      const result = await readRuntimeRequest(request, context, conversation.chatId, 'widget');
      if (!ownsSession()) throw Error('runtime_scope_changed');
      return result;
    },
  }), (channel, value) => {
    if (channel === 'appearance-shell:progress') send('progress', value);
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
    if (watching && active()) {
      // Use an opaque conversation revision instead of exposing user/chat identifiers.
      const snapshot = {
        scopeId: 'effect', widget: themeId.startsWith('widget:'), conversation: { viewId: String(revision), chatId: next.chatId === null ? null : revision },
        sending: state.sending, generation: state.generation,
        composerFocused: state.composerFocused, typing: state.typing, lastActivityAt: state.lastActivityAt,
        speech: { status: state.speech.status, messageId: state.speech.messageId },
        voice: { status: state.voice?.status, call: { status: state.voice?.call?.status, muted: state.voice?.call?.muted } },
      };
      const key = JSON.stringify(snapshot);
      if (key !== previous) {
        previous = key;
        send('state', snapshot);
      }
    }
    if (wantsLevel && active() && state.speech.status === 'playing') {
      stopLevel ??= localWidgetSpeechSource.subscribe(sample);
      sample();
    } else {
      stopLevel?.();
      stopLevel = undefined;
      if (previousSample !== null) send('level', null);
      previousSample = null;
    }
    if (!inspection && granted && wantsResources && active()) {
      stopResources ??= onRuntimeResourceUpdate(event => send('resources', event));
    } else {
      stopResources?.();
      stopResources = undefined;
    }
  }
  let unsubscribe: (() => void) | undefined;
  let storing = false, navigating = false;
  const controlling = new Set<number>();
  async function controlWindow(requestId: string, id: number, value: unknown) {
    const reply = (result: boolean) => send('result', { requestId, result });
    const command = parseWindowCommand(value);
    if (!command || inspection || !runtime || !access?.allowed('desktop') || controlling.has(id)) return reply(false);
    const { action } = command;
    const token = runtime.externalWindowToken(port, id, action);
    if (!token) return reply(false);
    controlling.add(id);
    try {
      if (!access.allowed('windows') && !(await consent('windows'))) return reply(false);
      if (disposed || !ownsSession() || !access.allowed('desktop') || !access.allowed('windows') ||
          runtime.externalWindowToken(port, id, action) !== token) return reply(false);
      reply(await window.electronAPI.controlEffectWindow(token, id, command));
    } catch {
      reply(false);
    } finally { controlling.delete(id); }
  }
  async function navigate(id: string, target: unknown, action: unknown) {
    if (navigating) return error(id, 'runtime_busy');
    if (preview || !scene.visible || !effectDestination(actions, target, action)) return error(id, 'target_unavailable');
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
        if (value.method === 'window') return void controlWindow(id, value.id, value.command);
        if (value.method === 'storage') {
          if (storing) return error(id, 'theme_storage_busy');
          storing = true;
          const operation = preview
            ? window.electronAPI.embeddedWidgetStorage(preview.token, value.request)
            : inspection?.storage(value.request) ?? window.electronAPI.effectStorage(actions.scope, themeId, value.request);
          void operation
            .then(result => send('result', { requestId: id, result }),
              reason => error(id, /theme_storage_\w+/.exec(String(reason))?.[0] ?? 'theme_storage_unavailable'))
            .finally(() => { storing = false; });
        } else if (value.method === 'ai') {
          workspace.send('appearance-shell:request', {
            method: 'ai', requestId: id, operation: value.operation, params: value.params, scopeId: actions.current().scopeId,
          });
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
      stopPermissions?.();
      unsubscribe?.();
      workspace.dispose();
      stopLevel?.();
      stopResources?.();
    },
  };
}
