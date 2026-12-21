import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-compaction-runtime-'));
process.env.API_DB_PATH = path.join(directory, 'test.db');
process.env.ENCRYPTION_KEY = 'compaction-test-only';
for (const key of [
  'TIMEWEB_API_KEY',
  'TIMEWEB_LITE_API_KEY',
  'TIMEWEB_VISION_API_KEY',
  'TIMEWEB_LITE_VISION_API_KEY',
  'TIMEWEB_PRO_ENDPOINTS',
  'TIMEWEB_LITE_ENDPOINTS',
  'MODELS_MANUAL',
])
  process.env[key] = '';
let mode = 'midturn',
  mainCalls = 0,
  summaryCalls = 0,
  overflowed = false;
const requests: any[] = [];
const partialReply = 'The first build check is complete.';
let onFirstInterruptedRequest: (() => void) | undefined;
let heldResponseFinished = false;
let conversationReply: ((body: any) => Promise<any>) | undefined;
const upstream = http.createServer(async (req, res) => {
  let data = '';
  for await (const chunk of req) data += chunk;
  const body = JSON.parse(data);
  requests.push(body);
  const summary = String(body.messages[0]?.content).startsWith('Summarize the older part');
  if (summary) summaryCalls++;
  else mainCalls++;
  if (((mode === 'overflow' && !summary) || (mode === 'summary-overflow' && summary)) && !overflowed) {
    overflowed = true;
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: { message: 'maximum context length exceeded', code: 'context_length_exceeded' },
      }),
    );
    return;
  }
  if (mode === 'summary-fails' && summary) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: { message: 'Summary temporarily unavailable', code: 'bad_request' },
      }),
    );
    return;
  }
  const first = mainCalls === 1;
  if (!summary && first && ['interrupt-text', 'interrupt-empty'].includes(mode)) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.flushHeaders();
    if (mode === 'interrupt-text') {
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: partialReply }, finish_reason: null }] })}\n\n`);
    }
    onFirstInterruptedRequest?.();
    const timer = setTimeout(() => {
      heldResponseFinished = true;
      res.end('data: [DONE]\n\n');
    }, 5000);
    res.on('close', () => clearTimeout(timer));
    return;
  }
  const message = conversationReply ? await conversationReply(body) : summary
    ? {
        role: 'assistant',
        content:
          mode === 'empty-summary'
            ? ''
            : 'FACTUAL RECAP: Inspecting the theme. Earlier requests and decisions preserved. Clock action must not be repeated.',
      }
    : first && ['midturn', 'summary-fails', 'empty-summary', 'interrupt-tool'].includes(mode)
      ? {
          role: 'assistant',
          content: 'Checking the clock before continuing.',
          tool_calls: [
            {
              id: 'clock-once',
              type: 'function',
              function: { name: 'get_user_time', arguments: '{}' },
            },
          ],
        }
      : { role: 'assistant', content: 'Work complete.' };
  const prompt = summary
    ? 250
    : first && ['midturn', 'summary-fails', 'postfinal', 'empty-summary'].includes(mode)
      ? 8500
      : 2000;
  const usage = { prompt_tokens: prompt, completion_tokens: 100, total_tokens: prompt + 100 };
  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const delta: any = { ...message };
    if (delta.tool_calls)
      delta.tool_calls = delta.tool_calls.map((tool: any, index: number) => ({ index, ...tool }));
    res.end(
      'data: ' +
        JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] }) +
        '\n\n' +
        'data: ' +
        JSON.stringify({
          choices: [
            { index: 0, delta: {}, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' },
          ],
        }) +
        '\n\n' +
        'data: ' +
        JSON.stringify({ choices: [], usage }) +
        '\n\ndata: [DONE]\n\n',
    );
  } else {
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
        usage,
      }),
    );
  }
});
await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
const { db } = await import('../src/db.js');
const settings = await import('../src/services/model-settings.js');
const timers: any[] = [];
const setIntervalOriginal = globalThis.setInterval;
globalThis.setInterval = ((...args: any[]) => {
  const timer = (setIntervalOriginal as any)(...args);
  timers.push(timer);
  return timer;
}) as any;
const ai = await import('../src/services/ai.js');
globalThis.setInterval = setIntervalOriginal;
const { initSubagentRunner } = await import('../src/services/subagents/runner.js');
initSubagentRunner({
  runCompletion: ai.runCompletion,
  runTool: ai.runTool,
  throwIfAborted: ai.throwIfAborted,
  withAbort: ai.withAbort,
  toolDefinitions: ai.toolDefinitions,
  modelSupportsVision: ai.modelSupportsVision,
  normalizeTokenUsage: ai.normalizeTokenUsage,
});
const chats = await import('../src/services/chats.js');
const summaries = await import('../src/services/context-summary.js');
try {
  db.prepare(
    "INSERT INTO users(id,name,status,is_admin,max_context_tokens,feature_flags) VALUES(81,'Context tester','approved',1,10000,?)",
  ).run(JSON.stringify({ disable_prompt_injection_protection: true }));
  const { updateMemoryPreferences } = await import('../src/services/memory-preferences.js');
  updateMemoryPreferences(81, { automatic_memory: false });
  const key = settings.importModelKey('Local test', 'fake-key');
  const model = {
    id: 'context-card',
    uniqueId: 'context-model',
    model: 'context-upstream',
    baseUrl: `http://127.0.0.1:${(upstream.address() as any).port}/v1`,
    apiKeyId: key,
    accessMode: 'all',
    supportsTools: true,
  };
  settings.updateModelSettings({
    proModels: [model],
    liteModels: [],
    manualModels: [model],
    visionModel: { id: 'vision', uniqueId: 'vision', model: '', baseUrl: '', apiKeyId: null },
  });
  ai.refreshConfiguredModels();
  const create = async () => {
    const id = chats.createUserChat(81, 'Existing long chat');
    await chats.appendChatMessage(81, id, 'user', 'Earlier theme requirement');
    await chats.appendChatMessage(81, id, 'assistant', 'Earlier decision');
    return id;
  };
  const options: any = {
    forcePro: true,
    preferredModel: 'context-model',
    allowedTools: ['get_user_time'],
    autoRejectHitl: true,
  };
  const { runChatSteps, getChatRunStatus, stopChatRun, enqueuePendingChatMessage, getPendingChatMessages,
    editPendingChatMessage, removePendingChatMessage, promotePendingChatMessage } = await import('../src/services/chat-runner.js');
  const step = (prompt: string) => ({ kind: 'default' as const, ownerUserId: 81, initiatorUserId: 81, prompt, options });
  const waitForRun = async (chatId: number) => {
    const deadline = Date.now() + 10000;
    while (getChatRunStatus(chatId).active && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert(!getChatRunStatus(chatId).active, 'chat queue should drain');
  };
  const prepareInterruption = (scenario: string) => {
    mode = scenario;
    mainCalls = 0;
    heldResponseFinished = false;
    requests.length = 0;
  };
  const timeline = (chatId: number) => chats.getChatMessages(81, chatId).map(m => [m.role, m.content]);

  // Hold a real subagent provider call open while another spoken turn uses the
  // same chat. Only the model is simulated; the queue, tools and SQLite are real.
  const { conversationOptions, conversationWorkerReady, deliverConversationWorkerResult, endConversationWork } = await import('../src/services/conversation-chat.js');
  const talkChat = await create();
  const events: any[] = [];
  const latch = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  };
  const { promise: workerEntered, resolve: markEntered } = latch();
  const { promise: releaseWorker, resolve: finishWorker } = latch();
  const { promise: reportSaved, resolve: markSaved } = latch();
  const { promise: reportReady, resolve: markReady } = latch();
  const onEvent = (e: Record<string, unknown>) => {
    events.push(e);
    if (e.type === 'chat_agent_done' && e.conversation_worker_result) markSaved();
    if (e.type === 'chat_conversation_worker_ready') markReady();
  };
  const speak = (prompt: string, voiceId: string, playback?: { stream_id: string; heard_text: string }) => runChatSteps(talkChat, [{
    ...step(prompt), options: { ...options, isVoice: true, clientViewId: 'desk', voiceRequestId: voiceId,
      ...conversationOptions(81, talkChat, 'desk', onEvent, playback) },
  }], onEvent);
  const talk = (content: string) => ({ role: 'assistant', content });
  let exposedWorkerTools: string[] | undefined;
  mode = 'conversation';
  conversationReply = async body => {
    const tools = (body.tools ?? []).map((t: any) => t.function.name);
    if (!tools.includes('spawn_subagent')) {
      exposedWorkerTools = tools;
      markEntered();
      await releaseWorker;
      return talk('The check is complete.');
    }
    if (body.messages.at(-1).role === 'tool') return talk('Checking.');
    const currentText = String(body.messages.at(-1).content);
    if (currentText.includes('Check the clock')) {
      assert.match(body.messages[0].content, /talking with the user live, by voice/);
      const delegate = body.tools.find((tool: any) => tool.function.name === 'spawn_subagent').function;
      assert.doesNotMatch(delegate.description, /\bget_user_time\b/);
      assert.deepEqual(Object.keys(delegate.parameters.properties), ['task']);
    }
    if (currentText.includes('Second question')) return talk('Second answer.');
    if (currentText.startsWith('Oh.')) {
      assert.ok(currentText.includes('The check is complete.'), 'an ordinary voice turn sees the finished worker report before automatic narration');
      return talk('I will let you know.');
    }
    if (currentText.includes('[Private conversation context]')) {
      assert.deepEqual(tools, ['spawn_subagent', 'clarify_subagent', 'cancel_subagent']);
      assert.ok(currentText.includes('The check is complete.'));
      assert.ok(body.messages.some((m: any) => m.content === 'Second question'));
      if (currentText.includes('I could not hear that')) {
        assert.ok(currentText.includes('"heard_text":""'));
        return talk('The clock check finished.');
      }
      return talk('I finished checking the clock.');
    }
    return { role: 'assistant', content: '', tool_calls: [
      { id: 'delegate', type: 'function', function: { name: 'spawn_subagent', arguments: JSON.stringify({ task: 'Check the clock.' }) } },
    ] };
  };
  const timeout = AbortSignal.timeout(15_000);
  const timedOut = new Promise<never>((_, reject) => timeout.addEventListener('abort', () => reject(new Error('conversation test timed out')), { once: true }));
  try {
    await Promise.race([Promise.all([speak('Check the clock', 'one'), workerEntered]), timedOut]);
    assert.deepEqual(exposedWorkerTools, ['get_user_time']);
    await Promise.race([speak('Second question', 'two'), timedOut]);
    assert.deepEqual(timeline(talkChat).slice(2), [
      ['user', 'Check the clock'], ['assistant', 'Checking.'], ['user', 'Second question'], ['assistant', 'Second answer.'],
    ]);
  } finally {
    finishWorker();
  }
  await Promise.race([reportReady, timedOut]);
  assert.deepEqual(timeline(talkChat).slice(6), [], 'ready reports stay private until the desktop requests a speaker turn');
  const workerReady = conversationWorkerReady(81, talkChat, 'desk');
  assert.ok(workerReady?.worker_id);
  await speak('Oh.', 'interjection');
  assert.equal(conversationWorkerReady(81, talkChat, 'desk')?.worker_id, workerReady.worker_id,
    'an incidental user turn cannot silently consume the ready report');
  assert.equal(conversationWorkerReady(81, talkChat, 'another-view'), undefined);
  assert.equal(deliverConversationWorkerResult(82, talkChat, workerReady.worker_id, 'desk', 'three', onEvent, 'context-model'), 'missing');
  assert.equal(deliverConversationWorkerResult(81, talkChat, workerReady.worker_id, 'another-view', 'three', onEvent, 'context-model'), 'missing');
  assert.equal(deliverConversationWorkerResult(81, talkChat, workerReady.worker_id, 'desk', 'three', onEvent, 'context-model'), 'started');
  assert.equal(deliverConversationWorkerResult(81, talkChat, workerReady.worker_id, 'desk', 'duplicate', onEvent, 'context-model'), 'busy');
  await Promise.race([reportSaved, timedOut]);
  assert.equal(conversationWorkerReady(81, talkChat, 'desk'), undefined);
  assert.deepEqual(timeline(talkChat).slice(6), [
    ['user', 'Oh.'], ['assistant', 'I will let you know.'], ['assistant', 'I finished checking the clock.'],
  ]);
  const reports = events.filter(e => e.type === 'chat_agent_done' && e.conversation_worker_result);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].view_id, 'desk');
  assert.equal(reports[0].voice_request_id, 'three');
  await Promise.race([speak('I could not hear that', 'four', { stream_id: reports[0].stream_id, heard_text: '' }), timedOut]);
  assert.ok(events.some(e => e.type === 'chat_conversation_playback_interrupted'
    && e.message.content === 'I finished checking the clock.'
    && e.message.usage.conversation_interrupted.heard_text === ''));
  assert.equal(timeline(talkChat).at(-1)?.[1], 'The clock check finished.');
  conversationReply = undefined;
  assert.throws(() => conversationOptions(82, talkChat, 'desk', onEvent), /personal_chat/);
  const nextTalk = conversationOptions(81, talkChat, 'desk', onEvent);
  nextTalk.onConversationWorkerResult({ subagentId: 'failed-attempt', status: 'failed', error: 'test' });
  nextTalk.onConversationReportDeliveryFailed(nextTalk.getConversationReports('failed-attempt'));
  assert.equal(conversationWorkerReady(81, talkChat, 'desk'), undefined, 'failed narration is suppressed for automatic delivery');
  assert.equal(nextTalk.getConversationReports().length, 1, 'a normal voice turn may still retry the report');
  endConversationWork(81, talkChat, 'another-view');
  assert.ok(nextTalk.isConversationActive());
  endConversationWork(81, talkChat, 'desk');
  assert.equal(nextTalk.isConversationActive(), false);
  assert.equal(nextTalk.getConversationReports().length, 0);
  console.log('PASS: scoped worker handoff, current speaker context, and recovery of a report interrupted before playback');

  const queuedChat = await create();
  prepareInterruption('interrupt-text');
  let queuedStream = '';
  let queueEdited = false;
  const queueEvents: any[] = [];
  const onQueueEvent = (event: Record<string, unknown>) => queueEvents.push(event);
  await runChatSteps(queuedChat, [step('Check the build')], event => {
    if (event.type === 'chat_agent_start') queuedStream = String(event.stream_id);
    if (event.type !== 'chat_agent_token' || event.text !== partialReply || queueEdited) return;
    queueEdited = true;
    enqueuePendingChatMessage(queuedChat, step('Original wording'), onQueueEvent, 'keep', queuedStream);
    enqueuePendingChatMessage(queuedChat, step('Original wording'), onQueueEvent, 'keep', queuedStream);
    editPendingChatMessage(queuedChat, 81, 'keep', 'Separate task', 'Original wording');
    enqueuePendingChatMessage(queuedChat, step('Withdraw this'), onQueueEvent, 'remove', queuedStream);
    removePendingChatMessage(queuedChat, 81, 'remove');
    enqueuePendingChatMessage(queuedChat, step('Windows only'), onQueueEvent, 'promote', queuedStream);
    promotePendingChatMessage(queuedChat, 81, 'promote', queuedStream);
    promotePendingChatMessage(queuedChat, 81, 'promote', queuedStream);
  });
  await waitForRun(queuedChat);
  assert(queueEdited);
  assert(!heldResponseFinished, 'promotion ends the unfinished provider response');
  assert.equal(mainCalls, 3);
  assert.deepEqual(timeline(queuedChat).slice(2), [
    ['user', 'Check the build'], ['assistant', partialReply], ['user', 'Windows only'],
    ['assistant', 'Work complete.'], ['user', 'Separate task'], ['assistant', 'Work complete.'],
  ]);
  assert.deepEqual(getPendingChatMessages(queuedChat, 81), []);
  const requestAfterSplit = requests[1].messages;
  assert.equal(requestAfterSplit.at(-2).content, partialReply);
  assert.equal(requestAfterSplit.at(-1).content, 'Windows only');
  assert.equal(queueEvents.filter(event => event.type === 'chat_agent_done').length, 2);

  for (const withOutput of [true, false]) {
    prepareInterruption(withOutput ? 'interrupt-text' : 'interrupt-empty');
    const regenerateChat = await create();
    const target = chats.getChatMessages(81, regenerateChat).at(-1)!;
    const events: any[] = [];
    let regenerateStream = '';
    let enqueued = false;
    const interrupt = () => {
      if (enqueued) return;
      enqueued = true;
      enqueuePendingChatMessage(regenerateChat, step('Use the debug build'), event => events.push(event), 'regen-now', regenerateStream, 'now');
      enqueuePendingChatMessage(regenerateChat, step('Use the debug build'), event => events.push(event), 'regen-now', regenerateStream, 'now');
    };
    if (!withOutput) onFirstInterruptedRequest = interrupt;
    try {
      await runChatSteps(regenerateChat, [{ ...step('Earlier theme requirement'), options: {
        ...options, regenerateFromHistory: true, regenerateMessageId: target.id, skipUserHistory: true,
      } }], event => {
        if (event.type === 'chat_agent_start') regenerateStream = String(event.stream_id);
        if (withOutput && event.type === 'chat_agent_token' && event.text === partialReply) interrupt();
      });
      await waitForRun(regenerateChat);
    } finally {
      onFirstInterruptedRequest = undefined;
    }
    assert(enqueued);
    assert(!heldResponseFinished, 'send now ends the unfinished regeneration');
    assert.equal(mainCalls, 2);
    const rows = chats.getChatMessages(81, regenerateChat);
    assert.equal(rows[1].id, target.id);
    assert.equal(rows[1].timeline_index, target.timeline_index);
    const expectedActive = withOutput ? partialReply : target.content;
    assert.deepEqual(timeline(regenerateChat), [
      ['user', 'Earlier theme requirement'], ['assistant', expectedActive],
      ['user', 'Use the debug build'], ['assistant', 'Work complete.'],
    ]);
    const variants = db.prepare('SELECT content FROM chat_message_variants WHERE message_id = ? ORDER BY variant_index').all(target.id);
    assert.deepEqual(variants, (withOutput ? [target.content, partialReply] : [target.content]).map(content => ({ content })));
    assert.equal(requests[1].messages.at(-2).content, expectedActive);
    assert.equal(requests[1].messages.at(-1).content, 'Use the debug build');
    if (withOutput) assert(!requests[1].messages.some((m: any) => m.content === target.content));
    assert.equal(events.filter(event => event.type === 'chat_agent_done').length, 1);
  }

  prepareInterruption('interrupt-tool');
  const toolChat = await create();
  let toolStream = '';
  let clockStarts = 0;
  await runChatSteps(toolChat, [step('Check the time')], event => {
    if (event.type === 'chat_agent_start') toolStream = String(event.stream_id);
    if (event.type !== 'chat_tool_status' || !(event.call as any)?.running || (event.call as any).name !== 'get_user_time') return;
    clockStarts++;
    if (clockStarts === 1) enqueuePendingChatMessage(toolChat, step('Use that result'), () => {}, 'tool-now', toolStream, 'now');
  });
  await waitForRun(toolChat);
  assert.equal(clockStarts, 1);
  assert.equal(mainCalls, 2, 'active tool finishes without another completion before the new turn');
  const toolRows = chats.getChatMessages(81, toolChat).slice(2);
  assert.deepEqual(toolRows.map(m => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(toolRows[1].tool_calls?.[0]?.id, 'clock-once');
  assert(toolRows[1].tool_calls?.[0]?.result_preview);
  assert.equal(toolRows[2].content, 'Use that result');
  assert.equal(requests[1].messages.filter((m: any) => m.role === 'tool' && m.tool_call_id === 'clock-once').length, 1);

  prepareInterruption('interrupt-text');
  const stoppedChat = await create();
  let stoppedStream = '';
  let stopped = false;
  await runChatSteps(stoppedChat, [step('Check the build')], event => {
    if (event.type === 'chat_agent_start') stoppedStream = String(event.stream_id);
    if (event.type !== 'chat_agent_token' || event.text !== partialReply || stopped) return;
    enqueuePendingChatMessage(stoppedChat, step('Pending work'), () => {}, 'stop', stoppedStream);
    stopped = stopChatRun(stoppedChat);
  });
  await waitForRun(stoppedChat);
  assert(stopped);
  assert(!heldResponseFinished, 'stop closes the unfinished provider response');
  assert.equal(mainCalls, 1);
  assert.deepEqual(getPendingChatMessages(stoppedChat, 81), []);
  assert(!timeline(stoppedChat).some(([, content]) => content === 'Pending work'));
  console.log('PASS: finish-and-send, queue mutations, regeneration, active tool and stop through SQLite and runner');

  prepareInterruption('midturn');
  summaryCalls = 0;
  const chat = await create();
  let started = 0;
  const result = await ai.sendMessageThroughAi(81, 'Continue editing the theme', chat, {
    ...options,
    onToolCall: (call: any) => {
      if (call.running) started++;
    },
  });
  assert.equal(
    result.reply_text.includes('Work complete.'),
    true,
    JSON.stringify({ reply: result.reply_text, mainCalls, summaryCalls }),
  );
  assert.equal(mainCalls, 2);
  assert.ok(summaryCalls > 0);
  assert.equal(started, 1, 'the completed tool is not run twice after compaction');
  const main = requests.filter(
    (body) => !String(body.messages[0]?.content).startsWith('Summarize the older part'),
  );
  assert.ok(
    main[1].messages.some((message: any) =>
      String(message.content).startsWith('[SUMMARY OF EARLIER CONVERSATION]'),
    ),
  );
  assert.ok(
    main[1].messages.some(
      (message: any) => message.role === 'tool' && message.tool_call_id === 'clock-once',
    ),
    'recent completed results are still available',
  );
  assert.ok(summaries.getContextSummary(81, chat));
  const snapshot = summaries.getContextSnapshot(81, chat)!;
  assert.ok(snapshot.messages.length > 0);
  assert.ok(chats.getChatMessages(81, chat).some((message) => message.archived));
  const saved = chats
    .getChatMessages(81, chat)
    .find((message) => message.id === result.message_id)!;
  assert.equal(
    saved.usage!.context_window!.afterTokens,
    2100,
    'utility summary usage cannot replace the MAIN measurement',
  );
  mainCalls = 0;
  requests.length = 0;
  mode = 'followup';
  await ai.sendMessageThroughAi(81, 'A follow-up', chat, options);
  const followup = requests.find(
    (body) => !String(body.messages[0]?.content).startsWith('Summarize the older part'),
  );
  assert.equal(
    followup.messages.filter(
      (message: any) => message.role === 'tool' && message.tool_call_id === 'clock-once',
    ).length,
    1,
    'reopening history does not resurrect/duplicate the original trace',
  );

  mode = 'empty-summary';
  mainCalls = 0;
  summaryCalls = 0;
  const priorRecap = summaries.getContextSummary(81, chat)!.content;
  const priorArchived = chats
    .getChatMessages(81, chat)
    .filter((message) => message.archived).length;
  const empty = await ai.sendMessageThroughAi(81, 'Preserve the last valid recap', chat, options);
  assert.equal(empty.aborted, true, 'generic runner fallback text must not become a recap');
  assert.equal(summaries.getContextSummary(81, chat)!.content, priorRecap);
  assert.equal(
    chats.getChatMessages(81, chat).filter((message) => message.archived).length,
    priorArchived,
  );

  mode = 'postfinal';
  mainCalls = 0;
  summaryCalls = 0;
  const postChat = await create();
  await ai.sendMessageThroughAi(81, 'A large final answer', postChat, options);
  assert.ok(
    summaries.getContextSummary(81, postChat),
    'post-response compaction saves the recap and tail together',
  );
  assert.equal(chats.getChatContextTokens(81, postChat).context_measurement_stale, true);
  mode = 'followup';
  await ai.sendMessageThroughAi(81, 'Next input', postChat, options);
  assert.equal(
    chats.getChatContextTokens(81, postChat).context_measurement_stale,
    false,
    'a new provider measurement refreshes a compacted window',
  );

  mode = 'overflow';
  mainCalls = 0;
  summaryCalls = 0;
  requests.length = 0;
  const retryChat = await create();
  await ai.sendMessageThroughAi(81, 'Continue after overflow', retryChat, options);
  assert.equal(mainCalls, 2, 'rejected request is retried once after compression');
  assert.ok(summaryCalls > 0);
  assert.ok(summaries.getContextSummary(81, retryChat));

  mode = 'summary-fails';
  mainCalls = 0;
  summaryCalls = 0;
  requests.length = 0;
  const failureChat = await create();
  const failed = await ai.sendMessageThroughAi(
    81,
    'Keep my history on failure',
    failureChat,
    options,
  );
  assert.equal(failed.aborted, true);
  assert.match(failed.reply_text, /Context summary failed/);
  assert.equal(summaries.getContextSummary(81, failureChat), null);
  assert.ok(chats.getChatMessages(81, failureChat).every((message) => !message.archived));
  assert.ok(
    chats
      .getChatMessages(81, failureChat)
      .some((message) => message.tool_calls?.some((call) => call.name === 'get_user_time')),
    'completed actions survive a failed summary',
  );

  mode = 'followup';
  db.prepare('UPDATE users SET max_context_tokens = 400000, max_context_tokens_limit = 400000 WHERE id = 81').run();
  const magnus = {
    ...model,
    id: 'magnus-card',
    uniqueId: 'magnus-test',
    model: 'celeris-1-magnus',
    baseUrl: 'https://inference.celeris.ai/celeris-1-magnus/v1',
  };
  settings.updateModelSettings({ manualModels: [model, magnus] });
  ai.refreshConfiguredModels();
  const magnusClient = ai.resolveManualModel(magnus.uniqueId, true, 81)!;
  magnusClient.client.baseURL = model.baseUrl;

  for (const [configuredModel, limit] of [[model, 65_536], [magnus, 16_384]] as const) {
    requests.length = 0;
    const result = await ai.sendMessageThroughAi(81, 'Continue a large task', await create(), {
      ...options,
      preferredModel: configuredModel.uniqueId,
    });
    assert.match(result.reply_text, /Work complete/);
    assert.equal(requests.at(-1).model, configuredModel.model);
    assert.equal(requests.at(-1).max_tokens, limit);
  }

  // A model reached through the shared completion path must also respect Magnus's limit.
  await ai.runCompletion('pro', {
    messages: [{ role: 'user', content: 'Continue' }],
    max_tokens: 65_536,
  }, magnusClient);
  assert.equal(requests.at(-1).model, magnus.model);
  assert.equal(requests.at(-1).max_tokens, 16_384);
  // All three summary entrypoints may request more than 4096 output tokens.
  // Exercise the real agent/completion transport rather than duplicating budget arithmetic.
  const summaryAgent = await import('../src/services/context-summary-agent.js');
  const summaryParams = {
    userId: 81, chatId: await create(), contextLimit: 128000,
    preferredModel: model.uniqueId, preferredModelDisplayName: 'Context model',
    reasoningLevel: null, modelSettings: null,
  };
  requests.length = 0;
  await summaryAgent.summarizeContextMessages(summaryParams, [{role:'user',content:'Keep the earlier decision. '.repeat(4000)}]);
  assert.equal(requests.at(-1).max_tokens, 12800, 'mid-turn recap has no fixed 4096 output cap');

  assert.equal(requests.length, 1, 'a long but accepted transcript needs one summary');
  const { saveContextSettings } = await import('../src/services/context-settings.js');
  saveContextSettings({ tailPercent: 21, summaryPercent: 12 });
  await summaryAgent.summarizeContextMessages(summaryParams, [{role:'user', content:'Custom budget'}]);
  assert.equal(requests.at(-1).max_tokens, 15360);
  saveContextSettings({ tailPercent: 15, summaryPercent: 10 });
  mode = 'summary-overflow';
  overflowed = false;
  requests.length = 0;
  await summaryAgent.summarizeContextMessages(summaryParams, [
    {role:'user', content:'alpha '.repeat(4000)}, {role:'assistant',content:'omega '.repeat(4000)},
  ]);
  assert.equal(requests.length, 3, 'one overflow then two summaries');
  assert.match(requests.at(-1).messages.at(-1).content, /FACTUAL RECAP/);
  mode = 'postfinal';
  db.prepare('UPDATE chat_messages SET archived=1 WHERE chat_id=?').run(summaryParams.chatId);
  await summaryAgent.prepareContextSummary(summaryParams);
  assert.equal(requests.at(-1).max_tokens, 12800, 'archived-history recap has no fixed 4096 output cap');

  const roomSummaryChat = await create();
  db.prepare("INSERT INTO users(id,name,status) VALUES(82,'Room reader','approved')").run();
  db.prepare('UPDATE user_chats SET room_enabled=1 WHERE id=?').run(roomSummaryChat);
  db.prepare('INSERT INTO chat_members(chat_id,user_id) VALUES(?,82)').run(roomSummaryChat);
  await summaryAgent.prepareRoomContextSummary({
    storageUserId:81, billingUserId:81, chatId:roomSummaryChat,
    throughTimelineIndex:2, contextLimit:128000,
    preferredModel:model.uniqueId, preferredModelDisplayName:'Context model',
    reasoningLevel:null, modelSettings:null,
  });
  assert.equal(requests.at(-1).max_tokens, 12800, 'room recap has no fixed 4096 output cap');
  assert.equal(summaries.getContextSummary(81, roomSummaryChat)?.content.startsWith('FACTUAL RECAP'), true);

  // A persistent theme agent uses the same provider and compactor, outside user_chats.
  const { runThemeAgent } = await import('../src/services/theme-ai.js');
  const ask = (input: string) => runThemeAgent(81, {
    sessionScope: 'quarter', sessionId: 'game:vera', systemPrompt: 'Vera',
    input, modelId: model.uniqueId,
  }, () => {}, new AbortController().signal);
  db.prepare('UPDATE users SET max_context_tokens=10000 WHERE id=81').run();
  mode = 'postfinal';
  conversationReply = undefined;
  mainCalls = summaryCalls = 0;
  await ask('event 149');
  await ask('event 150');
  assert.equal(summaryCalls, 1);
  assert.match(requests.at(-1).messages[1].content, /FACTUAL RECAP/);
  assert.equal(requests.at(-1).messages.at(-1).content, 'event 150');
  await ask('event 151');
  assert.equal(summaryCalls, 1);
  assert.deepEqual(requests.at(-1).messages.slice(-3).map((m:any)=>m.content),
    ['event 150', 'Work complete.', 'event 151']);

  console.log(
    'PASS: main loop, provider usage, context compaction, overflow retry, preserved history, and model output limits',
  );
} finally {
  timers.forEach(clearInterval);
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
