import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const { InteractiveSample } = require('../src/main/interactive-sample.ts');
const { validateInteractiveInput } = require('../src/main/interactive-document.ts');
const manifest = JSON.stringify({
  preview: {
    storage: { deviceId: 'sample' },
    tools: { get_smart_devices: { device: { id: 'sample', humidity: 47 } } },
  },
});
const sample = new InteractiveSample(manifest);
const request = (method: string, operation: string) =>
  sample.handle('appearance-shell:request', {
    requestId: 'test',
    method,
    operation,
    params: { command: 'do not execute' },
  }).value;
assert.equal(request('service', 'get_smart_devices').result.device.humidity, 47);
assert.equal(
  request('service', 'execute_pc_command').result,
  null,
  'unconfigured calls stay local and empty',
);
assert.equal(request('ai', 'runAgent').error, 'widget_preview_readonly');
assert.equal(request('settings', 'save').error, 'widget_preview_readonly');
const storage = (operation: string, extra: any = {}) =>
  sample.handle('appearance-shell:storage', { requestId: 'a', request: { operation, ...extra } })
    .value;
assert.equal(storage('read').snapshot.values.deviceId, 'sample');
storage('set', { key: 'deviceId', value: 'changed' });
assert.equal(storage('read').snapshot.values.deviceId, 'changed');
const fresh = new InteractiveSample(manifest);
assert.equal(
  fresh.handle('appearance-shell:storage', { requestId: 'a', request: { operation: 'read' } }).value
    .snapshot.values.deviceId,
  'sample',
  'gallery state never persists between sessions',
);
const snapshot = storage('read').snapshot;
snapshot.values.deviceId = 'mutation';
assert.equal(
  storage('read').snapshot.values.deviceId,
  'changed',
  'responses cannot mutate live session state',
);
const input = {
  source: '',
  language: 'tsx',
  project: { entry: 'App.tsx', files: {
    'App.tsx': "import { defineWidget } from '@chatter/ui'; export default defineWidget({ controller() { return {} }, view() { return null } });",
    'widget.json': manifest,
  } },
  dark: false,
  errorLabel: 'error',
  bridge: 'appearance-chat-list-v1',
  sample: true,
};
assert.equal(validateInteractiveInput(input).sample, true);
assert.throws(() => validateInteractiveInput({ ...input, sample: 'true' }));

// Run the actual IPC handler with inert Electron dependencies; forbidden messages must
// return before any ordinary bridge handler, registration or persistent store is reached.
const source = fs.readFileSync(
  new URL('../src/main/interactive-preview.ts', import.meta.url),
  'utf8',
);
const ast = ts.createSourceFile('preview.ts', source, ts.ScriptTarget.Latest, true);
let handler: any;
function walk(node: any) {
  if (
    ts.isCallExpression(node) &&
    node.expression.getText(ast) === 'contents.on' &&
    node.arguments[0]?.text === 'ipc-message'
  )
    handler = node.arguments[1];
  ts.forEachChild(node, walk);
}
walk(ast);
assert(handler);
const packets: any[] = [],
  phase: any[] = [],
  frame = {},
  entry: any = { appearance: {}, ready: false };
const context: any = {
  exports: {},
  sample,
  contents: {
    mainFrame: frame,
    send: (channel: string, value: any) => packets.push({ channel, value }),
  },
  entry,
  id: 'sample',
  owner: {
    send: () => {
      throw Error('sample escaped to real host');
    },
  },
  console,
  clearTimeout,
};
const js = ts.transpileModule('exports.handler=function(event,channel,value)' + handler.body.getText(ast), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInNewContext(js, context);
const receiver = {
  entries: new Map([['sample', entry]]),
  emit: (...args: any[]) => phase.push(args),
  remove: (...args: any[]) => phase.push(args),
};
for (const channel of [
  'appearance-shell:custom-tools',
  'appearance-shell:tool-place',
  'appearance-shell:action',
  'appearance-shell:paste',
  'appearance-shell:notifications',
])
  context.exports.handler.call(receiver, { senderFrame: frame }, channel, {
    type: 'sendMessage',
    text: 'not sent',
  });
assert.equal(packets.length, 0);
context.exports.handler.call(receiver, { senderFrame: frame }, 'appearance-shell:request', {
  requestId: 'read',
  method: 'service',
  operation: 'get_smart_devices',
});
assert.equal(packets[0].value.result.device.humidity, 47);
context.exports.handler.call(receiver, { senderFrame: frame }, 'appearance-shell:ready', {});
assert.equal(entry.ready, true);
context.exports.handler.call(receiver, { senderFrame: frame }, 'appearance-shell:failed', {
  message: 'bad widget',
});
assert.equal(entry.failureDetail, 'bad widget');
assert(phase.length > 1, 'lifecycle and failure reporting still run');
console.log(
  'PASS widget samples: actual IPC isolation, local data, ephemeral storage, no AI/actions/tool registration, lifecycle and failure reporting',
);
