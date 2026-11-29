import { apiFetch, apiFetchResponse } from './api';
import { readThemeAgentStream } from './theme-ai-stream';
import type {
  ThemeAiRequest,
  ThemeRequestContext,
  ThemeGeneratedImage,
} from '../../main/theme-ai-types';

export async function executeThemeAi(request: ThemeAiRequest, context: ThemeRequestContext) {
  const options = { method: 'POST', body: JSON.stringify(request.params), signal: context.signal };
  if(request.operation==='runDecision')return apiFetch<import('../../main/theme-ai-types').ThemeDecisionResult>('/api/v1/ai/decision',options);
  if (request.operation === 'generateImage') {
    context.onProgress({ type: 'status', text: 'generating' });
    const image = await apiFetch<ThemeGeneratedImage>('/api/v1/ai/generate-image', options);
    context.signal.throwIfAborted();
    return image;
  }
  const response = await apiFetchResponse('/api/v1/ai/run-agent', options);
  if (!response.body) throw new Error('ai_stream_unavailable');
  return readThemeAgentStream(response.body, context.onProgress, context.signal);
}
