import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import sharp from 'sharp';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-theme-ai-'));
process.env.API_DB_PATH = path.join(directory, 'test.sqlite');
process.env.UPLOADS_DIR = path.join(directory, 'uploads');
const { db } = await import('../src/db.js');
const { runThemeAgent, generateThemeImage, registerThemeAiRoutes, parseThemeAgentInput } =
  await import('../src/services/theme-ai.js');
const { getMediaAssetByUrl } = await import('../src/services/media-assets.js');
const { createConfiguredChat } = await import('../src/services/chat-creation.js');
const { readThemeAgentStream } =
  await import('../../desktop-app/src/renderer/lib/theme-ai-stream.ts');
let server: any;
try {
  db.prepare(
    "INSERT INTO users(id,name,status) VALUES(301,'Owner','approved'),(302,'Other','approved'),(303,'Pending','pending')",
  ).run();
  const events: any[] = [],
    usage = { latest: { total_tokens: 12 } };
  const answer = await runThemeAgent(
    301,
    { input: 'Character', systemPrompt: 'Invent', reasoningLevel: 'low', maxTokens: 1024 },
    (e) => events.push(e),
    new AbortController().signal,
    async (p) => {
      assert.deepEqual(p.tools, []);
      assert.equal(p.maxLoops, 1);
      assert.equal(p.systemPrompt, 'Invent');
      assert.equal(p.maxTokens, 1024);
      assert.equal(p.reasoningLevel, 'low');
      p.onReasoningStream?.('Idea');
      p.onStreamToken?.('Hello');
      return {
        finalText: 'Hello',
        aborted: false,
        toolCalls: [],
        iterations: 1,
        usage: usage as any,
        usageCalls: [],
      };
    },
  );
  assert.equal(answer.text, 'Hello');
  assert.deepEqual(answer.usage, usage);
  assert.deepEqual(
    events.map((e) => e.type),
    ['reasoning', 'text'],
  );
  assert.throws(
    () => parseThemeAgentInput({ input: 'x', tools: [{ name: 'write_file' }] }),
    /ai_tools_unavailable/,
  );
  assert.throws(() => parseThemeAgentInput({ input: ' ' }), /ai_invalid_request/);
  await assert.rejects(
    runThemeAgent(303, { input: 'x' }, () => {}, new AbortController().signal),
    /user_not_approved/,
  );
  const png = await sharp({ create: { width: 12, height: 8, channels: 4, background: '#ef8922' } })
    .png()
    .toBuffer();
  let providerCalls = 0;
  const generator: Parameters<typeof generateThemeImage>[3] = async (
    user,
    prompt,
    refs,
    ratio,
    signal,
  ) => {
    assert.equal(user, 301);
    assert.equal(ratio, '1:1');
    assert.ok(signal);
    providerCalls++;
    if (providerCalls === 2) assert.equal(refs?.[0].base64, png.toString('base64'));
    return { ok: true, image_base64: png.toString('base64'), prompt_used: prompt };
  };
  const image = await generateThemeImage(
    301,
    { prompt: 'Portrait', aspectRatio: '1:1' },
    new AbortController().signal,
    generator,
  );
  assert.ok(image.preview.source.startsWith('data:image/webp;base64,'));
  assert.equal((await sharp(Buffer.from(image.preview.base64, 'base64')).metadata()).width, 12);
  assert.equal(getMediaAssetByUrl(image.url)!.user_id, 301);
  assert.equal(getMediaAssetByUrl(image.url)!.retention, 'temporary');
  await generateThemeImage(
    301,
    { prompt: 'Variation', aspectRatio: '1:1', references: [image.url] },
    new AbortController().signal,
    generator,
  );
  await assert.rejects(
    generateThemeImage(
      302,
      { prompt: 'Steal', references: [image.url] },
      new AbortController().signal,
      generator,
    ),
    /ai_image_unavailable/,
  );
  await assert.rejects(
    generateThemeImage(
      301,
      { prompt: 'x', references: ['https://example.com/x.png'] },
      new AbortController().signal,
      generator,
    ),
    /ai_invalid_request/,
  );
  const chat = await createConfiguredChat(301, {
    firstMessage: { content: 'Hi', images: [{ url: image.url }] },
  });
  assert.ok(chat.messageId);
  assert.equal(
    getMediaAssetByUrl(image.url)!.retention,
    'persistent',
    'chat retains the generated original',
  );

  const app = express();
  app.use(express.json());
  let cancelSeen = false,
    finish: (() => void) | undefined,
    first = false;
  registerThemeAiRoutes(app, () => 301, {
    agent: async (_user, p: any, send, signal) => {
      send({ type: 'reasoning', text: 'Thinking' });
      send({ type: 'text', text: 'Привет 🌟' });
      if (p.input === 'cancel')
        await new Promise<void>((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              cancelSeen = true;
              resolve();
            },
            { once: true },
          );
        });
      else
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      return { text: 'Привет 🌟', aborted: signal.aborted, usage: null };
    },
    image: async () => image,
    decision: async(params)=>{assert.equal(params.userId,301);assert.equal(params.purpose,'theme');assert.equal(params.questions[0].id,'greeting');return {model:'test-decision',answers:[{id:'greeting',probability:0.87}],inputTokens:2,outputTokens:1,elapsedMs:5};},
  });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const decided=await fetch(base+'/api/v1/ai/decision',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input:'Hello',questions:[{id:'greeting',question:'Greeting?'}]})});
  assert.equal(decided.status,200);assert.equal((await decided.json()).answers[0].probability,0.87);
  const invalidDecision=await fetch(base+'/api/v1/ai/decision',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input:'Hello',questions:[null]})});assert.equal(invalidDecision.status,422);
  const bad = await fetch(base + '/api/v1/ai/run-agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: 'x', tools: ['write_file'] }),
  });
  assert.equal(bad.status, 400);
  const response = await fetch(base + '/api/v1/ai/run-agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: 'stream' }),
  });
  assert.ok(response.headers.get('content-type')?.startsWith('text/event-stream'));
  const result = readThemeAgentStream(
    response.body!,
    (e) => {
      if (e.type === 'text') {
        first = true;
        finish?.();
      }
    },
    new AbortController().signal,
  );
  assert.equal((await result).text, 'Привет 🌟');
  assert.ok(first, 'text reaches the consumer before completion');
  const abort = new AbortController();
  const canceled = await fetch(base + '/api/v1/ai/run-agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: 'cancel' }),
    signal: abort.signal,
  });
  const reader = canceled.body!.getReader();
  await reader.read();
  abort.abort();
  await reader.cancel().catch(() => {});
  for (let i = 0; i < 50 && !cancelSeen; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(cancelSeen, 'disconnect aborts server-side work');
  const returned = await fetch(base + '/api/v1/ai/generate-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Portrait' }),
  });
  assert.equal((await returned.json()).assetId, image.assetId);
  console.log(
    'PASS: independent agent options/progress/usage, owned image/preview/reference validation, persistent chat media, HTTP SSE before final result, cancel propagation and JSON image endpoint (fake providers)',
  );
} finally {
  server?.closeAllConnections();
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
