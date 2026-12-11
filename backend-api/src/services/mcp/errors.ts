import { wrapUntrustedContent } from '../web-reader.js';

import { redactSecrets as redactMcpErrorText } from '../redact-secrets.js';
export { redactMcpErrorText };

export function mcpErrorDiagnostic(text: string, secrets?: unknown[]) {
  const clean = redactMcpErrorText(text, secrets);
  if (!clean) return {};
  const limit = 2000;
  return {
    diagnostic: wrapUntrustedContent(clean.slice(0, limit)),
    ...(clean.length > limit || clean.endsWith('[diagnostic truncated]') ? { truncated: true } : {}),
  };
}

export function mcpErrorResult(error: unknown, fallback = 'mcp_request_failed') {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const known = /^(mcp_[a-z_]+)$/.exec(message)?.[1];
  if (known) return { error: known };
  return {
    error: /^(mcp_[a-z_]+)(?: \(\d+\))?(?:\r?\n|$)/.exec(message)?.[1] || fallback,
    ...mcpErrorDiagnostic(message),
  };
}
