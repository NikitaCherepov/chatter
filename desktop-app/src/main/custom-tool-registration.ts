import { createHash } from 'node:crypto';

export type CustomToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown> & { type: 'object' };
};
export type CustomToolRegistration = { registrationId: string; definitions: CustomToolDefinition[] };
export type CustomToolSource = {
  key: string;
  registration: CustomToolRegistration;
  call: (name: string, args: Record<string, unknown>) => Promise<unknown>;
};

export function boundedCustomToolJson(value: unknown): boolean {
  try {
    const json = JSON.stringify(value);
    return typeof json === 'string' && json.length <= 64000;
  } catch {
    return false;
  }
}

export function parseCustomToolRegistration(raw: unknown): CustomToolRegistration | null {
  const value = raw as Partial<CustomToolRegistration> | null;
  if (!value || typeof value.registrationId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(value.registrationId)
    || !Array.isArray(value.definitions) || value.definitions.length > 64
    || !boundedCustomToolJson(value.definitions))
    return null;
  const definitions = value.definitions;
  if (!definitions.every(tool => tool && typeof tool.name === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(tool.name)
    && typeof tool.description === 'string' && tool.description.length <= 2000
    && tool.parameters?.type === 'object')
    || new Set(definitions.map(tool => tool.name)).size !== definitions.length)
    return null;
  return { registrationId: value.registrationId, definitions: definitions.map(({ name, description, parameters }) => ({ name, description, parameters })) };
}

/** A discovery response holds a stable, ordered list of live tool sources for exactly one chat. */
export async function dispatchCustomTool(sources: CustomToolSource[], chatId: number, raw: unknown) {
  const request = raw as { action?: string; registrationId?: string; name?: string; args?: Record<string, unknown> };
  if (!request || typeof request !== 'object') throw Error('theme_tool_invalid_request');
  const registry = new Map<string, { tool: CustomToolDefinition; source: CustomToolSource }>();
  for (const source of sources) {
    for (const tool of source.registration.definitions) {
      if (!registry.has(tool.name) && registry.size < 64)
        registry.set(tool.name, { tool, source });
    }
  }
  if (request.action === 'count') return registry.size;
  if (!registry.size) throw Error('theme_tools_unavailable');
  const registrationId = createHash('sha256').update(JSON.stringify([
    chatId,
    [...registry.values()].map(({ tool, source }) => [tool.name, source.key, source.registration.registrationId]),
  ])).digest('hex');
  if (request.action === 'list') return { registrationId, tools: [...registry.values()].map(({ tool }) => tool) };
  const selected = registry.get(request.name ?? '');
  const args = request.args;
  if (request.action !== 'call' || request.registrationId !== registrationId || !selected)
    throw Error('theme_tool_unavailable');
  if (!args || typeof args !== 'object' || Array.isArray(args) || !boundedCustomToolJson(args))
    throw Error('theme_tool_invalid_arguments');
  return selected.source.call(selected.tool.name, args);
}

