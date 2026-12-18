import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const store = require('../src/interactive/chat-store.ts');
const source = fs.readFileSync(new URL('../src/interactive/chat-sdk.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('chat-sdk.ts', source, ts.ScriptTarget.Latest, true);
const functions = ['chatIdentity', 'messageOwner', 'useMessage'].map(name =>
  ast.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(ast));
const messageAt = ast.statements.find((node: any) => ts.isVariableStatement(node)
  && node.declarationList.declarations.some((decl: any) => decl.name.getText(ast) === 'messageAt')).getText(ast);
let state: any = { labels: { speak: 'Speak', regenerateSpeech: 'Regenerate speech' }, scopeId: 'owner', conversation: { chatId: 1 }, messages: [{ id: 7, variantIndex: 0, variantCount: 1,
  content: 'Hello', reasoningContent: '', workLog: [], hasSpeech: true, actions: ['speak', 'regenerateSpeech'], images: [], attachments: [] }] };
store.updateChatState(state);
const calls: number[] = [];
const context: any = { exports: {}, messageIndexes: new WeakMap(),
  useChatterState: ({ select }: any) => select(state),
  chatScope: store.chatScope, chatCurrent: store.chatCurrent, chatSnapshot: store.chatSnapshot,
  actionLabels: { speak: 'speak', regenerateSpeech: 'regenerateSpeech' },
  bridge: () => ({ regenerateSpeech: (id: number) => { calls.push(id); return true; } }),
};
vm.createContext(context);
vm.runInContext(ts.transpileModule([messageAt, ...functions].join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, context);
const message = context.exports.useMessage(7);
assert.equal(message.hasSpeech, true);
assert.equal(context.exports.useMessage(999).hasSpeech, false);
assert.equal(message.can('regenerateSpeech'), true);
assert.equal(message.regenerateSpeech(), true);
assert.deepEqual(calls, [7]);
state = { ...state, messages: [{ ...state.messages[0], actions: ['speak'] }] };
store.updateChatState(state);
assert.equal(message.regenerateSpeech(), false, 'unavailable regeneration must not invoke the host');
assert.equal(context.exports.useMessage(7).hasSpeech, true, 'saved speech remains visible when regeneration is unavailable');
state = { ...state, speech: { messageId: 7, status: 'playing' } }; store.updateChatState(state);
assert.equal(context.exports.useMessage(7).hasSpeech, true, 'playback does not clear saved speech');
state = { ...state, messages: [{ ...state.messages[0], hasSpeech: false }] }; store.updateChatState(state);
assert.equal(context.exports.useMessage(7).hasSpeech, false, 'a variant without audio reports no recording');
state = { ...state, messages: [{ ...state.messages[0], actions: ['regenerateSpeech'], variantIndex: 1 }] };
store.updateChatState(state);
assert.equal(message.regenerateSpeech(), false, 'a stale callback cannot regenerate a different variant');
const latest = context.exports.useMessage(7);
state = { ...state, scopeId: 'another-owner' }; store.updateChatState(state);
assert.equal(latest.regenerateSpeech(), false, 'account changes invalidate old message callbacks');
assert.deepEqual(calls, [7]);
console.log('Speech SDK shortcut: forwarding, availability, variant and account isolation passed');
