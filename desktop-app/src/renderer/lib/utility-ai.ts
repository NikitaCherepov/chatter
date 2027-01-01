import { apiFetchResponse, trackDesktopOperation } from './api';
import { readAiStream } from './theme-ai-stream';
export type GenerationEvent = { type: 'text' | 'reasoning' | 'status'; text: string };
export type GenerationOptions = {
  signal: AbortSignal;
  onProgress: (event: GenerationEvent) => void;
  scopeCurrent?: () => boolean;
};
export function generateUtility<T>(path: string, body: unknown, options?: GenerationOptions) {
  return trackDesktopOperation(requestUtility<T>(path, body, options));
}

async function requestUtility<T>(
  path: string,
  body: unknown,
  options?: GenerationOptions,
): Promise<T> {
  const response = await apiFetchResponse(path, {
    method: 'POST',
    body: JSON.stringify(body),
    signal: options?.signal,
    ...(options ? { headers: { Accept: 'text/event-stream' } } : {}),
  }, options?.scopeCurrent);
  if (!options || !response.headers.get('content-type')?.includes('text/event-stream'))
    return response.json();
  if (!response.body) throw new Error('ai_stream_interrupted');
  return readAiStream<T>(response.body, options.onProgress, options.signal);
}
