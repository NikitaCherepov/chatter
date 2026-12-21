import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const { readThemeAgentStream } = require('../src/renderer/lib/theme-ai-stream.ts');
const { parseThemeAiRequest, THEME_AI_TIMEOUT_MS } = require('../src/main/theme-ai-types.ts');
const enc = new TextEncoder();
function stream(text: string) {
  const bytes = enc.encode(text);
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i++) c.enqueue(bytes.slice(i, i + 1));
      c.close();
    },
  });
}
const progress: any[] = [];
const result = await readThemeAgentStream(
  stream(
    ': hello\r\n\r\ndata: {"type":"reasoning","text":"Идея"}\r\n\r\ndata: {"type":"text","text":"Привет 🌟"}\r\n\r\ndata: {"type":"done","result":{"text":"Привет 🌟","aborted":false,"usage":null}}\r\n\r\n',
  ),
  (e) => progress.push(e),
  new AbortController().signal,
);
assert.equal(result.text, 'Привет 🌟');
assert.equal(progress[0].text, 'Идея');
await assert.rejects(
  readThemeAgentStream(
    stream('data: {"type":"error","error":"quota_exceeded"}\n\n'),
    () => {},
    new AbortController().signal,
  ),
  /quota_exceeded/,
);
await assert.rejects(
  readThemeAgentStream(
    stream('data: {"type":"text","text":"incomplete"}\n\n'),
    () => {},
    new AbortController().signal,
  ),
  /ai_stream_interrupted/,
);
const abort = new AbortController();
abort.abort();
await assert.rejects(
  readThemeAgentStream(stream(''), () => {}, abort.signal),
  /abort/i,
);
assert.ok(
  parseThemeAiRequest({
    method: 'ai',
    operation: 'runAgent',
    requestId: 'a',
    scopeId: 'scope',
    params: { input: 'x' },
  }),
);
assert.equal(
  parseThemeAiRequest({
    method: 'ai',
    operation: 'runAgent',
    requestId: 'a',
    scopeId: 'scope',
    params: { input: 'x', tools: ['execute'] },
  }),
  null,
);
for (const options of [{ maxLoops: 3 }, { scope: 'account' }]) {
  assert.equal(parseThemeAiRequest({
    method: 'ai', operation: 'runAgent', requestId: 'a', scopeId: 'scope',
    params: { input: 'x', ...options },
  }), null, 'raw text stream does not accept tool executor options');
}

// Execute the actual sandbox preload with a fake clock; no ten-minute sleep or Electron dependency.
const listeners = new Map<string, Function>(),
  sent: any[] = [],
  timers = new Map<number, { fn: Function; ms: number }>();
let n = 0,
  bridge: any;
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(new URL('../src/main/appearance-shell-preload.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
  {
    exports: {},
    require: (name: string) => {
      assert.equal(name, 'electron', 'sandbox preload must not require local modules');
      return {
        contextBridge: {
          exposeInMainWorld: (_name: string, value: any) => {
            bridge = value;
          },
        },
        ipcRenderer: {
          on: (key: string, fn: Function) => listeners.set(key, fn),
          send: (...args: any[]) => sent.push(args),
        },
      };
    },
    setTimeout: (fn: Function, ms: number) => {
      timers.set(++n, { fn, ms });
      return n;
    },
    clearTimeout: (key: number) => timers.delete(key),
    document: { addEventListener: () => {}, getElementById: () => null },
    window: { addEventListener: () => {} },
    navigator: { userActivation: { isActive: true } },
    console,
    URL,
  },
);
listeners.get('appearance-shell:state')!(
  {},
  { scopeId: 'scope', activeChatId: null, messages: [], chats: [], sections: [] },
);
let delta = '';
const pending = bridge.runAgent({ input: 'x' }, (e: any) => (delta += e.text), 'job');
assert.equal([...timers.values()][0].ms, THEME_AI_TIMEOUT_MS);
listeners.get('appearance-shell:progress')!(
  {},
  { requestId: 'job', event: { type: 'text', text: 'hello' } },
);
assert.equal(delta, 'hello');
for (const text of ['context.compacting', 'context.compacted']) {
  const prior = [...timers.keys()][0];
  listeners.get('appearance-shell:progress')!({}, { requestId: 'job', event: { type: 'status', text } });
  assert.equal(timers.has(prior), false);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, THEME_AI_TIMEOUT_MS);
}
listeners.get('appearance-shell:result')!(
  {},
  { requestId: 'job', result: { text: 'hello', aborted: false, usage: null } },
);
assert.equal((await pending).text, 'hello');
assert.equal(timers.size, 0);
const canceled = bridge.generateImage({ prompt: 'x' }, undefined, 'image');
assert.equal(bridge.cancelAiRequest('image'), true);
await assert.rejects(canceled, /ai_canceled/);
assert.ok(sent.some((x) => x[0] === 'appearance-shell:cancel-request' && x[1] === 'image'));
const timed = bridge.runAgent({ input: 'slow' }, undefined, 'slow');
[...timers.values()][0].fn();
await assert.rejects(timed, /ai_timeout/);
const scoped = bridge.runAgent({ input: 'other' }, undefined, 'scope');
listeners.get('appearance-shell:state')!(
  {},
  { scopeId: 'changed', activeChatId: null, messages: [], chats: [], sections: [] },
);
await assert.rejects(scoped, /ai_scope_changed/);
timers.clear();
listeners.get('appearance-shell:state')!(
  {},
  {
    scopeId: 'changed',
    activeChatId: null,
    messages: [],
    chats: [],
    sections: [],
    settings: {
      editor: {
        id: 'editor',
        sectionId: 'prompt',
        loading: false,
        busy: false,
        requests: [{ id: 'generatePrompt', requiresGesture: true }],
      },
    },
  },
);
const settings = bridge.requestSettings('prompt', 'generatePrompt', { instruction: 'slow' });
assert.equal([...timers.values()][0].ms, 600000);
const settingsId = sent.findLast((event: any[]) => event[0] === 'appearance-shell:request')[1]
  .requestId;
[...timers.values()][0].fn();
await assert.rejects(settings, /settings_request_timeout/);
assert.ok(sent.some((x) => x[0] === 'appearance-shell:cancel-request' && x[1] === settingsId));
const { ThemeSettingsController } = require('../src/renderer/lib/theme-settings-controller.ts');
const { settingsOperations } = require('../src/main/settings-request-types.ts');
let operationSignal: AbortSignal | undefined;
const controller = new ThemeSettingsController({
  catalog: {
    groups: [],
    sections: [{ id: 'prompt', label: 'Prompt', group: 'general', mode: 'hybrid' }],
  },
  sections: {
    prompt: {
      fields: () => [],
      groups: () => [],
      links: () => [],
      read: async () => ({}),
      write: async () => '',
      requests: () => settingsOperations('prompt', (key: string) => key),
      request: async (_op: any, _params: any, _current: any, signal: AbortSignal) => {
        operationSignal = signal;
        return new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('settings_request_canceled')), {
            once: true,
          }),
        );
      },
    },
  },
  search: () => [],
  error: (code: string) => code,
});
await controller.handle({ type: 'settingsAction', action: 'openSession', sectionId: 'prompt' });
const editor = controller.getState().editors.prompt;
const operation = controller.request({
  method: 'settings',
  requestId: 'cancel-http',
  sectionId: 'prompt',
  editorId: editor.id,
  operation: 'generatePrompt',
  params: { instruction: 'slow' },
});
controller.cancelRequest('cancel-http');
assert.equal(operationSignal?.aborted, true);
await assert.rejects(operation, /settings_request_canceled/);
controller.dispose();
console.log(
  'PASS: fragmented UTF-8/CRLF SSE, errors/interrupted stream/abort, request validation, actual sandbox preload progress/cancel/scope cleanup and ten-minute fake-clock deadline',
);

const sessionRequest = {method:'ai', operation:'runAgent', requestId:'u', scopeId:'scope'};
const sessionParams = {input:'x', sessionId:'match:agent-42', requestId:'turn.5'};
assert(parseThemeAiRequest({...sessionRequest, params:sessionParams}));
for (const patch of [{sessionId:''}, {sessionId:undefined}, {sessionId:'../'}, {requestId:'a'.repeat(161)}, {sessionScope:'other'}, {sessionVersion:1}])
  assert.equal(parseThemeAiRequest({...sessionRequest,params:{...sessionParams,...patch}}),null);
for (const action of ['get','clear','remove']) {
  const operation = bridge.agentSession({sessionId:sessionParams.sessionId,action});
  const request = sent.at(-1)[1];
  assert.equal(request.operation,'agentSession');
  assert(parseThemeAiRequest(request));
  assert.equal(parseThemeAiRequest({...request,params:{...request.params,before:0}}),null);
  listeners.get('appearance-shell:result')!({}, {requestId:request.requestId,result:{ok:true}});
  assert.equal((await operation).ok,true);
}

const decisionRequest={method:'ai',operation:'runDecision',requestId:'d',scopeId:'scope',params:{input:'Guest',questions:[{id:'hello',question:'Greeting?'}]}};
assert(parseThemeAiRequest(decisionRequest));
for(const questions of [[],[null],[{id:'Bad ID',question:'x'}],[{id:'hello',question:''}],[{id:'a',question:'x'},{id:'a',question:'x'}]])assert.equal(parseThemeAiRequest({...decisionRequest,params:{...decisionRequest.params,questions}}),null);
const deciding=bridge.runDecision(decisionRequest.params,undefined,'decision');
listeners.get('appearance-shell:result')!({}, {requestId:'decision',result:{model:'decision',answers:[{id:'hello',probability:0.9}],inputTokens:1,outputTokens:1,elapsedMs:2}});
assert.equal((await deciding).answers[0].probability,0.9);
console.log('PASS: decision request validation and isolated preload probability results');
