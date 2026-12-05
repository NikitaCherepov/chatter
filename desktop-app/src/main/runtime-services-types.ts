/** Tool names come from Chatter's live catalog, never a second static allowlist. */
export type RuntimeOperation = string;
export type RuntimeToolDefinition = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};
export type RuntimeRequest = {
  method: 'service';
  requestId: string;
  scopeId: string;
  operation: RuntimeOperation;
  params: Record<string, unknown>;
};
export function parseRuntimeRequest(raw: any): RuntimeRequest | null {
  if (
    !raw ||
    raw.method !== 'service' ||
    typeof raw.requestId !== 'string' ||
    !/^[-a-zA-Z0-9_]{1,100}$/.test(raw.requestId) ||
    typeof raw.scopeId !== 'string' ||
    raw.scopeId.length > 500 ||
    typeof raw.operation !== 'string' ||
    !/^[a-zA-Z0-9_.-]{1,128}$/.test(raw.operation)
  )
    return null;
  if (!raw.params || typeof raw.params !== 'object' || Array.isArray(raw.params)) return null;
  try {
    if (JSON.stringify(raw.params).length > 65536) return null;
  } catch {
    return null;
  }
  return {
    method: 'service',
    requestId: raw.requestId,
    scopeId: raw.scopeId,
    operation: raw.operation,
    params: raw.params,
  };
}
