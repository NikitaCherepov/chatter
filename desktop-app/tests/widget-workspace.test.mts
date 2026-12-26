import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import type { AppearanceBridgeRequest, AppearanceShellAction, AppearanceShellState } from '../src/main/appearance-shell-types';
import type { ThemeAiRequest, ThemeRequestContext } from '../src/main/theme-ai-types';

const require = createRequire(import.meta.url);
const { buildSync } = require('esbuild');
const [bundle] = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/renderer/lib/widget-workspace.ts', import.meta.url))],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
  external: ['./theme-ai', './runtime-services'],
}).outputFiles;
const workspaceModule = { exports: {} };
runInThisContext('(function(module, exports, require) {' + bundle.text + '\n})')(
  workspaceModule, workspaceModule.exports, (name: string) => {
    if (name === './theme-ai') return {};
    if (name === './runtime-services') return { executeRuntimeService: (_request: unknown, _signal: AbortSignal, context = {}) => context };
    throw Error('Unexpected dependency: ' + name);
  },
);
const { createWidgetWorkspaceBridge, readRuntimeRequest } = workspaceModule.exports as typeof import('../src/renderer/lib/widget-workspace');

const requestChannel = 'appearance-shell:request';
const cancellationChannel = 'appearance-shell:cancel-request';
const actionChannel = 'appearance-shell:action';
const progressChannel = 'appearance-shell:progress';
const resultChannel = 'appearance-shell:result';

const request = (scopeId: string, requestId = 'agent-1'): ThemeAiRequest => ({
  method: 'ai', scopeId, requestId, operation: 'runAgent', params: { input: 'Test request' },
});

function fixture(scopeId: string) {
  const events: Array<{ channel: string; value: unknown }> = [];
  const actions: AppearanceShellAction[] = [];
  const jobs: Array<{
    request: AppearanceBridgeRequest;
    context: ThemeRequestContext;
    deferred: ReturnType<typeof Promise.withResolvers<unknown>>;
  }> = [];
  const owner = {
    visible: true,
    state: {
      scopeId, chats: [{ id: 8 }], activeChatId: 8, canSend: true,
    } as AppearanceShellState,
    onAction: (action: AppearanceShellAction) => actions.push(action),
    onRequest: (request: AppearanceBridgeRequest, context: ThemeRequestContext) => {
      const deferred = Promise.withResolvers<unknown>();
      jobs.push({ request, context, deferred });
      return deferred.promise;
    },
  };
  const bridge = createWidgetWorkspaceBridge(() => owner, (channel, value) => events.push({ channel, value }));
  return { owner, bridge, events, jobs, actions };
}

test('two widget instances can stream with matching local request IDs independently', async () => {
  const first = fixture('widget-one');
  const second = fixture('widget-two');
  const progress = { type: 'text', text: 'Partial response' } as const;

  first.bridge.send(requestChannel, request('widget-one'));
  second.bridge.send(requestChannel, request('widget-two'));
  first.jobs[0].context.onProgress(progress);
  assert.deepEqual(first.events, [{ channel: progressChannel, value: { requestId: 'agent-1', event: progress } }]);
  assert.deepEqual(second.events, []);

  first.bridge.send(cancellationChannel, 'agent-1');
  assert.equal(first.jobs[0].context.signal.aborted, true);
  assert.equal(second.jobs[0].context.signal.aborted, false);
  first.jobs[0].context.onProgress(progress);
  first.jobs[0].deferred.resolve('discarded');
  second.jobs[0].deferred.reject(new Error('fixture_backend_error'));
  await Promise.resolve();
  assert.equal(first.events.length, 1);
  assert.deepEqual(second.events, [{
    channel: resultChannel,
    value: { requestId: 'agent-1', result: undefined, error: 'fixture_backend_error' },
  }]);
});

test('widgets default to the account, shells keep the conversation, and explicit chat needs a chat', async () => {
  const service = { method: 'service', requestId: 'read', scopeId: 'owner', operation: 'get_smart_devices', params: {} } as const;
  const account = { ...service, context: 'account' } as const;
  const chat = { ...service, context: 'chat' } as const;
  const ctx = { signal: new AbortController().signal, onProgress() {} };
  assert.deepEqual(await readRuntimeRequest(account, ctx, 8, 'widget'), {});
  assert.deepEqual(await readRuntimeRequest(service, ctx, 8, 'widget'), {});
  assert.deepEqual(await readRuntimeRequest(chat, ctx, 8, 'widget'), { chatId: 8 });
  await assert.rejects(readRuntimeRequest(chat, ctx, null, 'widget'), /runtime_chat_scope_unavailable/);
  assert.deepEqual(await readRuntimeRequest(service, ctx, 8), { chatId: 8 });
  await assert.rejects(readRuntimeRequest(account, ctx, 8), /runtime_account_scope_unavailable/);
});

test('switching conversations cancels pending chat tools and preserves account tools', async () => {
  const { owner, bridge, jobs, events } = fixture('widget-one');
  const service = { method: 'service', scopeId: 'widget-one', operation: 'get_smart_devices', params: {} };
  bridge.send(requestChannel, { ...service, context: 'chat', requestId: 'local' });
  bridge.send(requestChannel, { ...service, requestId: 'legacy-global' });
  bridge.send(requestChannel, { ...service, context: 'account', requestId: 'global' });
  assert.equal((jobs[1].request as { context?: string }).context, 'account');
  owner.state = { ...owner.state, activeChatId: 9 };
  jobs[0].deferred.resolve('old chat');
  jobs[1].deferred.resolve('legacy reading');
  jobs[2].deferred.resolve('global reading');
  await Promise.resolve();
  assert(jobs[0].context.signal.aborted);
  assert(!jobs[1].context.signal.aborted);
  assert(!jobs[2].context.signal.aborted);
  assert.deepEqual(events.map(event => event.value), [
    { requestId: 'local', result: undefined, error: 'runtime_canceled' },
    { requestId: 'legacy-global', result: 'legacy reading', error: undefined },
    { requestId: 'global', result: 'global reading', error: undefined },
  ]);
});

test('authorization checks scope, visibility, arguments and workspace chat actions', async () => {
  const target = fixture('widget-one');
  const { bridge, owner, actions, jobs, events } = target;

  bridge.send(requestChannel, request('another-widget', 'wrong-scope'));
  bridge.send(requestChannel, { ...request('widget-one', 'malformed'), params: { input: '' } });
  bridge.send(actionChannel, { type: 'openChat', id: 999 });
  bridge.send(actionChannel, { type: 'sendMessage', chatId: 999, text: 'Other chat' });
  bridge.send(actionChannel, { type: 'openChat', id: 8 });

  owner.visible = false;
  bridge.send(requestChannel, request('widget-one', 'hidden'));
  bridge.send(actionChannel, { type: 'openChat', id: 8 });
  assert.equal(jobs.length, 0);
  assert.deepEqual(actions, [{ type: 'openChat', id: 8 }]);
  assert.deepEqual(events, [
    { channel: resultChannel, value: { requestId: 'wrong-scope', result: undefined, error: 'ai_unavailable' } },
    { channel: resultChannel, value: { requestId: 'malformed', result: undefined, error: 'ai_invalid_request' } },
    { channel: resultChannel, value: { requestId: 'hidden', result: undefined, error: 'ai_unavailable' } },
  ]);

  owner.visible = true;
  bridge.send(requestChannel, request('widget-one', 'active'));
  owner.state = { ...owner.state, scopeId: 'changed-scope' };
  bridge.refresh();
  assert.equal(jobs[0].context.signal.aborted, true);
  jobs[0].deferred.resolve('old response');
  await Promise.resolve();
  assert.equal(events.length, 4);
  assert.deepEqual(events.at(-1), {
    channel: resultChannel, value: { requestId: 'active', result: undefined, error: 'ai_canceled' },
  });

  bridge.send(requestChannel, request('changed-scope', 'removed'));
  bridge.dispose();
  assert.equal(jobs[1].context.signal.aborted, true);
  jobs[1].deferred.resolve('removed response');
  await Promise.resolve();
  assert.equal(events.length, 4);
});

test('a controller can finish work between views but cannot start hidden or survive disposal', async () => {
  const { owner, bridge, events, jobs } = fixture('active');
  Object.assign(owner, { retainOperations: true });
  bridge.send(requestChannel, request('active'));
  owner.visible = false;
  bridge.refresh();
  bridge.send(requestChannel, request('active', 'hidden'));
  assert.equal(jobs.length, 1);
  jobs[0].deferred.resolve('complete');
  await Promise.resolve();
  assert.equal(events.at(-1)?.value.result, 'complete');
  owner.visible = true;
  bridge.send(requestChannel, request('active', 'last'));
  bridge.dispose();
  assert.equal(jobs[1].context.signal.aborted, true);
});
