import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const source = fs.readFileSync(new URL('../src/renderer/lib/api.ts', import.meta.url), 'utf8'),
  tree = ts.createSourceFile('api.ts', source, ts.ScriptTarget.Latest, true);
const names = [
  'taskResultSubscribers',
  'chatUpdatedSubscribers',
  'connectionSubscribers',
  'notifySubscribers',
  'onTaskResult',
  'onChatUpdated',
  'onWebSocketConnect',
];
const nodes = tree.statements.filter(
  (node: any) =>
    (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) ||
    (ts.isVariableStatement(node) &&
      node.declarationList.declarations.some((decl: any) =>
        names.includes(decl.name.getText(tree)),
      )),
);
assert.equal(nodes.length, names.length);
const exports: any = {};
vm.runInNewContext(
  ts.transpileModule(
    nodes.map((node: any) => node.getText(tree)).join('\n') +
      '\nexports.emit=(kind,value)=>notifySubscribers(kind==="task"?taskResultSubscribers:kind==="chat"?chatUpdatedSubscribers:connectionSubscribers,value);',
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  ).outputText,
  { exports, console },
);
for (const [method, kind] of [
  ['onTaskResult', 'task'],
  ['onChatUpdated', 'chat'],
  ['onWebSocketConnect', 'connect'],
]) {
  let a = 0,
    b = 0;
  const offA = exports[method](() => {
      a++;
    }),
    offB = exports[method](() => {
      b++;
    });
  exports.emit(kind, {});
  assert.equal(a, 1);
  assert.equal(b, 1);
  offA();
  exports.emit(kind, {});
  assert.equal(a, 1);
  assert.equal(b, 2, 'removing one view preserves another subscriber');
  offB();
}
console.log(
  'PASS: desktop views share one socket without replacing task, chat-update or reconnect subscriptions',
);
