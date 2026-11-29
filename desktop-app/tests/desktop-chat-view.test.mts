import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DesktopChatView } = require('../src/renderer/lib/desktop-chat-view.ts');
const saved = new Map<string, string>(),
  storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      saved.set(key, value);
    },
  };
const left = new DesktopChatView('account-a', 'left', storage),
  right = new DesktopChatView('account-a', 'right', storage);
left.initialize(1);
right.initialize(2);
const leftDraft = left.value('1:input', () => ''),
  rightDraft = right.value('2:input', () => '');
leftDraft.set('Left draft');
rightDraft.set('Right draft');
const work = left.capture();
left.select(3);
assert.equal(work.chatId, 1, 'an operation captures its original target');
assert.equal(work.current(), true, 'navigation does not invalidate a submitted operation');
leftDraft.set((previous) => previous + ' uploaded');
assert.equal(rightDraft.read(), 'Right draft');
assert.equal(left.value('3:input', () => '').read(), '');
assert.equal(left.value('1:input', () => '').read(), 'Left draft uploaded');
assert.equal(right.getSnapshot().chatId, 2, 'one view never selects another view chat');
assert.equal(new DesktopChatView('account-a', 'left', storage).getSnapshot().chatId, 3);
assert.equal(
  new DesktopChatView('account-b', 'left', storage).getSnapshot().initialized,
  false,
  'accounts do not share navigation',
);
left.select(null);
left.initialize(9);
assert.equal(
  left.getSnapshot().chatId,
  null,
  'an explicit empty/home view is never replaced by list refresh',
);
let cleaned = 0;
left.value(
  'file',
  () => ({ name: 'draft' }),
  () => {
    cleaned++;
  },
);
left.dispose();
left.activate();
await Promise.resolve();
assert.equal(cleaned, 0, 'StrictMode remount preserves live draft atoms');
assert.equal(left.select(1), true);
left.dispose();
await Promise.resolve();
assert.equal(cleaned, 1);
assert.equal(work.current(), false);
assert.equal(left.select(9), false, 'disposed account/view callbacks cannot write');
assert.equal(right.getSnapshot().chatId, 2);
const malformed = new DesktopChatView('bad', 'main', {
  getItem: () => '{bad',
  setItem: () => {
    throw Error('unavailable');
  },
});
malformed.initialize(4);
assert.equal(malformed.getSnapshot().chatId, 4);
console.log(
  'PASS: independent desktop view selection/storage, per-chat draft atoms, captured async targets, account isolation and StrictMode lifecycle',
);

const bounded = new DesktopChatView('account', 'transient', storage);
bounded.select(1);
const oldHistory = bounded.value('history:1', () => ['old'], undefined, { chatId: 1 });
const draft = bounded.value('draft:1', () => 'keep', undefined, { chatId: 1, retain: true });
bounded.select(2);
oldHistory.set(['late']);
assert.deepEqual(oldHistory.read(), ['old']);
assert.equal(
  bounded.value('history:1', () => ['fresh'], undefined, { chatId: 1 }).read()[0],
  'fresh',
  'inactive transient data is evicted; canonical history remains in the existing shared cache',
);
assert.equal(draft.read(), 'keep');

const focusLeft = new DesktopChatView('account', 'focus-left'),
  focusRight = new DesktopChatView('account', 'focus-right');
focusLeft.activate();
focusRight.activate();
focusLeft.focus();
assert(focusLeft.isFocused());
assert.equal(focusRight.isFocused(), false);
focusRight.focus();
focusLeft.select(88);
assert(focusRight.isFocused(), 'navigation never steals keyboard focus from another view');
focusRight.dispose();
assert(focusLeft.isFocused());
focusLeft.dispose();
await Promise.resolve();
