import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { ChatPageMessage } from '../src/renderer/lib/chat-message-events';
const { applyMessageChange }: typeof import('../src/renderer/lib/chat-message-events') =
  createRequire(import.meta.url)('../src/renderer/lib/chat-message-events.ts');

function view(id: string, tempId: number, text: string) {
  let messages: ChatPageMessage[] = [{ id: tempId, role: 'user', content: text, created_at: 1 }];
  const pending = new Map([[10, tempId]]);
  const apply = (event: Parameters<typeof applyMessageChange>[0]) => applyMessageChange(event, {
    viewId: id, userId: 7, pending, variantSwitchBusy: false,
    setMessages: update => { messages = update(messages); },
  });
  return { apply, read: () => messages, pending };
}

const left = view('left', -1, 'Left'),
  right = view('right', -2, 'Right');
const first = {
  type: 'chat_user_message_saved' as const,
  chat_id: 10,
  message_id: 101,
  view_id: 'left',
  text: 'Left',
  sender_user_id: 7,
};
for (const target of [left, right]) target.apply(first);
assert.equal(left.read().find((message) => message.id === 101).content, 'Left');
assert(right.read().some((message) => message.id === -2));
assert.equal(
  right.pending.get(10),
  -2,
  'another view acknowledgement must not consume local pending input',
);
const second = { ...first, message_id: 102, view_id: 'right', text: 'Right' };
for (const target of [left, right]) target.apply(second);
for (const target of [left, right]) {
  assert.equal(target.read().length, 2);
  assert.equal(target.read().find((message) => message.id === 102).content, 'Right');
  target.apply({
    type: 'room_user_message',
    chat_id: 10,
    message_id: 101,
    view_id: 'left',
    sender_user_id: 7,
    text: 'Left',
  });
  assert.equal(target.read().length, 2, 'room broadcast and acknowledgement are idempotent');
  target.apply({
    type: 'room_message_edited',
    chat_id: 10,
    message_id: 101,
    initiator_user_id: 7,
    content: 'Edited',
  });
  assert.equal(target.read().find((message) => message.id === 101).content, 'Edited');
  target.apply({
    type: 'room_message_deleted',
    chat_id: 10,
    message_id: 102,
    initiator_user_id: 7,
  });
  assert.equal(target.read().length, 1, 'another own view sees deletion too');
}
console.log(
  'PASS: simultaneous same-chat view acknowledgements, own broadcasts, edit/delete synchronization and duplicate protection',
);
