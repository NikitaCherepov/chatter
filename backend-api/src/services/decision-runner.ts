import { buildDecisionRequest, parseDecisionResponse, decisionUsage } from './decision-provider-adapter.js';
import { callLinked, decisionId } from './model-link.js';
import { decisionChoice, decisionRuntimeSettings, type DecisionSettings } from './decision-settings.js';
import { desktopModel } from './desktop-models.js';
import { modelApiKey } from './model-settings.js';
import { getUserById } from './chats.js';
import { checkQuota, chargeTokens } from './token-quota.js';
import { getPlanLimits } from './plan-limits.js';

export type DecisionQuestion = { id: string; question: string };
export type DecisionResult = {
  model: string;
  answers: Array<{ id: string; probability: number }>;
  inputTokens: number;
  outputTokens: number;
  elapsedMs: number;
  linked?: boolean;
};
/** One typed inference, independent of chat history, tool execution and approval policy. */
export async function runDecision(
  params: {
    userId?: number;
    ownerId?: number;
    purpose: string;
    input: unknown;
    questions: DecisionQuestion[];
    signal?: AbortSignal;
  },
  dependencies: { fetch?: typeof fetch; settings?: DecisionSettings; nativeOnly?: boolean } = {},
): Promise<DecisionResult> {
  const settings = decisionRuntimeSettings(dependencies.settings);
  const local = settings.source === 'local';
  const owner = params.ownerId ?? params.userId;
  if (
    !Array.isArray(params.questions) || !params.questions.length ||
    params.questions.length > 20 ||
    new Set(params.questions.map((q) => q?.id)).size !== params.questions.length ||
    params.questions.some(
      (q) => typeof q?.id !== 'string' || typeof q.question !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(q.id) || !q.question.trim() || q.question.length > 1000,
    )
  )
    throw new Error('decision_invalid_questions');
  const serialized = JSON.stringify(params.input);
  if (!serialized || serialized.length > 120000) throw new Error('decision_input_too_large');
  if (params.userId !== undefined) {
    const user = getUserById(params.userId);
    if (!user || (user.status !== 'approved' && user.is_admin !== 1))
      throw new Error('user_not_approved');
    if (owner !== undefined && !dependencies.nativeOnly && !dependencies.settings) {
      const peer = decisionChoice(owner).selected;
      if (peer) {
        const { input, questions } = params;
        const signal = AbortSignal.any([AbortSignal.timeout(32000), ...(params.signal ? [params.signal] : [])]);
        try {
          const result = await callLinked(owner, peer.instance, peer.account, decisionId,
            { model: peer.model, input, questions }, signal, () => {});
          signal.throwIfAborted();
          const current = decisionChoice(owner).selected;
          if (current?.id !== peer.id || current.model !== peer.model || result?.model !== peer.model ||
              ![result.inputTokens, result.outputTokens, result.elapsedMs].every(n => Number.isSafeInteger(n) && n >= 0) ||
              !Array.isArray(result.answers) || result.answers.length !== questions.length ||
              questions.some((q, i) => {
                const a = result.answers[i];
                return a?.id !== q.id || !Number.isFinite(a.probability) || a.probability < 0 || a.probability > 1;
              })) throw Error('decision_invalid_response');
          const { inputTokens, outputTokens, elapsedMs } = result;
          return { model: peer.model, inputTokens, outputTokens, elapsedMs, linked: true,
            answers: questions.map(({ id }, i) => ({ id, probability: result.answers[i].probability })) };
        } catch (error: any) {
          signal.throwIfAborted();
          // Only an explicit rejection before execution permits a second provider.
          if (error?.message !== 'model_link_unavailable') throw error;
        }
      }
    }
    if (!checkQuota(user.id, user.is_admin === 1, getPlanLimits(user.plan).billing_mode).ok)
      throw new Error('quota_exceeded');
  }
  const secret = local ? '' : modelApiKey(settings.apiKeyId);
  if (!settings.enabled || (!local && !secret)) throw new Error('decision_unavailable');
  const signal = AbortSignal.any([
    AbortSignal.timeout(settings.timeoutMs),
    ...(params.signal ? [params.signal] : []),
  ]);
  signal.throwIfAborted();
  const started = Date.now();
  const request = buildDecisionRequest(settings, secret ?? '', params.input, params.questions);
  let data: unknown;
  if (local) {
    data = await desktopModel('d3-edge', request.body, signal);
  } else {
    const response = await (dependencies.fetch ?? fetch)(request.url, {
      method: 'POST', signal, headers: request.headers, body: JSON.stringify(request.body),
    });
    if (!response.ok) throw new Error('decision_request_failed');
    data = await response.json();
  }
  const usage = decisionUsage(settings, data);
  const { inputTokens, outputTokens } = usage;
  if (params.userId !== undefined)
    chargeTokens({
      userId: params.userId,
      route: 'decision:' + params.purpose,
      modelId: 'decision:' + settings.model,
      modelName: settings.model,
      providerName: 'decision',
      promptTokens: inputTokens,
      completionTokens: outputTokens,
      totalTokens: inputTokens + outputTokens,
      cacheHitTokens: usage.cacheHitTokens,
      cacheMissTokens: inputTokens - usage.cacheHitTokens,
      reasoningTokens: 0,
      inputPricePerMillion: settings.inputPricePerMillion,
      outputPricePerMillion: settings.outputPricePerMillion,
      actualCostUsd: local ? 0 : usage.actualCostUsd,
      pricingSource: 'decision-settings',
    });
  const result = parseDecisionResponse(settings, data, params.questions);
  return {
    model: settings.model, inputTokens, outputTokens,
    elapsedMs: Date.now() - started, answers: result.answers,
  };
}
