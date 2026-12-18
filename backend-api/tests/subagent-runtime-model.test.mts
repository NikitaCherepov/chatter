import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-subagent-runtime-model-'));
process.env.API_DB_PATH = path.join(directory, 'test.sqlite');
process.env.ENCRYPTION_KEY = 'test-subagent-runtime-model';
for (const key of ['TIMEWEB_API_KEY', 'TIMEWEB_LITE_API_KEY', 'TIMEWEB_VISION_API_KEY',
  'TIMEWEB_LITE_VISION_API_KEY', 'TIMEWEB_PRO_ENDPOINTS', 'TIMEWEB_LITE_ENDPOINTS', 'MODELS_MANUAL']) {
  process.env[key] = '';
}

type VoiceRequest = { tools?: Array<{ function: { name: string } }>; messages: Array<{ content: string }> };
const chatRequests: unknown[] = [];
const server = http.createServer(async (req, res) => {
  let data = '';
  for await (const chunk of req) data += chunk;
  const body = JSON.parse(data);
  chatRequests.push(body);
  const completedTool = body.messages.some((message: { role: string }) => message.role === 'tool');
  const message = completedTool
    ? { role: 'assistant', content: 'Chat fixture result' }
    : { role: 'assistant', content: null, tool_calls: [{
      id: 'fixture-call', type: 'function',
      function: { name: 'spawn_subagent', arguments: JSON.stringify({ task: 'From chat', max_loops: 1 }) },
    }] };
  if (body.stream) {
    const delta = {
      ...message,
      ...(!completedTool ? { tool_calls: message.tool_calls?.map((call, index) => ({ ...call, index })) } : {}),
    };
    const event = { choices: [{
      index: 0, delta, finish_reason: completedTool ? 'stop' : 'tool_calls',
    }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    id: 'fixture', object: 'chat.completion', model: body.model,
    choices: [{ index: 0, message, finish_reason: completedTool ? 'stop' : 'tool_calls' }],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
  }));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const baseUrl = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1';
const dbModule = await import('../src/db.js');
const { db } = dbModule;
const modelSettings = await import('../src/services/model-settings.js');
const { withModelActor, currentModelActor } = await import('../src/services/model-access.js');
const intervals: ReturnType<typeof setInterval>[] = [];
const originalInterval = globalThis.setInterval;
globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
  const timer = originalInterval(...args);
  intervals.push(timer);
  return timer;
}) as typeof setInterval;
const ai = await import('../src/services/ai.js');
globalThis.setInterval = originalInterval;
const { callRuntimeTool } = await import('../src/services/runtime-services.js');
const { initSubagentRunner } = await import('../src/services/subagents/runner.js');
const { getUserById } = await import('../src/services/chats.js');
const { updateChatMemorySettings } = await import('../src/services/memory-foundation.js');

const selections: Array<{ model: string | null; reasoning: unknown; actor?: number }> = [];
initSubagentRunner({
  runCompletion: async (route, _payload, manualModel, signal, reasoning) => {
    assert.equal(route, 'pro');
    signal?.throwIfAborted();
    selections.push({ model: manualModel?.id ?? null, reasoning, actor: currentModelActor()?.userId });
    return { response: { choices: [{ message: { role: 'assistant', content: 'Subagent fixture answer' } }] } } as never;
  },
  runTool: ai.runTool,
  throwIfAborted: ai.throwIfAborted,
  withAbort: ai.withAbort,
  toolDefinitions: ai.toolDefinitions,
  modelSupportsVision: ai.modelSupportsVision,
  normalizeTokenUsage: ai.normalizeTokenUsage,
});

const setPreference = (id: number, model: string | null, reasoning: string | null) =>
  db.prepare('UPDATE users SET subagent_mode = ?, subagent_reasoning_level = ? WHERE id = ?').run(model, reasoning, id);
const spawn = { task: 'Isolated fixture task', tools: [], max_loops: 1 };
const invoke = { task: 'Isolated fixture task', agent: 'file_converter' };
const signal = () => new AbortController().signal;
try {
  db.prepare("INSERT INTO users (id,name,status,is_admin) VALUES (81,'Allowed','approved',1), (82,'Denied','approved',1)").run();
  const apiKeyId = modelSettings.importModelKey('Fixture', 'not-a-real-api-key');
  const model = { id: 'auto-card', uniqueId: 'auto-model', model: 'auto-provider', baseUrl, apiKeyId, supportsTools: true };
  const manual = { ...model, id: 'manual-card', uniqueId: 'subagent-manual', model: 'manual-provider',
    accessMode: 'selected', allowedUserIds: [81] };
  modelSettings.updateModelSettings({
    proModels: [model], liteModels: [model], manualModels: [manual],
    visionModel: { id: 'vision', uniqueId: 'vision', baseUrl: '', model: '', apiKeyId: null },
  });
  ai.refreshConfiguredModels();

  setPreference(81, 'subagent-manual', 'high');
  const chatId = Number(db.prepare("INSERT INTO user_chats (user_id,title) VALUES (81,'Owner chat')").run().lastInsertRowid);
  const otherChat = Number(db.prepare("INSERT INTO user_chats (user_id,title) VALUES (82,'Other chat')").run().lastInsertRowid);
  for (const [tool, params] of [['spawn_subagent', spawn], ['invoke_subagent', invoke]] as const) {
    const result = await callRuntimeTool(81, tool, params, signal(), chatId) as { status: string };
    assert.equal(result.status, 'success');
    assert.deepEqual(selections.at(-1), { model: 'subagent-manual', reasoning: 'high', actor: 81 });
  }

  await ai.sendMessageThroughAi(81, 'Delegate this fixture request', chatId, {
    isDesktop: true, forcePro: true, skipHistory: true, skipUserHistory: true, countAsUserMessage: false,
  });
  assert.equal(selections.length, 3, 'ordinary chat actually ran the subagent');
  assert.deepEqual(selections.at(-1), { model: 'subagent-manual', reasoning: 'high', actor: 81 });
  assert.ok(chatRequests.length >= 2, 'chat consumed the returned tool result');

  setPreference(82, 'subagent-manual', 'low');
  for (const [tool, params] of [['spawn_subagent', spawn], ['invoke_subagent', invoke]] as const) {
    await assert.rejects(callRuntimeTool(82, tool, params, signal()), /model_access_denied/);
    await assert.rejects(callRuntimeTool(81, tool, params, signal(), otherChat), /runtime_chat_unavailable/);
  }
  assert.equal(selections.length, 3);
  assert.equal(getUserById(82)?.subagent_mode, 'subagent-manual', 'denied known model is not silently reset');
  assert.throws(() => withModelActor({ userId: 82, isAdmin: true },
    () => ai.resolveSubagentModelPolicy(getUserById(81)!)), /model_access_denied/,
  'room model access uses the actor, not the owner whose preference is read');

  db.prepare('UPDATE users SET feature_flags = ? WHERE id = 81').run(JSON.stringify({ disable_adhoc_subagents: true }));
  const beforeAccountRestriction = chatRequests.length;
  await ai.sendMessageThroughAi(81, 'Continue after a report', chatId, {
    isDesktop: true, isVoice: true, conversationMode: true, skipHistory: true, skipUserHistory: true, countAsUserMessage: false,
  });
  const followup = chatRequests.slice(beforeAccountRestriction) as VoiceRequest[];
  assert.ok(followup.length > 0);
  for (const call of followup) {
    assert.equal(call.tools?.length ?? 0, 0);
    assert.match(call.messages[0].content, /ad-hoc subagents are disabled in the account settings/);
  }
  db.prepare('UPDATE users SET feature_flags = ? WHERE id = 81').run('{}');

  updateChatMemorySettings(81, chatId, { roleplay_mode: 1 });
  for (const [tool, params] of [['spawn_subagent', spawn], ['invoke_subagent', invoke]] as const) {
    await assert.rejects(callRuntimeTool(81, tool, params, signal(), chatId), /runtime_tool_unavailable/);
  }
  const beforeRestrictedVoice = chatRequests.length;
  await ai.sendMessageThroughAi(81, 'Restricted voice request', chatId, {
    isDesktop: true, isVoice: true, conversationMode: true, skipHistory: true, skipUserHistory: true, countAsUserMessage: false,
  });
  const restrictedVoiceCalls = chatRequests.slice(beforeRestrictedVoice) as VoiceRequest[];
  assert.ok(restrictedVoiceCalls.length > 0);
  for (const call of restrictedVoiceCalls) {
    assert.ok(!call.tools?.some(tool => /^(spawn|clarify|cancel)_subagent$/.test(tool.function.name)));
    assert.ok(call.messages[0].content.includes('background work is unavailable because roleplay mode'));
    assert.ok(call.messages[0].content.includes('[CONVERSATION MODE]'));
  }
  assert.equal(selections.length, 3, 'restricted chat cannot trigger the subagent');

  setPreference(81, 'removed-model', 'auto');
  assert.equal((await callRuntimeTool(81, 'spawn_subagent', spawn, signal()) as { status: string }).status, 'success');
  assert.deepEqual(selections.at(-1), { model: null, reasoning: null, actor: 81 });
  assert.equal(getUserById(81)?.subagent_mode, 'auto');
  setPreference(81, 'auto', 'low');
  assert.equal((await callRuntimeTool(81, 'invoke_subagent', invoke, signal()) as { status: string }).status, 'success');
  assert.deepEqual(selections.at(-1), { model: null, reasoning: 'low', actor: 81 });

  setPreference(81, 'another-removed-model', 'low');
  const outdated = getUserById(81)!;
  setPreference(81, 'subagent-manual', 'high');
  assert.equal(ai.resolveSubagentModelPolicy(outdated).modelSelectionReset, true);
  assert.equal(getUserById(81)?.subagent_mode, 'subagent-manual', 'reset cannot erase a newer choice');
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(callRuntimeTool(81, 'spawn_subagent', spawn, abort.signal), { name: 'AbortError' });
  assert.equal(selections.length, 5);
  setPreference(81, 'subagent-manual', 'high');
  const background = await callRuntimeTool(81, 'invoke_subagent', { ...invoke, background: true }, signal()) as { status: string; subagent_id: string };
  assert.equal(background.status, 'started');
  const args = { subagent_id: background.subagent_id };
  assert.deepEqual(await callRuntimeTool(82, 'get_subagent_status', args, signal()), { status: 'missing' });
  await assert.rejects(callRuntimeTool(81, 'get_subagent_status', args, signal(), chatId), /runtime_tool_unavailable/);
  updateChatMemorySettings(81, chatId, { roleplay_mode: 0 });
  assert.deepEqual(await callRuntimeTool(81, 'get_subagent_status', args, signal(), chatId), { status: 'missing' });
  const deadline = AbortSignal.timeout(2_000);
  let backgroundStatus = await callRuntimeTool(81, 'get_subagent_status', args, signal()) as { status: string; answer?: string };
  while (backgroundStatus.status === 'working') {
    deadline.throwIfAborted();
    await new Promise(resolve => setImmediate(resolve));
    backgroundStatus = await callRuntimeTool(81, 'get_subagent_status', args, signal()) as typeof backgroundStatus;
  }
  assert.equal(backgroundStatus.status, 'completed');
  assert.equal(backgroundStatus.answer, 'Subagent fixture answer');
  assert.deepEqual(selections.at(-1), { model: 'subagent-manual', reasoning: 'high', actor: 81 });

  const quotaUser = 83;
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`INSERT INTO users (id,name,status,weekly_tokens_quota,weekly_tokens_used,weekly_window_started_at)
    VALUES (?, 'Quota fixture', 'approved', 10, 10, ?)`).run(quotaUser, now);
  const quotaCalls: Array<{ hasTools: boolean; quotaFinalization: boolean; model: string | null }> = [];
  let budgetMode = false;
  initSubagentRunner({
    runCompletion: async (_route, payload, manualModel) => {
      const messages = payload.messages as Array<{ content: string }>;
      const quotaFinalization = messages.some(message =>
        String(message.content).startsWith('The token quota has been exhausted.'));
      quotaCalls.push({ hasTools: Array.isArray(payload.tools), quotaFinalization, model: manualModel?.id ?? null });
      return {
        response: {
          choices: [{ message: {
            role: 'assistant',
            content: quotaFinalization ? 'Quota fixture partial answer' : '',
            // A provider ignoring tools-disabled finalization must not cause another tool call.
            tool_calls: [{ id: 'fixture-quota-tool', type: 'function', function: { name: 'get_user_time', arguments: '{}' } }],
          } }],
          usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
        },
        usedModel: manualModel?.id ?? 'auto-model',
        usedUniqueId: manualModel?.id ?? 'auto-model',
        actualCostUsd: budgetMode ? 0.02 : null,
      } as never;
    },
    runTool: ai.runTool,
    throwIfAborted: ai.throwIfAborted,
    withAbort: ai.withAbort,
    toolDefinitions: ai.toolDefinitions,
    modelSupportsVision: ai.modelSupportsVision,
    normalizeTokenUsage: ai.normalizeTokenUsage,
  });
  const quotaSpawn = { task: 'Quota fixture task', tools: ['get_user_time'], max_loops: 5 };
  await assert.rejects(callRuntimeTool(quotaUser, 'spawn_subagent', quotaSpawn, signal()), /quota_exceeded/);
  await assert.rejects(callRuntimeTool(quotaUser, 'invoke_subagent', invoke, signal()), /quota_exceeded/);
  assert.equal(quotaCalls.length, 0, 'preflight must prevent model calls for either delegate');
  assert.ok(await callRuntimeTool(quotaUser, 'get_user_time', {}, signal()), 'no-model reads remain available');

  db.prepare('UPDATE users SET weekly_tokens_used = 0 WHERE id = ?').run(quotaUser);
  const tokensResult = await callRuntimeTool(quotaUser, 'spawn_subagent', quotaSpawn, signal()) as { answer: string };
  assert.equal(tokensResult.answer, 'Quota fixture partial answer');
  assert.deepEqual(quotaCalls.splice(0), [
    { hasTools: true, quotaFinalization: false, model: null },
    { hasTools: false, quotaFinalization: true, model: null },
  ], 'charged tokens trigger one tool-free finalization');

  const { DEFAULT_PLAN_LIMITS, savePlanLimitsToDb } = await import('../src/services/plan-limits.js');
  savePlanLimitsToDb({ ...DEFAULT_PLAN_LIMITS, free: { ...DEFAULT_PLAN_LIMITS.free, billing_mode: 'budget' } });
  db.prepare("UPDATE users SET plan='free', weekly_cost_used = 0, weekly_cost_quota = 0.01 WHERE id = ?").run(quotaUser);
  budgetMode = true;
  const budgetResult = await callRuntimeTool(quotaUser, 'invoke_subagent', invoke, signal()) as { answer: string };
  assert.equal(budgetResult.answer, 'Quota fixture partial answer');
  assert.deepEqual(quotaCalls.splice(0), [
    { hasTools: true, quotaFinalization: false, model: null },
    { hasTools: false, quotaFinalization: true, model: null },
  ], 'charged USD triggers the same finalization as charged tokens');
  await assert.rejects(callRuntimeTool(quotaUser, 'invoke_subagent', invoke, signal()), /quota_exceeded/);
  assert.equal(quotaCalls.length, 0);
  console.log('PASS shared subagent model settings for chat, invoke and spawn; permissions, context and stale reset');
} finally {
  for (const timer of intervals) clearInterval(timer);
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
