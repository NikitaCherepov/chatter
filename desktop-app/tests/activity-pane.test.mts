import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { actionsFor, currentAction, nextWork, sameReply } = require('../src/renderer/lib/activity-pane.ts');
const { RoomStreamState } = require('../src/renderer/lib/room-stream-state.ts');

test('only observed room work changes notify, including buffered tools released by a token', () => {
  const streams = new RoomStreamState({ read: () => undefined });
  const updates: any[] = [];
  const off = streams.watchWork(5, (event: any) => updates.push(nextWork(updates.at(-1), streams.snapshot(5), event)));
  const base = { stream_id: 'a', chat_id: 5 };
  streams.track({ ...base, type: 'chat_agent_start', chat_id: 7 });
  streams.track({ ...base, type: 'chat_agent_start' });
  streams.track({ ...base, type: 'chat_agent_reasoning', sequence: 1, text: 'thinking' });
  const call = { name: 'execute_pc_command', arguments: {}, id: 'tool', running: true };
  streams.track({ ...base, type: 'chat_tool_status', sequence: 3, call });
  assert.equal(updates.length, 1);
  streams.track({ ...base, type: 'chat_agent_token', sequence: 2, text: 'x' });
  assert.equal(currentAction(actionsFor(updates.at(-1))).call.running, true);
  streams.track({ ...base, type: 'chat_agent_error', error: 'interrupted' });
  assert.equal(currentAction(actionsFor(updates.at(-1))).call.running, false);
  off();
  streams.track({ ...base, type: 'chat_agent_start' });
  assert.equal(updates.length, 3);
});

test('a pinned call can follow completion but not a new stream or another variant', () => {
  const live = { live: true, streamId: 'original' };
  const done = nextWork(live, null, { type: 'chat_agent_done', result: { message_id: 8, variant_index: 1 } });
  assert.ok(sameReply(live, done));
  assert.ok(sameReply(done, { messageId: 8, variant: 1 }));
  assert.ok(!sameReply(done, { messageId: 8, variant: 2 }));
  assert.ok(!sameReply(done, { streamId: 'different' }));
});

test('a background agent stays attached to its own call after the reply finishes', () => {
  const call = { id: 'a', name: 'spawn_subagent', arguments: { task: 'example' } };
  const done = nextWork({ live: true, streamId: 's' }, null, { type: 'chat_agent_done',
    result: { message_id: 8, tool_calls: [call, { name: 'set_avatar_mood' }] } });
  const trace = { tool_call_id: 'a', task: 'example', background_status: 'completed', answer: 'ok' };
  const event = { type: 'chat_subagent_trace', message_id: 7, trace };
  assert.equal(nextWork(done, null, event), done);
  assert.equal(nextWork(done, null, { ...event, message_id: 8, variant_index: 1 }), done);
  const updated = nextWork(done, null, { ...event, message_id: 8 });
  const actions = actionsFor(updated);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].trace.answer, 'ok');
});
