import { apiFetch } from './api';
import type { RuntimeRequest } from '../../main/runtime-services-types';
/** Chat context is supplied by the host, never inferred from global activeChatId. */
export async function executeRuntimeService(
  request: RuntimeRequest,
  signal: AbortSignal,
  context: { chatId?: number } = {},
) {
  signal.throwIfAborted();
  return apiFetch('/api/v1/runtime/invoke', {
    method: 'POST',
    body: JSON.stringify({
      operation: request.operation,
      params: request.params,
      chatId: context.chatId,
    }),
    signal,
  });
}
