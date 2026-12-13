import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const page = fs.readFileSync(
  new URL('../src/renderer/pages/ChatPage.tsx', import.meta.url),
  'utf8',
);
const start = page.indexOf("        case 'room_user_message': {"),
  end = page.indexOf("        case 'room_message_variant_changed': {", start);
assert(start > 0 && end > start);
const code = ts.transpileModule(
  'exports.apply=function(event){switch(event.type){' + page.slice(start, end) + '}}',
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText;
function view(id: string, tempId: number, text: string) {
  let messages: any[] = [{ id: tempId, role: 'user', content: text }];
  const pending = { current: new Map([[10, tempId]]) },
    exports: any = {};
  vm.runInNewContext(code, {
    exports,
    desktopView: { viewId: id },
    conversationRef: { current: null },
    user: { id: 7 },
    pendingUserMessageIdByChatRef: pending,
    setMessages: (fn: any) => {
      messages = fn(messages);
    },
  });
  return { apply: exports.apply, read: () => messages, pending };
}
const left = view('left', -1, 'Left'),
  right = view('right', -2, 'Right');
const first = {
  type: 'chat_user_message_saved',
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
  right.pending.current.get(10),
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
