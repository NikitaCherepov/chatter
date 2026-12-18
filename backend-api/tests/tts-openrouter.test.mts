import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
const { createOpenRouterStreamingProvider } = await import('../src/services/tts-openrouter.ts');

const config = { apiKey: 'fixture-key', model: 'example/model' };
const request = { provider: 'openrouter', text: 'Привет!', voiceId: '__default__', language: 'ru' };

async function collect(stream: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('streams provider PCM bytes and reads the current server configuration', async (t) => {
  let settings: (typeof config & { voice?: string }) | undefined;
  const provider = createOpenRouterStreamingProvider(() => settings, async model => {
    assert.equal(model, 'example/model');
    return ['pcm'];
  });
  assert.equal(provider.available(), false);
  settings = { ...config, voice: 'server-voice' };
  assert.equal(provider.available(), true);
  assert.equal(provider.sampleRate, 24000);

  const pcm = Buffer.from([1, 0, 2, 0]);
  const voices = ['server-voice', 'chosen-voice'];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/audio/speech');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-key');
    assert.deepEqual(JSON.parse(init?.body as string), {
      model: config.model, input: 'Привет!', voice: voices.shift(), response_format: 'pcm',
    });
    return new Response(pcm, { headers: { 'Content-Type': 'audio/pcm; rate="24000"; channels=1' } });
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await collect(provider.stream(request, signal)), pcm);
  assert.deepEqual(await collect(provider.stream({ ...request, voiceId: 'chosen-voice' }, signal)), pcm);
});

test('tries MP3 when the model has no format metadata and cancels early iteration', async (t) => {
  const provider = createOpenRouterStreamingProvider(() => config, async () => []);
  let requestSignal: AbortSignal | undefined;
  let cancelled = false;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.deepEqual(JSON.parse(init?.body as string), { model: config.model, input: request.text, response_format: 'mp3' });
    requestSignal = init?.signal ?? undefined;
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array([0, 0])); },
      cancel() { cancelled = true; },
    }), { headers: { 'Content-Type': 'audio/pcm; rate=24000' } });
  });
  for await (const chunk of provider.stream(request, new AbortController().signal)) {
    assert.deepEqual(chunk, Buffer.from([0, 0]));
    break;
  }
  assert.equal(requestSignal?.aborted, true);
  assert.equal(cancelled, true);
});

test('aborts a pending read when the TTS job is cancelled', async (t) => {
  const cancellation = new AbortController();
  const provider = createOpenRouterStreamingProvider(() => config, async () => ['pcm']);
  let reading: () => void;
  const started = new Promise<void>(resolve => { reading = resolve; });
  let cancelled = false;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    pull() { reading(); },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 }), { headers: { 'Content-Type': 'audio/pcm; rate=24000' } }));
  const completion = collect(provider.stream(request, cancellation.signal));
  await started;
  cancellation.abort();
  await assert.rejects(completion, { name: 'AbortError' });
  assert.equal(cancelled, true);
});

test('uses the upstream default only when MP3 is rejected for an unpublished model', async (t) => {
  const provider = createOpenRouterStreamingProvider(() => config, async () => []);
  const sentFormats: Array<string | undefined> = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sentFormats.push(JSON.parse(init?.body as string).response_format);
    if (sentFormats.length === 1) {
      return Response.json({ error: { message: 'Unsupported response_format: mp3' } }, { status: 400 });
    }
    return new Response(new Uint8Array([0, 0]), { headers: { 'Content-Type': 'audio/pcm; rate=24000' } });
  });
  assert.deepEqual(await collect(provider.stream(request, new AbortController().signal)), Buffer.from([0, 0]));
  assert.deepEqual(sentFormats, ['mp3', undefined]);
});

test('preserves non-retryable OpenRouter statuses without exposing upstream details', async (t) => {
  const provider = createOpenRouterStreamingProvider(() => config, async () => []);
  const cases = [
    [401, 'tts_openrouter_auth_error', 'Invalid API key'],
    [403, 'tts_openrouter_auth_error', 'Key access denied'],
    [429, 'tts_openrouter_rate_limit', 'Rate limit'],
    [400, 'tts_openrouter_invalid_request', 'Invalid voice'],
    [404, 'tts_openrouter_invalid_request', 'Model not found'],
    [422, 'tts_openrouter_invalid_request', 'Invalid input'],
  ] as const;
  const signal = new AbortController().signal;
  for (const [status, code, message] of cases) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message } }, { status }));
    try {
      await assert.rejects(collect(provider.stream(request, signal)), { status, message: code });
      assert.equal(fetch.mock.callCount(), 1);
    } finally {
      fetch.mock.restore();
    }
  }
});

test('rejects unexpected media and PCM without a known rate', async (t) => {
  const provider = createOpenRouterStreamingProvider(() => config, async () => ['pcm']);
  const signal = new AbortController().signal;
  const responses = [
    new Response('{}', { headers: { 'Content-Type': 'application/json' } }),
    new Response(new Uint8Array([0, 0]), { headers: { 'Content-Type': 'audio/pcm' } }),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  await assert.rejects(collect(provider.stream(request, signal)), /unexpected content type/);
  await assert.rejects(collect(provider.stream(request, signal)), /supported sample rate/);
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
test('decodes an MP3-only model to mono 24 kHz PCM', { skip: !hasFfmpeg }, async (t) => {
  const mp3 = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-ac', '2', '-f', 'mp3', 'pipe:1',
  ], { windowsHide: true });
  assert.equal(mp3.status, 0, mp3.stderr.toString());
  const provider = createOpenRouterStreamingProvider(() => config, async () => ['mp3']);
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(JSON.parse(init?.body as string).response_format, 'mp3');
    return new Response(Uint8Array.from(mp3.stdout), { headers: { 'Content-Type': 'application/octet-stream' } });
  });
  const pcm = await collect(provider.stream(request, new AbortController().signal));
  assert.ok(pcm.length >= 48000 && pcm.length < 51000);
  assert.ok(pcm.some(byte => byte !== 0));
});

test('accepts WAV content-type aliases with a stream that declares its own format', { skip: !hasFfmpeg }, async (t) => {
  const { pcmWave } = await import('../src/services/tts-stream.ts');
  const pcm = Buffer.alloc(2400 * 2);
  const wave = pcmWave([pcm], 24000);
  const provider = createOpenRouterStreamingProvider(() => config, async () => ['pcm', 'wav']);
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(JSON.parse(init?.body as string).response_format, 'wav');
    return new Response(Uint8Array.from(wave), { headers: { 'Content-Type': 'audio/x-wav' } });
  });
  assert.deepEqual(await collect(provider.stream(request, new AbortController().signal)), pcm);
});

test('resamples a stereo 48 kHz PCM stream to mono 24 kHz', { skip: !hasFfmpeg }, async (t) => {
  const provider = createOpenRouterStreamingProvider(() => config, async () => ['pcm']);
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array(48000 * 2 * 2), {
    headers: { 'Content-Type': 'audio/pcm; rate=48000; channels=2' },
  }));
  const pcm = await collect(provider.stream(request, new AbortController().signal));
  assert.equal(pcm.length, 24000 * 2);
});
