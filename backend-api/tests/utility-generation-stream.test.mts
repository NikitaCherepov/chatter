import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-utility-stream-'));
process.env.API_DB_PATH = path.join(directory, 'test.sqlite');
const { db } = await import('../src/db.js');
const prefs = await import('../src/services/player-instructions.js');
const { createUserChat } = await import('../src/services/chats.js');
const { runPreferenceAgent } = await import('../src/services/player-instructions-agent.js');
const { registerPlayerInstructionRoutes } =
  await import('../src/services/player-instructions-routes.js');
const { readAiStream } = await import('../../desktop-app/src/renderer/lib/theme-ai-stream.ts');
const form = {
  id: 'questions',
  title: 'Preferences',
  questions: [{ id: 'style', type: 'text', label: 'Style?' }],
};
let server: any;
try {
  db.prepare("INSERT INTO users(id,name,status) VALUES(601,'Owner','approved')").run();
  const target = { scope: 'chat' as const, target_id: createUserChat(601, 'Stream test') };
  let release: () => void = () => {},
    aborted: () => void = () => {};
  let waiting = false,
    failure = false;
  const app = express();
  app.use(express.json());
  registerPlayerInstructionRoutes(app, () => 601, {
    complete: async (userId, modelId, system, input, options) =>
      runPreferenceAgent(userId, modelId, system, input, options, async (params) => {
        assert.equal(params.preferredModel, 'selected-model');
        assert.equal(params.maxTokens, null);
        if (failure) throw new Error('private upstream credentials must not leak');
        await params.onReasoningStream?.('Planning questions');
        await params.onToolStatus?.('Reading preferences');
        await params.onStreamToken?.('{"id":');
        if (waiting)
          await new Promise<void>((resolve, reject) => {
            release = resolve;
            params.signal!.addEventListener(
              'abort',
              () => {
                aborted();
                reject(new DOMException('Stopped', 'AbortError'));
              },
              { once: true },
            );
          });
        const text = options?.stage === 'instructions' ? 'New draft' : JSON.stringify(form);
        return {
          finalText: text,
          aborted: false,
          toolCalls: [],
          iterations: [],
          usage: null,
          usageCalls: [],
        };
      }),
  });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/v1/player-instructions/surveys`;
  const post = (url: string, body: any, controller?: AbortController, stream = true) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(stream ? { Accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify(body),
      signal: controller?.signal,
    });
  const body = { ...target, brief: 'Style', model_id: 'selected-model' };

  waiting = true;
  const controller = new AbortController();
  const response = await post(base, body, controller);
  assert.match(response.headers.get('content-type')!, /text\/event-stream/);
  const events: any[] = [];
  let progressSeen: () => void = () => {};
  const progress = new Promise<void>((resolve) => {
    progressSeen = resolve;
  });
  const resultPromise = readAiStream<any>(
    response.body!,
    (event) => {
      events.push(event);
      if (event.type === 'text') progressSeen();
    },
    controller.signal,
  );
  await progress;
  assert.equal(
    prefs.listPlayerSurveys(601, target).length,
    0,
    'progress arrives before generation commits',
  );
  assert(events.some((e) => e.type === 'reasoning'));
  assert(events.some((e) => e.type === 'status' && e.text === 'Reading preferences'));
  release();
  const result = await resultPromise;
  assert.equal(result.survey.questionnaire.title, 'Preferences');

  const cancel = new AbortController();
  const stopped = new Promise<void>((resolve) => {
    aborted = resolve;
  });
  const pending = await post(base, body, cancel);
  const reader = pending.body!.getReader();
  await reader.read();
  cancel.abort();
  await reader.cancel().catch(() => {});
  await stopped;
  // Wait for the route's finally to release the existing per-user generation lock.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    prefs.listPlayerSurveys(601, target).length,
    1,
    'canceled creation leaves no incomplete survey',
  );

  waiting = false;
  const plain = await post(base, body, undefined, false);
  assert.equal(plain.status, 200);
  assert.match(plain.headers.get('content-type')!, /application\/json/);
  assert.equal((await plain.json()).survey.questionnaire.title, 'Preferences');
  const parent = result.survey;
  const answer = await post(`${base}/${parent.id}/answers`, { answers: { style: 'Concise' } });
  const answered = await readAiStream<any>(answer.body!, () => {}, new AbortController().signal);
  assert.equal(answered.survey.draft, 'New draft');
  assert.equal(prefs.getPlayerInstructions(601, target).text, '', 'streamed draft is not applied');

  waiting = true;
  const cancelDraft = new AbortController();
  const draftStopped = new Promise<void>((resolve) => {
    aborted = resolve;
  });
  const regen = await post(`${base}/${parent.id}/regenerate`, {}, cancelDraft);
  const regenReader = regen.body!.getReader();
  await regenReader.read();
  cancelDraft.abort();
  await regenReader.cancel().catch(() => {});
  await draftStopped;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    prefs.listPlayerSurveys(601, target).find((s: any) => s.id === parent.id)?.draft,
    'New draft',
    'stop retains previous draft and answers',
  );

  waiting = false;
  failure = true;
  const failed = await post(base, body);
  await assert.rejects(
    () => readAiStream(failed.body!, () => {}, new AbortController().signal),
    /player_instructions_failed/,
  );
  const invalid = await post(base, { ...target, brief: 2 }, undefined, false);
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, 'bad_survey_request');
  console.log(
    'PASS utility streaming: live progress, JSON compatibility, disconnect cancellation, no partial surveys, retained drafts, explicit apply, sanitized errors',
  );
} finally {
  server?.closeAllConnections();
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
