import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { BackgroundSubagentResult } from '../src/services/subagents/background.js';

process.env.API_DB_PATH = join(mkdtempSync(join(tmpdir(), 'chatter-worker-')), 'test.sqlite');
process.env.ENCRYPTION_KEY = 'test-conversation-worker';

const {
  cancelBackgroundSubagent, clarifyBackgroundSubagent, getBackgroundSubagentStatus, startBackgroundSubagent,
} = await import('../src/services/subagents/background.js');
const { initSubagentRunner } = await import('../src/services/subagents/runner.js');
const {
  getPendingPcConfirmation, registerPendingPcConfirmation, waitForNoPendingPcConfirmations,
} = await import('../src/services/pc-command-confirmations.js');

const inspectTool = {
  type: 'function',
  function: { name: 'inspect_fixture', description: 'Inspect fixture', parameters: { type: 'object', properties: {} } },
};

const agent = {
  name: 'fixture_subagent',
  description: 'Worker test',
  systemPrompt: 'Handle the assignment.',
  maxLoops: 4,
  sharedTools: ['inspect_fixture'],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function reply(content: string) {
  return { response: { choices: [{ message: { role: 'assistant', content } }] } };
}

type Runner = Parameters<typeof initSubagentRunner>[0];

function init(runCompletion: Runner['runCompletion'], runTool: Runner['runTool'] = async () => {
  assert.fail('Unexpected tool call');
}) {
  initSubagentRunner({
    runCompletion,
    runTool,
    throwIfAborted: signal => signal?.throwIfAborted(),
    withAbort: async (promise, signal) => {
      if (!signal) return promise;
      signal.throwIfAborted();
      let abort!: () => void;
      const aborted = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
      });
      try {
        return await Promise.race([promise, aborted]);
      } finally {
        signal.removeEventListener('abort', abort);
      }
    },
    toolDefinitions: [inspectTool],
    modelSupportsVision: () => false,
    normalizeTokenUsage: () => ({
      prompt_tokens: 0, completion_tokens: 0, total_tokens: 0,
      cache_hit_tokens: 0, cache_miss_tokens: 0, reasoning_tokens: 0,
    }),
  });
}

test('clarification stays in the same worker and supersedes a pending tool proposal', async () => {
  const initial = deferred<unknown>();
  const completionStarted = deferred<void>();
  const ready = deferred<BackgroundSubagentResult>();
  const userTurn = new AbortController();
  const requests: unknown[][] = [];
  init(async (_mode, request, _model, signal) => {
    requests.push(structuredClone(request.messages as unknown[]));
    assert.notEqual(signal, userTurn.signal);
    if (requests.length === 1) {
      completionStarted.resolve();
      return initial.promise;
    }
    return reply('Revised answer');
  });

  const ctx = { chatId: 1, userId: 1, isDesktop: false, timezoneOffset: 0, signal: userTurn.signal };
  const params = { agent, task: 'Original assignment', ctx };
  const start = startBackgroundSubagent(ctx, params, { singleActive: true, onResult: ready.resolve });
  assert.equal(start.status, 'started');
  await completionStarted.promise;
  assert.deepEqual(startBackgroundSubagent(ctx, params, { singleActive: true, onResult: ready.resolve }), { status: 'busy', subagent_id: start.subagent_id });
  assert.deepEqual(clarifyBackgroundSubagent({ userId: 2, chatId: 1 }, 'Wrong owner'), { status: 'idle' });
  assert.deepEqual(clarifyBackgroundSubagent({ userId: 1, chatId: 2 }, 'Wrong chat'), { status: 'idle' });
  assert.deepEqual(clarifyBackgroundSubagent({ userId: 1, chatId: 1 }, 'Stale ID', 'old-worker'), { status: 'idle' });
  assert.deepEqual(clarifyBackgroundSubagent({ userId: 1, chatId: 1 }, 'Edited assignment', start.subagent_id), {
    status: 'updated', subagent_id: start.subagent_id,
  });
  userTurn.abort();
  initial.resolve({ response: { choices: [{ message: {
    role: 'assistant',
    tool_calls: [{ id: 'old-proposal', function: { name: 'inspect_fixture', arguments: '{}' } }],
  } }] } });

  const result = await ready.promise;
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].slice(1), [
    { role: 'user', content: 'Задача: Original assignment' },
    { role: 'user', content: 'Edited assignment' },
  ]);
  assert.equal(result.subagentId, start.subagent_id);
  assert.ok(result?.status === 'completed');
  assert.equal(result.result.answer, 'Revised answer');
  assert.equal(result.result.toolCallsHistory.length, 0);
  assert.equal(clarifyBackgroundSubagent({ userId: 1, chatId: 1 }, 'Too late').status, 'idle');
});

test('cancellation aborts shared tools and reports cancelled instead of completion', async () => {
  const toolStarted = deferred<void>();
  const toolEnded = deferred<string>();
  const nextReady = deferred<BackgroundSubagentResult>();
  let toolSignal: AbortSignal | undefined;
  let cancelledNotifications = 0;
  init(async (_mode, request) => {
    const messages = request.messages as Array<{ content: string }>;
    if (messages[1].content.includes('Next assignment')) return reply('Next answer');
    return { response: { choices: [{ message: {
      role: 'assistant',
      tool_calls: [{ id: 'approved-tool', function: { name: 'inspect_fixture', arguments: '{}' } }],
    } }] } };
  }, async (user, _offset, name, _args, _ai, _images, _display, _desktop, _map, _macros, signal, extra, _reject, _userImages, billingUserId) => {
    assert.equal(name, 'inspect_fixture');
    assert.equal(user.id, 9);
    assert.equal(billingUserId, 10);
    assert.equal(extra?.chatId, 2);
    toolSignal = signal;
    toolStarted.resolve();
    return toolEnded.promise;
  });

  const ctx = { chatId: 2, userId: 9, billingUser: { id: 10 } as RunnerUser, isDesktop: false, timezoneOffset: 0 };
  const start = startBackgroundSubagent(ctx, { agent, task: 'Cancelable assignment', ctx }, { onResult: outcome => { if (outcome.status === 'cancelled') cancelledNotifications++; } });
  await toolStarted.promise;
  assert.deepEqual(cancelBackgroundSubagent({ userId: 9, chatId: 2 }, 'old-id'), { status: 'idle' });
  assert.deepEqual(cancelBackgroundSubagent({ userId: 9, chatId: 2 }, start.subagent_id), { status: 'cancelled', subagent_id: start.subagent_id });
  assert.equal(toolSignal?.aborted, true);
  assert.deepEqual(clarifyBackgroundSubagent({ userId: 9, chatId: 2 }, 'Too late'), { status: 'idle' });
  await new Promise(resolve => setImmediate(resolve));

  const next = startBackgroundSubagent(ctx, { agent, task: 'Next assignment', ctx }, { onResult: nextReady.resolve });
  assert.equal(next.status, 'started');
  toolEnded.resolve('Late tool response');
  const result = await nextReady.promise;
  assert.equal(cancelledNotifications, 1);
  assert.equal(result.subagentId, next.subagent_id);
  assert.ok(result?.status === 'completed');
  assert.equal(result.result.answer, 'Next answer');
});

test('clarification during a tool call preserves completed work in the next request', async () => {
  const toolStarted = deferred<void>();
  const toolEnded = deferred<string>();
  const ready = deferred<BackgroundSubagentResult>();
  const requests: Array<Array<{ role: string; content: string }>> = [];
  init(async (_mode, request) => {
    requests.push(structuredClone(request.messages as Array<{ role: string; content: string }>));
    if (requests.length > 1) return reply('Reused the inspection');
    return { response: { choices: [{ message: {
      role: 'assistant',
      tool_calls: [{ id: 'inspection', function: { name: 'inspect_fixture', arguments: '{}' } }],
    } }] } };
  }, async () => {
    toolStarted.resolve();
    return toolEnded.promise;
  });

  const ctx = { chatId: 3, userId: 1, isDesktop: false, timezoneOffset: 0 };
  const start = startBackgroundSubagent(ctx, { agent, task: 'Inspect fixture', ctx }, { onResult: ready.resolve });
  await toolStarted.promise;
  assert.equal(clarifyBackgroundSubagent({ userId: 1, chatId: 3 }, 'Summarize in one sentence', start.subagent_id).status, 'updated');
  toolEnded.resolve('Inspection details');
  const result = await ready.promise;

  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].slice(-2), [
    { role: 'tool', content: 'Inspection details', tool_call_id: 'inspection' },
    { role: 'user', content: 'Summarize in one sentence' },
  ]);
  assert.equal(result.subagentId, start.subagent_id);
  assert.ok(result?.status === 'completed');
  assert.equal(result.result.toolCallsHistory.length, 1);
});

test('a pending worker confirmation blocks only its chat until cancellation', async () => {
  const ctx = { chatId: 4, userId: 11, isDesktop: false, timezoneOffset: 0 };
  const toolStarted = deferred<void>();
  const confirmationId = 'worker-read-confirmation';
  let resolution: Promise<string> | undefined;
  init(async () => ({ response: { choices: [{ message: {
    role: 'assistant',
    tool_calls: [{ id: 'inspection', function: { name: 'inspect_fixture', arguments: '{}' } }],
  } }] } }), async (user, _offset, _name, _args, _ai, _images, _display, _desktop, _map, _macros, signal) => {
    resolution = new Promise<string>((resolve, reject) => {
      registerPendingPcConfirmation(confirmationId, {
        userId: user.id,
        chatId: ctx.chatId,
        kind: 'file_action',
        label: 'Fixture inspection',
        payload: { ipcType: 'read_file', ipcPayload: { file_path: 'fixture.txt' } },
        resolve,
        reject,
        createdAt: Date.now(),
      }, signal);
    });
    toolStarted.resolve();
    return resolution;
  });

  const start = startBackgroundSubagent(ctx, { agent, task: 'Inspect fixture', ctx });
  await toolStarted.promise;
  assert.ok(getPendingPcConfirmation(confirmationId));
  const released: number[] = [];
  const wait = (chatId: number) => waitForNoPendingPcConfirmations(ctx.userId, chatId).then(() => released.push(chatId));
  const cleared = wait(ctx.chatId);
  const other = wait(ctx.chatId + 1);
  await Promise.resolve();
  assert.deepEqual(released, [ctx.chatId + 1]);
  assert.equal(cancelBackgroundSubagent(ctx, start.subagent_id).status, 'cancelled');

  assert.equal(getPendingPcConfirmation(confirmationId), undefined);
  assert.ok(resolution);
  await assert.rejects(resolution, { message: 'operation_cancelled' });
  await Promise.all([cleared, other]);
  assert.deepEqual(released, [ctx.chatId + 1, ctx.chatId]);
  assert.equal(clarifyBackgroundSubagent(ctx, 'After cancel').status, 'idle');
});

test('ordinary background subagents run concurrently by id and results stay in their scope', async () => {
  const release = deferred<void>();
  const firstResult = deferred<BackgroundSubagentResult>();
  const secondResult = deferred<BackgroundSubagentResult>();
  init(async () => { await release.promise; return reply('Background fixture answer'); });
  const scope = { chatId: 5, userId: 1, viewId: 'desk' };
  const ctx = { chatId: 5, userId: 1, isDesktop: false, timezoneOffset: 0 };
  const first = startBackgroundSubagent(scope, { agent, task: 'First task', ctx }, { onResult: firstResult.resolve });
  const second = startBackgroundSubagent(scope, { agent, task: 'Second task', ctx }, { onResult: secondResult.resolve });
  assert.equal(first.status, 'started');
  assert.equal(second.status, 'started');
  assert.notEqual(first.subagent_id, second.subagent_id);
  assert.equal(clarifyBackgroundSubagent(scope, 'Which task?').status, 'id_required');
  assert.equal(getBackgroundSubagentStatus({ ...scope, viewId: 'other' }, first.subagent_id).status, 'missing');
  assert.equal(getBackgroundSubagentStatus(scope, first.subagent_id).status, 'working');
  release.resolve();
  await Promise.all([firstResult.promise, secondResult.promise]);
  assert.equal(getBackgroundSubagentStatus(scope, first.subagent_id).status, 'completed');
  assert.equal(getBackgroundSubagentStatus({ ...scope, userId: 2 }, second.subagent_id).status, 'missing');
});

type RunnerUser = NonNullable<Parameters<typeof startBackgroundSubagent>[1]['ctx']['billingUser']>;
