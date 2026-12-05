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

const setState = (scopeId: string) =>
  listeners.get('appearance-shell:state')!(
    {},
    { scopeId, activeChatId: null, messages: [], chats: [], sections: [] },
  );
setState('account-a');
const source = fs.readFileSync(
  new URL('../src/interactive/runtime-sdk.ts', import.meta.url),
  'utf8',
);
const ast = ts.createSourceFile(
  'runtime.ts',
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);
const functions = ['useRuntimeCall', 'useRuntimeAction', 'useRuntimeResource']
  .map((name) =>
    ast.statements
      .find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === name)!
      .getText(ast),
  )
  .join('\n');
let active: any,
  scope = 'account-a';
const equal = (a: any[], b: any[]) =>
  a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const React = {
  useReducer: (reducer: any, initial: any) => {
    const [state, set] = React.useState(initial);
    return [state, () => set((old: any) => reducer(old))];
  },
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
let visible = true;
vm.runInNewContext(
  compile(
    'let sequence=0;' +
      functions +
      ';exports.action=useRuntimeAction;exports.resource=useRuntimeResource;',
  ),
  {
    exports: mod.exports,
    React,
    useChatterState: () => ({ scopeId: scope }),
    useThemeEffects: () => ({ visible }),
    window: { chatter: bridge },
    setTimeout,
    clearTimeout,
    Error,
    console,
  },
);
const make = (resource = false) => {
  const owner = { slots: [] as any[], effects: [] as Function[], index: 0 };
  return {
    render(params: object = { deviceId: 'a' }) {
      active = owner;
      owner.index = 0;
      const result = resource
        ? mod.exports.resource('get_smart_devices', params, { intervalMs: 20 })
        : mod.exports.action('control_smart_home');
      for (const effect of owner.effects.splice(0)) effect();
      return result;
    },
    unmount() {
      for (const slot of owner.slots) slot?.cleanup?.();
    },
  };
};
const ids = () => sent.filter((entry: any[]) => entry[0] === 'appearance-shell:request');
const last = () => ids().at(-1)[1].requestId;
const done = (id: string, data: any) =>
  listeners.get('appearance-shell:result')!({}, { requestId: id, result: data });
const tick = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const resource = make(true);
resource.render();
resource.render();
const first = last();
await tick(60);
assert.equal(ids().length, 1, 'polling never overlaps an unfinished call');
done(first, { humidity: 37 });
await tick();
assert.equal(ids().length, 2, 'next interval starts after completion');
resource.render().stop();
resource.render();
const stoppedCount = ids().length;
await tick(60);
assert.equal(ids().length, stoppedCount, 'stop pauses future polling');
resource.render().refresh();
resource.render();
assert.equal(ids().length, stoppedCount + 1);
const stale = last();
resource.render({ deviceId: 'b' });
resource.render({ deviceId: 'b' });
done(stale, { wrongDevice: true });
assert.equal(
  resource.render({ deviceId: 'b' }).data,
  undefined,
  'different query identity never inherits old device data',
);
done(last(), { humidity: 41 });
await tick(1);
assert.equal(resource.render({ deviceId: 'b' }).data.humidity, 41);
visible = false;
resource.render({ deviceId: 'b' });
const hiddenCount = ids().length;
await tick(60);
assert.equal(ids().length, hiddenCount, 'hidden interfaces stop polling');
visible = true;
resource.render({ deviceId: 'b' });
assert.equal(ids().length, hiddenCount + 1);
scope = 'account-b';
setState(scope);
resource.render({ deviceId: 'b' });
resource.render({ deviceId: 'b' });
assert.equal(resource.render({ deviceId: 'b' }).data, undefined);
resource.unmount();
const action = make();
action.render();
const pending = action.render().run({ deviceId: 'b', action: 'on' });
action.render().stop();
assert.equal((await pending).ok, false);
assert.equal(action.render().running, false);
action.unmount();
assert(sent.some((entry: any[]) => entry[0] === 'appearance-shell:cancel-request'));
await assert.rejects(() => bridge.tools.call('../execute', {}), /runtime_bad_params/);
const listed = bridge.tools.list();
done(last(), { tools: [] });
assert.equal((await listed).tools.length, 0);
const arbitrary = bridge.tools.call('another_registered_tool', { value: 1 });
done(last(), { done: true });
assert.equal((await arbitrary).done, true);
console.log(
  'PASS actual runtime SDK + sandbox preload: non-overlapping polling, stop/refresh, stale-device/account isolation, hidden/unmount cancellation, live catalog and generic tool names',
);
