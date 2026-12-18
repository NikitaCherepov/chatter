import type { ToolDefinition } from './types.js';

export const backgroundSubagentControlTools: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'clarify_subagent',
      description: 'Send a clarification or correction to a running background subagent.',
      parameters: {
        type: 'object',
        properties: {
          subagent_id: { type: 'string', description: 'Id returned by the invocation; required if multiple subagents are running.' },
          clarification: { type: 'string' },
        },
        required: ['clarification'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_subagent',
      description: 'Cancel a running background subagent at the user’s request.',
      parameters: {
        type: 'object',
        properties: { subagent_id: { type: 'string', description: 'Id returned by the invocation; required if multiple subagents are running.' } },
        additionalProperties: false,
      },
    },
  },
];

export const backgroundSubagentStatusTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'get_subagent_status',
    description: 'Get the current state or completed result of a background invocation by its id.',
    parameters: {
      type: 'object',
      properties: { subagent_id: { type: 'string' } },
      required: ['subagent_id'],
      additionalProperties: false,
    },
  },
};

export const subagentToolNames = new Set([
  'invoke_subagent', 'spawn_subagent', ...backgroundSubagentControlTools.map(tool => tool.function.name),
  backgroundSubagentStatusTool.function.name,
]);
