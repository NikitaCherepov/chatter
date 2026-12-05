import type { DecisionSettings } from './decision-settings.js';
import type { DecisionQuestion } from './decision-runner.js';

/** Wire protocols only: callers always use named questions and P(yes). */
export function buildDecisionRequest(settings: DecisionSettings, secret: string, input: unknown, questions: DecisionQuestion[]) {
  const root = settings.baseUrl.replace(/\/+$/, '');
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  const openai = settings.provider === 'celeris' || (settings.provider === 'custom' && settings.apiFormat === 'openai');
  const suffix = settings.provider === 'openrouter' ? '/decisions'
    : settings.provider === 'custom' && !openai ? '/systemone' : '/decisions';
  // OpenRouter accepts the normal /api/v1 base URL but serves Decisions under /api/alpha.
  const base = settings.provider === 'openrouter' ? root.replace(/\/v1$/, '/alpha') : root;
  const url = /\/(decisions|systemone)$/.test(base) ? base : base + suffix;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.provider === 'google') headers['x-goog-api-key'] = secret;
  else headers.Authorization = 'Bearer ' + secret;
  return {
    url, headers,
    body: {
      model: settings.model,
      ...(openai || settings.provider === 'google' ? { input: text } : { state: text }),
      questions: openai
        ? questions.map(q => ({ name: q.id, type: 'predicate', instructions: q.question }))
        : Object.fromEntries(questions.map(q => [q.id, { type: 'noul', instructions: q.question }])),
    },
  };
}

const tokenCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0;

export function parseDecisionResponse(settings: DecisionSettings, data: any, questions: DecisionQuestion[]) {
  const openai = settings.provider === 'celeris' || (settings.provider === 'custom' && settings.apiFormat === 'openai');
  const raw = data?.answers;
  if (openai
    ? !Array.isArray(raw) || raw.length !== questions.length || new Set(raw.map((a: any) => a?.name)).size !== raw.length
    : !raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== questions.length) {
    throw new Error('decision_invalid_response');
  }
  const answers = questions.map(q => {
    const answer = openai ? raw.find((a: any) => a?.name === q.id)
      : Object.prototype.hasOwnProperty.call(raw, q.id) ? raw[q.id] : undefined;
    const probability = openai ? answer?.probability : answer?.noul;
    if (answer?.type !== (openai ? 'predicate' : 'noul') || typeof probability !== 'number'
      || !Number.isFinite(probability) || probability < 0 || probability > 1) {
      throw new Error('decision_invalid_response');
    }
    return { id: q.id, probability };
  });
  return { answers, ...decisionUsage(settings, data) };
}

/** Usage is accounted even if the provider returns malformed decisions. */
export function decisionUsage(settings: DecisionSettings, data: any) {
  const usage = data?.usage;
  const inputTokens = tokenCount(settings.provider === 'google' ? usage?.total_input_tokens : usage?.input_tokens);
  const outputTokens = tokenCount(settings.provider === 'google' ? usage?.total_output_tokens : usage?.output_tokens);
  const cacheHitTokens = Math.min(inputTokens, tokenCount(usage?.input_tokens_details?.cached_tokens));
  const cost = usage?.cost;
  return {
    inputTokens, outputTokens, cacheHitTokens,
    actualCostUsd: settings.provider === 'openrouter' && typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : null,
  };
}
