import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SubagentTraceEntry } from '../src/services/subagents/types.js';

process.env.API_DB_PATH = join(mkdtempSync(join(tmpdir(), 'chatter-trace-')), 'test.sqlite');
process.env.ENCRYPTION_KEY = 'test-chat-subagent-trace';
const chats = await import('../src/services/chats.js');
const owner = chats.createOrUpdateUserForApiRegistration('Trace owner');
const otherUser = chats.createOrUpdateUserForApiRegistration('Other account');
const chat = chats.ensureActiveChat(owner);
const trace = (id: string, answer: string): SubagentTraceEntry => ({
  tool_call_id: id,
  subagent_id: 'worker-' + id,
  task: 'Identical task',
  system_prompt: '',
  tools: [],
  tools_used: [],
  answer,
  summary: answer,
  iterations: [],
});

const original = await chats.appendChatMessage(owner, chat, 'assistant', 'Original', null, null, null, null, null,
  null, JSON.stringify([trace('one', ''), trace('two', 'Other result')]));
await chats.appendChatMessage(owner, chat, 'assistant', 'Regenerated', null, null, null, null, null,
  null, null, { regenerateMessageId: original });
assert.equal(chats.updateChatSubagentTrace(otherUser, chat, original, 0, trace('one', 'Unauthorized')), false);
assert.equal(chats.updateChatSubagentTrace(owner, chat, original, 0, trace('one', 'Late result')), true);
assert.equal(chats.getChatMessages(owner, chat)[0].subagents, null);
const originalVariant = chats.getChatMessageVariants(owner, chat, original).find(item => item.variant_index === 0);
assert.equal(originalVariant?.subagents?.find(item => item.tool_call_id === 'one')?.answer, 'Late result');
assert.equal(originalVariant?.subagents?.find(item => item.tool_call_id === 'two')?.answer, 'Other result');
assert.equal(chats.activateChatMessageVariant(owner, chat, original, 0).ok, true);
assert.equal(chats.getChatMessages(owner, chat)[0].subagents?.find(item => item.tool_call_id === 'one')?.answer, 'Late result');
console.log('PASS: late traces stay with the exact tool call and saved assistant variant');
