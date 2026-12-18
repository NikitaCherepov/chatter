import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const compile = (source: string) =>
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
const listeners = new Map<string, Function>(),
  sent: any[] = [];
let bridge: any;
const activation = { isActive: true };
vm.runInNewContext(
  compile(
    fs.readFileSync(new URL('../src/main/appearance-shell-preload.ts', import.meta.url), 'utf8'),
  ),
  {
    exports: {},
    require: (name: string) => {
      assert.equal(name, 'electron');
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
    setTimeout,
    clearTimeout,
    document: { addEventListener: () => {}, getElementById: () => null },
    window: { addEventListener: () => {} },
    navigator: { userActivation: activation },
    console,
    URL,
    Error,
  },
);
const editor = {
  id: 'editor',
  sectionId: 'prompt',
  loading: false,
  busy: false,
  requests: [{ id: 'generatePrompt', requiresGesture: true }],
};
const setState = (scopeId: string) =>
  listeners.get('appearance-shell:state')!(
    {},
    { scopeId, activeChatId: null, messages: [], chats: [], sections: [], settings: { editor } },
  );
setState('account-a');

// Small hook runner: execute the actual hook source, while replacing React scheduling only.
const source = fs.readFileSync(
  new URL('../src/interactive/settings-sdk.ts', import.meta.url),
  'utf8',
);
const ast = ts.createSourceFile('sdk.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const hook = ast.statements
  .find(
    (node: any) => ts.isFunctionDeclaration(node) && node.name?.text === 'useSettingsGeneration',
  )!
  .getText(ast);
let active: any,
  scope = 'account-a';
const equal = (a: any[], b: any[]) =>
  a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const React = {
  useRef: (value: any) => {
    const index = active.index++;
    return active.slots[index] ?? (active.slots[index] = { current: value });
  },
  useState: (initial: any) => {
    const owner = active,
      index = owner.index++;
    if (!(index in owner.slots))
      owner.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [
      owner.slots[index],
      (value: any) => {
        owner.slots[index] = typeof value === 'function' ? value(owner.slots[index]) : value;
      },
    ];
  },
  useCallback: (fn: any, deps: any[]) => {
    const index = active.index++,
      previous = active.slots[index];
    if (previous && equal(previous.deps, deps)) return previous.fn;
    active.slots[index] = { fn, deps };
    return fn;
  },
  useEffect: (fn: any, deps: any[]) => {
    const owner = active,
      index = owner.index++,
      previous = owner.slots[index];
    if (previous && equal(previous.deps, deps)) return;
    owner.effects.push(() => {
      previous?.cleanup?.();
      owner.slots[index] = { deps, cleanup: fn() };
    });
  },
};
const mod: any = { exports: {} };
vm.runInNewContext(
  compile('let generationSequence=0;' + hook + '\nexports.useGeneration=useSettingsGeneration;'),
  {
    exports: mod.exports,
    React,
    useSettingsSection: () => ({ editorId: editor.id }),
    useChatterState: () => ({ scopeId: scope }),
    keyOf: JSON.stringify,
    liveEditors: { prompt: editor },
    bridge: () => bridge,
    setTimeout,
    clearTimeout,
    Error,
  },
);
const make = () => {
  const owner = { slots: [] as any[], effects: [] as Function[], index: 0 };
  return {
    render(key = 'draft-a') {
      active = owner;
      owner.index = 0;
      const result = mod.exports.useGeneration('prompt', key);
      for (const effect of owner.effects.splice(0)) effect();
      return result;
    },
    unmount() {
      for (const slot of owner.slots) slot?.cleanup?.();
    },
  };
};
const update = (id: string, type: string, text: string) =>
  listeners.get('appearance-shell:progress')!({}, { requestId: id, event: { type, text } });
const done = (id: string, text: string) =>
  listeners.get('appearance-shell:result')!(
    {},
    { requestId: id, result: { generated_prompt: text } },
  );
const lastId = () => sent.findLast((entry) => entry[0] === 'appearance-shell:request')[1].requestId;
const tick = () => new Promise((resolve) => setTimeout(resolve, 40));
const first = make();
let g = first.render();
first.render();
assert.equal(
  sent.filter((entry) => entry[0] === 'appearance-shell:request').length,
  0,
  'mount does not generate',
);
const pending = g.run('generatePrompt', { instruction: 'Hello' }),
  id = lastId();
update(id, 'reasoning', 'Plan');
update(id, 'text', 'Part');
update(id, 'status', 'writing');
await tick();
g = first.render();
assert.equal(g.state.running, true);
assert.equal(g.state.text, 'Part');
assert.equal(g.state.reasoning, 'Plan');
assert.equal(g.state.status, 'writing');
await assert.rejects(() => g.run('generatePrompt', {}), /settings_busy/);
done(id, 'Full proposal');
await pending;
g = first.render();
assert.equal(g.state.running, false);
assert.equal(g.state.text, 'Full proposal');
assert.equal(g.state.status, 'done');

const second = make();
second.render();
let other = second.render();
const a = g.run('generatePrompt', { instruction: 'First' }),
  aId = lastId();
const b = other.run('generatePrompt', { instruction: 'Second' }),
  bId = lastId();
assert.notEqual(aId, bId);
g = first.render();
g.state.stop();
await assert.rejects(a, /settings_request_canceled/);
assert(sent.some((entry) => entry[0] === 'appearance-shell:cancel-request' && entry[1] === aId));
update(aId, 'text', 'stale');
update(bId, 'text', 'Independent');
await tick();
assert.equal(first.render().state.status, 'canceled');
assert.notEqual(first.render().state.text, 'stale');
assert.equal(second.render().state.text, 'Independent');
done(bId, 'Independent proposal');
await b;

const switching = first.render().run('generatePrompt', { instruction: 'Switch' }),
  switchId = lastId();
first.render('another-draft');
await assert.rejects(switching, /settings_request_canceled/);
update(switchId, 'text', 'wrong draft');
await tick();
assert.equal(first.render('another-draft').state.text, '');
const account = first.render('another-draft').run('generatePrompt', { instruction: 'Account' });
scope = 'account-b';
setState(scope);
first.render('another-draft');
await assert.rejects(account, /settings_(request_canceled|scope_changed)/);
assert.equal(first.render('another-draft').state.text, '');

const unmounted = second.render().run('generatePrompt', { instruction: 'Unmount' });
second.unmount();
await assert.rejects(unmounted, /settings_request_canceled/);
first.unmount();
assert.equal(bridge.cancelSettingsRequest('unknown'), false);
activation.isActive = false;
await assert.rejects(
  () => bridge.requestSettings('prompt', 'generatePrompt', { instruction: 'No gesture' }),
  /settings_request_unavailable/,
);
console.log(
  'PASS SDK settings generation + actual sandbox preload: text/reasoning/status/final result, busy and gesture guards, targeted cancellation, concurrent isolation, late chunks, entity/account changes and unmount cleanup',
);

// Host controller keeps per-request signals and drops progress from canceled/stale jobs.
const { ThemeSettingsController } = require('../src/renderer/lib/theme-settings-controller.ts');
const { settingsOperations } = require('../src/main/settings-request-types.ts');
const jobs = new Map<string, any>(),
  events: any[] = [];
const controller = new ThemeSettingsController({
  catalog: {
    groups: [],
    sections: [{ id: 'prompt', groupId: '', label: 'Prompt', mode: 'fields' }],
  },
  sections: {
    prompt: {
      fields: () => [],
      groups: () => [],
      links: () => [],
      read: async () => ({}),
      write: async () => '',
      requests: () => settingsOperations('prompt', (key: string) => key),
      request: async (
        _op: string,
        params: any,
        _current: any,
        signal: AbortSignal,
        _progress: any,
        generation: any,
      ) => {
        generation?.({ type: 'text', text: params.instruction });
        return new Promise((resolve, reject) => {
          jobs.set(params.instruction, { signal, generation, resolve });
          signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
        });
      },
    },
  },
  search: () => [],
  error: (code: string) => code,
});
await controller.handle({ type: 'settingsAction', action: 'open', sectionId: 'prompt' });
const request = (requestId: string) => ({
  method: 'settings',
  sectionId: 'prompt',
  editorId: controller.getState().editor.id,
  operation: 'generatePrompt',
  params: { instruction: requestId },
  requestId,
});
const hostA = controller.request(request('a'), (event: any) => events.push(['a', event]));
const hostB = controller.request(request('b'), (event: any) => events.push(['b', event]));
controller.cancelRequest('a');
await assert.rejects(hostA, /settings_request_canceled/);
assert(jobs.get('a').signal.aborted);
assert(!jobs.get('b').signal.aborted);
jobs.get('a').generation({ type: 'text', text: 'late' });
assert(!events.some(([id, event]) => id === 'a' && event.text === 'late'));
jobs.get('b').generation({ type: 'reasoning', text: 'active' });
assert(events.some(([id, event]) => id === 'b' && event.text === 'active'));
jobs.get('b').resolve({ result: { generated_prompt: 'B' } });
assert.equal((await hostB).generated_prompt, 'B');
controller.completeRequest('b');
controller.dispose();
console.log(
  'PASS host generation callbacks: live relay, per-request abort, concurrent signal isolation and stale-progress filtering',
);
