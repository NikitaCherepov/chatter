import { apiFetch, apiFetchResponse, trackDesktopOperation } from './api';
import { readThemeAgentStream } from './theme-ai-stream';
import type {
  ThemeAiRequest,
  ThemeRequestContext,
  ThemeGeneratedImage,
} from '../../main/theme-ai-types';

export async function executeThemeAi(request: ThemeAiRequest, context: ThemeRequestContext) {
  const persistent = request.operation === 'agentSession' ||
    (request.operation === 'runAgent' && request.params.sessionId !== undefined);
  if (persistent && !context.themeId) throw Error('ai_session_unavailable');
  const body = persistent
    ? { ...request.params, sessionScope: context.themeId, sessionVersion: 1 }
    : request.params;
  const options = { method: 'POST', body: JSON.stringify(body), signal: context.signal };
  if (request.operation === 'agentSession') return apiFetch('/api/v1/ai/session', options);
  if(request.operation==='runDecision')return apiFetch<import('../../main/theme-ai-types').ThemeDecisionResult>('/api/v1/ai/decision',options);
  if (request.operation === 'generateImage') {
    context.onProgress({ type: 'status', text: 'generating' });
    const image = await apiFetch<ThemeGeneratedImage>('/api/v1/ai/generate-image', options);
    context.signal.throwIfAborted();
    return image;
  }
  return trackDesktopOperation(runAgent(options, context, persistent));
}

async function runAgent(options: RequestInit, context: ThemeRequestContext, persistent: boolean) {
  const response = await apiFetchResponse('/api/v1/ai/run-agent', options);
  if (!response.body) throw new Error('ai_stream_unavailable');
  const result = await readThemeAgentStream(response.body, context.onProgress, context.signal);
  if (persistent && !result.aborted && !result.session) throw Error('ai_session_unsupported');
  return result;
}
