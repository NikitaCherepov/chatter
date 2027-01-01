import { onPc, MAIN_CHAT_MAX_OUTPUT_TOKENS, getModelsCatalog, resolveManualModel, runCompletion, ensureUtilityAiQuota, chargeUtilityAiCompletion, type ModelSettings } from './ai.js';
import { getUserById } from './chats.js';
import { withModelActor } from './model-access.js';
import { withChatGptActor } from './chatgpt-connections.js';
import { nativeDecision } from './decision-settings.js';
import { runDecision } from './decision-runner.js';
import { decisionId, registerModelExecutor } from './model-link.js';
import { isContextOverflow } from './context-compaction.js';

function actorFor(userId: number) {
  const user = getUserById(userId);
  if (!user || (user.status !== 'approved' && user.is_admin !== 1)) return;
  return { userId, isAdmin: user.is_admin === 1 || user.role === 'admin' };
}

// Accept a single prepared turn. Never accept provider URLs, credentials, actor
// overrides, tool execution requests or a second link from the other instance.
registerModelExecutor({
  decision: userId => actorFor(userId) ? nativeDecision() : undefined,
  catalog(userId) {
    const actor = actorFor(userId);
    return actor ? getModelsCatalog(actor.isAdmin, userId) : [];
  },
  async run(userId, id, request, signal, emit) {
    const actor = actorFor(userId);
    if (!actor) throw Error('model_access_denied');
    if (id === decisionId) {
      if (request?.model !== nativeDecision()) throw Error('model_link_unavailable');
      return runDecision({ userId, purpose: 'linked', input: request.input, questions: request.questions, signal },
        { nativeOnly: true });
    }
    return withModelActor(actor, () => withChatGptActor(actor.isAdmin, async () => {
      const model = resolveManualModel(id, actor.isAdmin, actor.userId);
      if (!model) throw Error('model_access_denied');
      const body = request?.body;
      if (!Array.isArray(body?.messages) || !body.messages.length ||
          !body.messages.every((m: any) => ['developer','system','user','assistant','tool','function'].includes(m?.role)) ||
          (body.tools != null && (!model.supportsTools || !Array.isArray(body.tools))) ||
          !Number.isSafeInteger(body.max_tokens) || body.max_tokens <= 0 ||
          (request.level != null && !['none','minimal','low','medium','high','xhigh','auto'].includes(request.level))) {
        throw Error('model_link_failed');
      }
      const payload = {
        messages: body.messages, max_tokens: Math.min(MAIN_CHAT_MAX_OUTPUT_TOKENS, body.max_tokens),
        ...(body.tools?.length ? { tools: body.tools, tool_choice: 'auto' } : {}),
        thinking: { type: body.thinking?.type === 'disabled' ? 'disabled' : 'enabled' }, clear_thinking: false,
      };
      const settings: ModelSettings = {};
      for (const key of ['temperature','top_p','top_k','frequency_penalty','presence_penalty','repetition_penalty','max_tokens'] as const) {
        const value = request.settings?.[key];
        if (Number.isFinite(value)) settings[key] = key === 'max_tokens' ? Math.min(payload.max_tokens, value) : value;
      }
      signal.throwIfAborted();
      ensureUtilityAiQuota(userId, id, 'pro');
      try {
        const result = await runCompletion('pro', payload, { ...model, allowAutoFallback: false }, signal,
          request.level, request.settings ? settings : null, request.stream ? {
            chatSession: typeof request.session === 'string' && typeof request.origin === 'string'
              ? ['link', userId, request.origin.slice(0, 36), request.session.slice(0, 128)].join(':') : undefined,
            onToken: text => emit({ text }), onReasoningToken: reasoning => emit({ reasoning }),
          } : undefined);
        if (!onPc) chargeUtilityAiCompletion({ userId, preferredModelId: id, route: 'manual' }, result);
        const { choices, usage } = result.response;
        return { choices, usage };
      } catch (error) {
        if (isContextOverflow(error)) throw Error('context_length_exceeded');
        throw error;
      }
    }));
  },
});
