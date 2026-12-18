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

let appearance: any = { activeChatId: null, messages: [], chats: [], sections: [] };
const setState = (scopeId: string | undefined, patch: object = {}) => {
  appearance = { ...appearance, ...patch, scopeId };
  listeners.get('appearance-shell:state')!({}, appearance);
};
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
const functions = ['useRuntimeCall', 'useRuntimeAction', 'useRuntimeResource', 'useToolCatalog']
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
  useMemo: (fn: any, deps: any[]) => {
    const index = active.index++,
      previous = active.slots[index];
    if (previous && equal(previous.deps, deps)) return previous.value;
    const value = fn();
    active.slots[index] = { value, deps };
    return value;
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

const parser: any = { exports: {} };
vm.runInNewContext(compile(fs.readFileSync(new URL('../src/main/runtime-services-types.ts', import.meta.url), 'utf8')), parser);
const mod: any = { exports: {} };
let visible = true;
vm.runInNewContext(
  compile(
    'let sequence=0;' +
      functions +
      ';exports.action=useRuntimeAction;exports.resource=useRuntimeResource;exports.catalog=useToolCatalog;',
  ),
  {
    exports: mod.exports,
    React,
    useChatterState: () => appearance,
    useThemeEffects: () => ({ visible }),
    matchesRuntimeResource: parser.exports.matchesRuntimeResource,
    window: { chatter: bridge },
    setTimeout,
    clearTimeout,
    Error,
    console,
  },
);
const make = (resource: boolean | 'catalog' = false, options: { scope?: 'chat' | 'account'; intervalMs?: number; live?: boolean } = {}) => {
  const owner = { slots: [] as any[], effects: [] as Function[], index: 0 };
  return {
    render(params: object = { deviceId: 'a' }) {
      active = owner;
      owner.index = 0;
      const result = resource === 'catalog' ? mod.exports.catalog(options) : resource
        ? mod.exports.resource('get_smart_devices', params, { intervalMs: 20, ...options })
        : mod.exports.action('control_smart_home', options);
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

await assert.rejects(() => bridge.callService('get_smart_devices', {}, 'shell-account', 'account'), /runtime_unavailable/);
const workspace = (chatId: number, viewId = 'view-a', width = 300) => ({
  conversation: { viewId, chatId },
  activeChatId: chatId,
  widget: { layout: { width } },
});
setState(scope, workspace(12));
const chatReader = make(true, { intervalMs: undefined, scope: 'chat' });
chatReader.render();
const firstChat = last();
assert.equal(ids().at(-1)[1].context, 'chat', 'opted-in widget calls are marked as chat-scoped');
done(firstChat, { chat: 12 });
await tick(1);
assert.equal(chatReader.render().data.chat, 12);
const beforeGeometry = ids().length;
setState(scope, workspace(12, 'view-a', 164));
assert.equal(chatReader.render().data.chat, 12);
assert.equal(ids().length, beforeGeometry, 'geometry never restarts a resource');
setState(scope, workspace(27));
assert.equal(chatReader.render().data, undefined, 'first render after chat switch hides old data');
assert.equal(ids().length, beforeGeometry + 1, 'chat switch refreshes immediately');
const previousChat = last();
setState(scope, workspace(27, 'view-b'));
assert.equal(chatReader.render().data, undefined);
assert.equal(ids().length, beforeGeometry + 2, 'same chat in a different view refreshes immediately');
assert(sent.some(([channel, id]) => channel === 'appearance-shell:cancel-request' && id === previousChat));
done(previousChat, { chat: -1 });
await tick(1);
assert.equal(chatReader.render().data, undefined, 'late view reply cannot replace current results');
done(last(), { chat: 27 });
await tick(1);
assert.equal(chatReader.render().data.chat, 27);
chatReader.unmount();

const chatAction = make(false, { scope: 'chat' });
const previousAction = chatAction.render();
const outstanding = previousAction.run({ action: 'query' });
const previousActionId = last();
setState(scope, workspace(27, 'view-c'));
assert.equal(chatAction.render().running, false);
done(previousActionId, { wrongView: true });
assert.equal((await outstanding).ok, false);
const beforeOldRun = ids().length;
assert.equal((await previousAction.run({ action: 'query' })).ok, false);
assert.equal(ids().length, beforeOldRun, 'a retained callback from another view cannot start work');
chatAction.unmount();

const accountReader = make(true, { intervalMs: undefined });
accountReader.render();
const accountRead = last();
assert.equal(ids().at(-1)[1].context, 'account');
setState(scope, workspace(5, 'view-d'));
assert(accountReader.render().loading, 'in-flight account read remains registered across chat/view change');
assert.equal(last(), accountRead);
done(accountRead, { global: true });
await tick(1);
const accountReadCount = ids().length;
setState(scope, workspace(6, 'view-e'));
assert.equal(accountReader.render().data.global, true);
assert.equal(ids().length, accountReadCount, 'cached account data survives chat/view changes');

const accountAction = make(false, { scope: 'account' });
const command = accountAction.render().run({ action: 'query' });
const commandId = last();
setState(scope, workspace(7, 'view-f'));
assert.equal(accountAction.render().running, true);
done(commandId, { global: true });
assert.equal((await command).ok, true);
assert.equal(accountAction.render().data.global, true);
setState('different-account', workspace(7, 'view-f'));
assert.equal(accountAction.render().data, undefined);
accountReader.render();
assert.equal(accountReader.render().data, undefined);
accountReader.unmount();
accountAction.unmount();

const accountCatalog = make('catalog');
accountCatalog.render();
const catalogId = last();
assert.equal(ids().at(-1)[1].operation, 'tools.list');
assert.equal(ids().at(-1)[1].context, 'account');
setState('different-account', workspace(8, 'view-account-catalog'));
assert.equal(last(), catalogId);
done(catalogId, { tools: [{ function: { name: 'account-tool' } }] });
await tick(1);
assert.equal(accountCatalog.render().data.tools[0].function.name, 'account-tool');
accountCatalog.unmount();

const validRequest = ids().at(-1)[1];
assert.equal(parser.exports.parseRuntimeRequest(validRequest).context, 'account');
assert.equal(parser.exports.parseRuntimeRequest({ ...validRequest, context: 'chat' }).context, 'chat');
assert.equal(parser.exports.parseRuntimeRequest({ ...validRequest, context: 'invalid' }), null);
assert.equal(parser.exports.parseRuntimeRequest({ ...validRequest, context: null }), null);
const implicit = parser.exports.parseRuntimeRequest({ ...validRequest, context: undefined });
assert(!Object.hasOwn(implicit, 'context'));


setState(undefined, { widget: undefined, activeChatId: null, conversation: undefined });
const hydrating = make(true, { intervalMs: undefined });
const beforeHydration = ids().length;
hydrating.render();
assert.equal(ids().length, beforeHydration, 'no provisional request before the first scoped snapshot');
setState('hydrated-widget', workspace(51));
hydrating.render();
assert.equal(ids().length, beforeHydration + 1);
assert.equal(ids().at(-1)[1].context, 'account', 'the first hydrated widget query has the default account scope');
done(last(), { ready: true });
await tick(1);
assert.equal(hydrating.render().data.ready, true);
hydrating.unmount();

const rawDefault = bridge.tools.call('get_smart_devices', {}, 'raw-widget-default');
assert.equal(ids().at(-1)[1].context, 'account');
const rawChat = bridge.tools.list('chat');
const rawChatId = last();
assert.equal(ids().at(-1)[1].context, 'chat');
const rawChatCanceled = assert.rejects(rawChat, /runtime_scope_changed/);
setState('hydrated-widget', workspace(52));
await rawChatCanceled;
done(rawChatId, { rejectedStale: true });
done('raw-widget-default', { global: true });
assert.equal((await rawDefault).global, true);
setState('hydrated-widget', { activeChatId: null, conversation: { viewId: 'view-a', chatId: null } });
await assert.rejects(() => bridge.tools.list('chat'), /runtime_chat_scope_unavailable/);
setState('shell-scoped', { widget: undefined, ...{ activeChatId: 7, conversation: { viewId: 'view-shell', chatId: 7 } } });
const rawShell = bridge.tools.list();
assert(!Object.hasOwn(ids().at(-1)[1], 'context'), 'shell defaults preserve the existing wire format');
done(last(), { tools: [] });
await rawShell;

setState('signal-widget', workspace(53));
const signalAction = make();
const unrelatedAction = make();
const preAborted = new AbortController();
preAborted.abort();
const beforeAbort = ids().length;
assert.equal((await signalAction.render().run({}, preAborted.signal)).error, 'runtime_canceled');
assert.equal(ids().length, beforeAbort);
const controller = new AbortController();
const signalJob = signalAction.render().run({}, controller.signal);
const signalId = last();
const otherJob = unrelatedAction.render().run({});
const unrelatedId = last();
controller.abort();
assert.equal((await signalJob).error, 'runtime_canceled');
assert(!signalAction.render().running);
assert.equal(unrelatedAction.render().running, true);
assert(sent.some(([channel, id]) => channel === 'appearance-shell:cancel-request' && id === signalId));
assert(!sent.some(([channel, id]) => channel === 'appearance-shell:cancel-request' && id === unrelatedId));
done(unrelatedId, { other: true });
assert.equal((await otherJob).ok, true);
const settledController = new AbortController();
const settled = signalAction.render().run({}, settledController.signal);
done(last(), { settled: true });
assert.equal((await settled).ok, true);
const following = signalAction.render().run({});
const followingId = last();
settledController.abort();
assert(!sent.some(([channel, id]) => channel === 'appearance-shell:cancel-request' && id === followingId));
done(followingId, { next: true });
assert.equal((await following).ok, true);
signalAction.unmount();
unrelatedAction.unmount();

const surfaceAction = make(false, { scope: 'account' });
const surfaceJob = surfaceAction.render().run({});
const surfaceId = last();
setState('signal-widget', { widget: undefined });
assert.equal(surfaceAction.render().running, false);
done(surfaceId, { fromWidget: true });
assert.equal((await surfaceJob).ok, false);
surfaceAction.unmount();


setState('live-widget', workspace(80));
const live = make(true, { live: true, intervalMs: undefined });
const inactive = make(true, { intervalMs: undefined });
const query = { deviceId: 'live', filter: { nested: true, room: 20 } };
live.render(query);
const firstLive = last();
inactive.render(query);
done(firstLive, { reading: 1 });
done(last(), { reading: 7 });
await tick(1);
assert.equal(live.render(query).data.reading, 1);

const notifyResource = (event: unknown, scopeId = 'live-widget') =>
  listeners.get('appearance-shell:runtime-resource')!({}, { scopeId, event });
const changed = { type: 'resource_changed', operation: 'get_smart_devices', params: { filter: { room: 20, nested: true } } };
const beforeLive = ids().length;
notifyResource(changed, 'different-widget');
notifyResource({ ...changed, operation: 'different_tool' });
notifyResource({ ...changed, params: { deviceId: 'unrelated' } });
await tick(8);
assert.equal(ids().length, beforeLive, 'scope, operation and selector each constrain an invalidation');
notifyResource(changed);
notifyResource(changed);
notifyResource({ type: 'connected' });
await tick(8);
assert.equal(ids().length, beforeLive + 1, 'a burst and authenticated catch-up share one read');
const changedId = last();
assert.equal(live.render(query).data.reading, 1, 'invalidation retains an existing reading while refreshing');
notifyResource(changed);
notifyResource(changed);
live.render(query).refresh();
assert.equal(ids().length, beforeLive + 1, 'manual and automatic refresh never overlap the active read');
assert(!sent.some(([channel, id]) => channel === 'appearance-shell:cancel-request' && id === changedId));
done(changedId, { reading: 2 });
await tick(8);
assert.equal(ids().length, beforeLive + 2, 'invalidations during a read share one follow-up');
done(last(), { reading: 3 });
await tick(8);
assert.equal(live.render(query).data.reading, 3);
assert.equal(inactive.render(query).data.reading, 7, 'automatic reload requires explicit live opt-in');
live.render(query).refresh();
const manualId = last();
assert.equal(ids().length, beforeLive + 3, 'manual refresh performs a new read of an unchanged key');
done(manualId, { reading: 4 });
await tick(1);
assert.equal(live.render(query).data.reading, 4);

visible = false;
live.render(query);
inactive.render(query);
notifyResource(changed);
await tick(8);
assert.equal(ids().length, beforeLive + 3, 'hidden resources do not respond to invalidation');
visible = true;
live.render(query);
assert.equal(ids().length, beforeLive + 4, 'show starts a fresh read that covers events missed while hidden');
done(last(), { reading: 5 });
await tick(1);
live.render(query).stop();
live.render(query);
notifyResource({ type: 'connected' });
await tick(8);
assert.equal(ids().length, beforeLive + 4, 'paused resources do not catch up');
live.unmount();
inactive.unmount();
notifyResource(changed);
await tick(8);
assert.equal(ids().length, beforeLive + 4, 'unmount removes the subscription and scheduled reads');

const resourceEvents: any = { exports: {}, require: () => parser.exports };
vm.runInNewContext(compile(fs.readFileSync(new URL('../src/renderer/lib/runtime-resource-events.ts', import.meta.url), 'utf8')), resourceEvents);
let epoch = 0, currentSocket = 'a';
const events = resourceEvents.exports.createRuntimeResourceEvents(() => {
  const identity = epoch;
  return () => epoch === identity;
});
const forwarded: string[] = [];
const unsubscribe = events.subscribe((event: { type: string }) => forwarded.push(event.type));
const firstSocket = events.connect(() => currentSocket === 'a');
firstSocket(changed);
assert.deepEqual(forwarded, [], 'packet is held back until the current socket proves authentication');
firstSocket({ type: 'pong' });
firstSocket({ type: 'pong' });
firstSocket(changed);
assert.deepEqual(forwarded, ['connected', 'resource_changed'], 'first confirmed connection also catches up');
currentSocket = 'b';
firstSocket(changed);
const reconnect = events.connect(() => currentSocket === 'b');
reconnect({ type: 'pong' });
assert.deepEqual(forwarded, ['connected', 'resource_changed', 'connected'], 'late socket packet is discarded and new connection catches up once');
epoch++;
reconnect(changed);
const nextAccount = events.connect(() => currentSocket === 'b');
nextAccount({ type: 'pong' });
assert.equal(forwarded.length, 3, 'an old subscription cannot observe a newer account or token epoch');
unsubscribe();

console.log(
  'PASS actual runtime SDK + sandbox preload: non-overlapping polling, stop/refresh, stale-device/chat/view isolation, default account continuity and hydration, AbortSignal, authenticated WS invalidation and coalescing, hidden/unmount cancellation, live catalog and generic tool names',
);
