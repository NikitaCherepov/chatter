/** Tool names come from Chatter's live catalog, never a second static allowlist. */
export type RuntimeOperation = string;
export type RuntimeServiceContext = 'account' | 'chat';
export type RuntimeToolDefinition = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};
export type RuntimeRequest = {
  method: 'service';
  requestId: string;
  scopeId: string;
  context?: RuntimeServiceContext;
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
    (raw.context !== undefined && raw.context !== 'account' && raw.context !== 'chat') ||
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
    ...(raw.context === undefined ? {} : { context: raw.context }),
    operation: raw.operation,
    params: raw.params,
  };
}

export type RuntimeResourceEvent =
  | { type: 'connected' }
  | { type: 'resource_changed'; operation: RuntimeOperation; params: Record<string, unknown> };

export function parseRuntimeResourceEvent(raw: unknown): RuntimeResourceEvent | null {
  if ((raw as { type?: unknown } | null)?.type === 'connected') return { type: 'connected' };
  const value = raw as Partial<Extract<RuntimeResourceEvent, { type: 'resource_changed' }>> | null;
  if (value?.type !== 'resource_changed' || typeof value.operation !== 'string'
    || !/^[a-zA-Z0-9_.-]{1,128}$/.test(value.operation) || !value.params
    || typeof value.params !== 'object' || Array.isArray(value.params)) return null;
  try {
    if (JSON.stringify(value.params).length > 8192) return null;
  } catch {
    return null;
  }
  return { type: 'resource_changed', operation: value.operation, params: value.params };
}

export function matchesRuntimeResource(event: RuntimeResourceEvent, operation: RuntimeOperation, params: Record<string, unknown>) {
  if (event.type === 'connected') return true;
  if (event.operation !== operation) return false;
  function equal(left: unknown, right: unknown, depth: number): boolean {
    if (left === right) return true;
    if (depth > 32 || !left || !right || typeof left !== 'object' || typeof right !== 'object'
      || Array.isArray(left) !== Array.isArray(right)) return false;
    const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length
      && keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && equal(a[key], b[key], depth + 1));
  }
  return Object.entries(event.params).every(([key, value]) =>
    Object.prototype.hasOwnProperty.call(params, key) && equal(value, params[key], 0));
}
