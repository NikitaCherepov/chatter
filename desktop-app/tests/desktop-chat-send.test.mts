import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const source = fs.readFileSync(new URL('../src/renderer/lib/api.ts', import.meta.url), 'utf8'),
  tree = ts.createSourceFile('api.ts', source, ts.ScriptTarget.Latest, true);
const node = tree.statements.find(
  (node: any) => ts.isFunctionDeclaration(node) && node.name?.text === 'sendChatTrigger',
);
const serializer = tree.statements.find(
  (node: any) => ts.isFunctionDeclaration(node) && node.name?.text === 'serializeChatTrigger',
);
const count = tree.statements.find((n: any) => ts.isFunctionDeclaration(n) && n.name?.text === 'countThemeTools');
assert(node && serializer && count);
let resolve: () => void = () => {},
  scope = true;
const pending = new Map(),
  sent: any[] = [],
  exports: any = {};
vm.runInNewContext(
  ts.transpileModule(count.getText(tree) + '\n' + serializer.getText(tree) + '\n' + node.getText(tree), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText,
  {
    exports,
    window: { electronAPI: { customThemeTool: ({ chatId }: any) => chatId === 1 ? 3 : 0 } },
    captureDesktopRequestScope: () => () => scope,
    pendingVariantActivations: pending,
    variantActivationKey: (id: number) => id,
    ws: {
      readyState: 1,
      send: (text: string) => {
        sent.push(JSON.parse(text));
      },
    },
    WebSocket: { OPEN: 1 },
    console,
  },
);
pending.set(
  1,
  new Promise<void>((done) => {
    resolve = done;
  }),
);
const request = { chatId: 1, viewId: 'left', text: 'Hello' };
const send = exports.sendChatTrigger(request);
request.chatId = 2;
resolve();
assert.equal(await send, true);
assert.equal(sent[0].chat_id, 1);
assert.equal(sent[0].theme_tool_count, 3);
assert.equal(sent[0].text, 'Hello');
assert.equal(sent[0].view_id, 'left');
assert.equal('conversation_mode' in sent[0], false);
pending.set(
  2,
  new Promise<void>((done) => {
    resolve = done;
  }),
);
const old = exports.sendChatTrigger({ chatId: 2, viewId: 'right', text: 'No cross-account send' });
scope = false;
resolve();
await assert.rejects(old, /chat_scope_changed/);
assert.equal(sent.length, 1);
await assert.rejects(exports.sendChatTrigger({ text: 'No implicit target' }), /chat_id_required/);

scope = true;
assert.equal(await exports.sendChatTrigger({
  chatId: 1, viewId: 'left', text: 'Voice turn', isVoice: true,
  voiceRequestId: 'voice-request', conversation_mode: true,
}), true);
assert.equal(sent[1].conversation_mode, true);
assert.equal('theme_tool_count' in sent[1], false);
assert.equal(sent[1].is_voice, true);
assert.equal(sent[1].voice_request_id, 'voice-request');
console.log(
  'PASS: desktop send captures its chat/view before await, rejects account changes and never falls back to an implicit chat',
);
