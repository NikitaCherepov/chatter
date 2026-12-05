import assert from 'node:assert/strict';
import fs from 'node:fs';
import { once } from 'node:events';
import ts from 'typescript';
import express from 'express';
const { utilityAiStream } = await import('../src/services/utility-ai-stream.ts');
const { readAiStream } = await import('../../desktop-app/src/renderer/lib/theme-ai-stream.ts');

// Execute the actual registered handler with a fake completion, never load the live server/DB.
const source = fs.readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
const start = source.indexOf("app.post('/api/v1/prompts/generate'");
const end = source.indexOf('// ── Internal:', start);
const code = ts.transpileModule(source.slice(start, end), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const app = express();
app.use(express.json());
let waiting = true,
  release: () => void = () => {},
  stopped: () => void = () => {},
  charges = 0,
  quota = false;
new Function(
  'app',
  'utilityAiStream',
  'accountIdFromRequest',
  'getUserById',
  'translateForLanguage',
  'resolveManualModel',
  'ensureUtilityAiQuota',
  'runCompletion',
  'chargeUtilityAiCompletion',
  'formatSafeError',
  'buildLocalizedAiError',
  code,
)(
  app,
  utilityAiStream,
  () => 12,
  () => ({ id: 12, preferred_model: 'chosen' }),
  () => 'Prompt',
  () => ({ id: 'chosen' }),
  () => {
    if (quota) throw Error('quota_exceeded');
  },
  async (
    _mode: any,
    payload: any,
    model: any,
    signal: AbortSignal,
    _reasoning: any,
    _settings: any,
    callbacks: any,
  ) => {
    assert.equal(model.id, 'chosen');
    assert.equal(payload.messages.length, 2);
    callbacks?.onReasoningToken?.('Thinking');
    callbacks?.onToken?.('Generated ');
    if (waiting)
      await new Promise<void>((resolve, reject) => {
        release = resolve;
        signal.addEventListener(
          'abort',
          () => {
            stopped();
            reject(new DOMException('Stopped', 'AbortError'));
          },
          { once: true },
        );
      });
    callbacks?.onToken?.('prompt');
    return { response: { choices: [{ message: { content: 'Generated prompt' } }] } };
  },
  () => {
    charges++;
  },
  () => 'safe',
  () => ({ error: 'quota_exceeded' }),
);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${(server.address() as any).port}/api/v1/prompts/generate`;
const request = (stream = true, signal?: AbortSignal) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(stream ? { Accept: 'text/event-stream' } : {}),
    },
    body: JSON.stringify({ instruction: 'Edit this', current_content: 'Original prompt' }),
    signal,
  });
try {
  const response = await request();
  let seen: () => void = () => {};
  const progress = new Promise<void>((resolve) => {
    seen = resolve;
  });
  const events: any[] = [];
  const resultPromise = readAiStream<any>(
    response.body!,
    (event) => {
      events.push(event);
      if (event.type === 'text') seen();
    },
    new AbortController().signal,
  );
  await progress;
  assert.equal(charges, 0);
  release();
  assert.equal((await resultPromise).generated_prompt, 'Generated prompt');
  assert.equal(charges, 1);
  assert(events.some((e) => e.type === 'reasoning'));
  const cancel = new AbortController();
  const abortSeen = new Promise<void>((resolve) => {
    stopped = resolve;
  });
  const canceled = await request(true, cancel.signal);
  await canceled.body!.getReader().read();
  cancel.abort();
  await abortSeen;
  assert.equal(charges, 1);
  waiting = false;
  assert.equal((await (await request(false)).json()).generated_prompt, 'Generated prompt');
  quota = true;
  const denied = await request();
  await assert.rejects(
    () => readAiStream(denied.body!, () => {}, new AbortController().signal),
    /quota_exceeded/,
  );
  const legacyDenied = await request(false);
  assert.equal(legacyDenied.status, 429);
  assert.equal((await legacyDenied.json()).error, 'quota_exceeded');
  console.log(
    'PASS actual prompt handler: live text/reasoning, cancellation to completion, selected model, final JSON compatibility and quota errors',
  );
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
