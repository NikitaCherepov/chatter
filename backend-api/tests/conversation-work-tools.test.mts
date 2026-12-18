import assert from 'node:assert/strict';
const { getConversationWorkerTools } = await import('../src/services/tools/conversation-work.js');
const { backgroundSubagentControlTools, backgroundSubagentStatusTool } = await import('../src/services/tools/background-subagents.js');
import type { ToolDefinition } from '../src/services/tools/types.js';

const makeTool = (name: string): ToolDefinition => ({
  type: 'function',
  function: { name, description: '', parameters: { type: 'object', properties: {} } },
});

assert.deepEqual(backgroundSubagentControlTools.map(tool => tool.function.name), [
  'clarify_subagent',
  'cancel_subagent',
]);

const ordinaryChatTools = ['search_web', 'read_file', 'send_email'].map(makeTool);
const workerTools = getConversationWorkerTools([
  ...ordinaryChatTools,
  ...backgroundSubagentControlTools,
  backgroundSubagentStatusTool,
  ...['spawn_subagent', 'invoke_subagent', 'escalate_to_pro', 'finish_task', 'attach_file_to_response'].map(makeTool),
]);
assert.deepEqual(workerTools, ordinaryChatTools);
assert.deepEqual(getConversationWorkerTools([]), []);
console.log('conversation work tool policy: ok');
