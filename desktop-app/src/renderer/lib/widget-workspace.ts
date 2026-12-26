import {
  appearanceConversation, canReadAppearanceRequest, canRunAppearanceAction, parseAppearanceBridgeRequest,
  parseAppearancePaste, parseAppearanceShellAction,
  type AppearanceBridgeRequest, type AppearanceShellAction, type AppearanceShellState,
} from '../../main/appearance-shell-types';
import { canRequestSettings } from '../../main/settings-request-types';
import type { ThemeRequestContext } from '../../main/theme-ai-types';
import { executeRuntimeService } from './runtime-services';
import { executeThemeAi } from './theme-ai';

export type WidgetWorkspace = {
  state: AppearanceShellState;
  onAction: (action: AppearanceShellAction) => void;
  onRequest: (request: AppearanceBridgeRequest, context: ThemeRequestContext) => Promise<unknown>;
  onCancelRequest?: (id: string) => void;
  onRequestComplete?: (request: AppearanceBridgeRequest) => void;
  resolvePendingImage?: (id: string) => string | null;
};

/** Transport shared by native shells and DOM widgets. */
export async function readRuntimeRequest(
  request: Extract<AppearanceBridgeRequest, { method: 'service' | 'ai' }>,
  context: ThemeRequestContext, chatId: number | null, surface: 'shell' | 'widget' = 'shell',
) {
  if (request.method === 'ai') return executeThemeAi(request, context);
  if (request.context === 'account' && surface !== 'widget') throw new Error('runtime_account_scope_unavailable');
  if (surface === 'widget' && request.context !== 'chat') return executeRuntimeService(request, context.signal);
  if (request.context === 'chat' && chatId === null) throw new Error('runtime_chat_scope_unavailable');
  return executeRuntimeService(request, context.signal, { chatId: chatId ?? undefined });
}

type ChannelState = { retainOperations?: boolean } & Pick<WidgetWorkspace, 'onAction' | 'onRequest' | 'onCancelRequest' | 'onRequestComplete'> & {
  state: AppearanceShellState;
  visible: boolean;
};
type Pending = { request: AppearanceBridgeRequest; abort: AbortController; owner: ChannelState;
  conversation?: ReturnType<typeof appearanceConversation>;
};

function sameConversation(job: Pending, state: AppearanceShellState) {
  if (!job.conversation) return true;
  const { chatId, viewId } = appearanceConversation(state);
  return job.conversation.chatId === chatId && job.conversation.viewId === viewId;
}

export function createWidgetWorkspaceBridge(current: () => ChannelState, emit: (channel: string, value: unknown) => void) {
  const pending = new Map<string, Pending>();
  const reply = (requestId: string, result?: unknown, error?: string) =>
    emit('appearance-shell:result', { requestId, result, error });
  let period = 0, count = 0;
  const withinRate = () => {
    if (Date.now() - period >= 1000) { period = Date.now(); count = 0; }
    return ++count <= 60;
  };
  function cancel(id: string) {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    job.abort.abort();
    if (job.request.method === 'settings') job.owner.onCancelRequest?.(job.request.requestId);
  }
  function refresh() {
    const { state, visible } = current();
    for (const [id, job] of pending) {
      if (sameConversation(job, state) && canReadAppearanceRequest(state, job.request) && (visible || job.owner.retainOperations ||
          (job.request.method !== 'ai' && job.request.method !== 'service'))) continue;
      cancel(id);
      const code = job.request.method === 'ai' ? 'ai_canceled' : job.request.method === 'service'
        ? 'runtime_canceled' : job.request.method === 'settings' ? 'settings_scope_changed' : 'attachment_scope_changed';
      reply(id, undefined, code);
    }
  }
  async function run(value: unknown) {
    const owner = current(), request = parseAppearanceBridgeRequest(value);
    if (!request) {
      const bad = value as Partial<AppearanceBridgeRequest> | null;
      if (typeof bad?.requestId === 'string') reply(bad.requestId, undefined,
        bad.method === 'ai' ? 'ai_invalid_request' : bad.method === 'settings' ? 'settings_bad_request'
          : bad.method === 'service' ? 'runtime_bad_params' : 'attachment_request_unavailable');
      return;
    }
    const id = request.requestId;
    if (!canReadAppearanceRequest(owner.state, request) || pending.has(id) || pending.size >= 4 ||
        (request.method === 'service' || request.method === 'ai') && !owner.visible ||
        request.method === 'settings' && (!canRequestSettings(owner.state.settings, request) || !withinRate())) {
      reply(id, undefined, request.method === 'ai' ? 'ai_unavailable' : request.method === 'service'
        ? 'runtime_unavailable' : request.method === 'settings' ? 'settings_request_unavailable' : 'attachment_request_unavailable');
      return;
    }
    const chat = request.method === 'service' && request.context === 'chat' ? appearanceConversation(owner.state) : undefined;
    if (chat?.chatId === null) {
      reply(id, undefined, 'runtime_chat_scope_unavailable');
      return;
    }
    // A legacy widget may omit context. Settings request IDs must be unique in the shared controller.
    let hostRequest = request;
    if (request.method === 'service' && request.context === undefined) hostRequest = { ...request, context: 'account' };
    if (request.method === 'settings') hostRequest = { ...request, requestId: crypto.randomUUID() };
    const abort = new AbortController();
    const job = { request: hostRequest, abort, owner, conversation: chat };
    pending.set(id, job);
    const active = () => {
      if (!abort.signal.aborted) refresh();
      return !abort.signal.aborted;
    };
    try {
      const result = await owner.onRequest(hostRequest, { signal: abort.signal, onProgress: event => {
        if (active()) emit('appearance-shell:progress', { requestId: id, event });
      } });
      if (active()) reply(id, result);
    } catch (reason) {
      if (active()) reply(id, undefined, String(reason instanceof Error ? reason.message : reason).slice(0, 500));
    } finally {
      if (pending.get(id)?.abort === abort) pending.delete(id);
      if (request.method === 'settings' && !abort.signal.aborted) owner.onRequestComplete?.(hostRequest);
    }
  }
  return {
    send(channel: string, value: unknown) {
      if (channel === 'appearance-shell:request') { void run(value); return true; }
      if (channel === 'appearance-shell:cancel-request') { if (typeof value === 'string') cancel(value); return true; }
      if (channel !== 'appearance-shell:action' && channel !== 'appearance-shell:paste') return false;
      const action = channel === 'appearance-shell:paste' ? parseAppearancePaste(value) : parseAppearanceShellAction(value);
      const { state, visible, onAction } = current();
      if (action && visible && withinRate() && canRunAppearanceAction(state, action) &&
          (action.type !== 'openChat' || state.chats.some(chat => chat.id === action.id)) &&
          (action.type !== 'loadMore' || state.sections.some(section => section.folderId === action.folderId && section.hasMore && !section.loading)) &&
          action.type !== 'confirmationPresentation' && action.type !== 'notificationPresentation') onAction(action);
      return true;
    },
    refresh,
    dispose() { for (const id of pending.keys()) cancel(id); },
  };
}
