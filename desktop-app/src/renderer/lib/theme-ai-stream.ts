import type { ThemeAiEvent, ThemeAgentResult } from '../../main/theme-ai-types';

/** Consume SSE without retrying a generation that may already have been billed. */
export async function readAiStream<T>(
  body: ReadableStream<Uint8Array>,
  onProgress: (event: ThemeAiEvent) => void,
  signal: AbortSignal,
): Promise<T> {
  const reader = body.getReader(),
    decoder = new TextDecoder();
  let buffer = '',
    data: string[] = [];
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  function line(value: string): T | undefined {
    if (value.startsWith('data:')) data.push(value.slice(5).trimStart());
    if (value !== '' || !data.length) return;
    const event = JSON.parse(data.join('\n'));
    data = [];
    if (event.type === 'error') throw new Error(String(event.error ?? 'ai_failed'));
    if (event.type === 'done') {
      const r = event.result;
      if (!r || typeof r !== 'object') throw new Error('ai_invalid_response');
      return r as T;
    }
    if (['text', 'reasoning', 'status'].includes(event.type) && typeof event.text === 'string')
      onProgress(event);
  }
  try {
    signal.throwIfAborted();
    while (true) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      if (buffer.length > 4 * 1024 * 1024) throw new Error('ai_result_too_large');
      let next: number;
      while ((next = buffer.indexOf('\n')) >= 0) {
        const value = buffer.slice(0, next).replace(/\r$/, '');
        buffer = buffer.slice(next + 1);
        const result = line(value);
        if (result) return result;
      }
      if (chunk.done) {
        if (buffer) line(buffer.replace(/\r$/, ''));
        const result = line('');
        if (result) return result;
        throw new Error('ai_stream_interrupted');
      }
    }
  } finally {
    signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function readThemeAgentStream(
  body: ReadableStream<Uint8Array>,
  onProgress: (event: ThemeAiEvent) => void,
  signal: AbortSignal,
): Promise<ThemeAgentResult> {
  const result = await readAiStream<ThemeAgentResult>(body, onProgress, signal);
  if (typeof result.text !== 'string' || typeof result.aborted !== 'boolean')
    throw new Error('ai_invalid_response');
  return result;
}
