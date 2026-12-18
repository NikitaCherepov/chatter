import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
const { createElevenLabsProvider, elevenLabsCatalog, listElevenLabsModels, listElevenLabsVoices } = await import('../src/services/tts-elevenlabs.ts');

const config = { apiKey: 'fixture-key', model: 'eleven_multilingual_v2' };
const request = { provider: 'elevenlabs', text: 'Привет!', voiceId: 'selected-voice', language: 'ru' };

async function collect(stream: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('loads named voices across pages independently for each API key', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const key = new Headers(init?.headers).get('xi-api-key');
    const page = new URL(url);
    const token = page.searchParams.get('next_page_token');
    assert.equal(page.pathname, '/v2/voices');
    assert.equal(page.searchParams.get('page_size'), '100');
    assert.equal(page.searchParams.get('include_total_count'), 'false');
    calls.push(`${key}:${token}`);
    if (key === 'other-key') {
      return Response.json({ voices: [{ voice_id: 'other', name: 'Other' }], has_more: false });
    }
    assert.equal(key, config.apiKey);
    if (token) {
      assert.equal(token, 'second+/=');
      return Response.json({ voices: [{ voice_id: 'two', name: 'Second' }], has_more: false });
    }
    return Response.json({
      voices: [{ voice_id: 'one', name: '  First  ' }],
      has_more: true,
      next_page_token: 'second+/=',
    });
  });
  assert.deepEqual(await listElevenLabsVoices(config.apiKey), [
    { id: 'one', name: 'First' }, { id: 'two', name: 'Second' },
  ]);
  assert.deepEqual(await listElevenLabsVoices('other-key'), [{ id: 'other', name: 'Other' }]);
  assert.deepEqual(calls, ['fixture-key:null', 'fixture-key:second+/=', 'other-key:null']);
});

test('a restricted key can load either half of the catalog independently', async (t) => {
  for (const blocked of ['models', 'voices']) {
    const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.includes('/' + blocked)) return Response.json({ detail: { code: 'unauthorized', status: 'missing_permissions' } }, { status: 401 });
      return Response.json(url.includes('/models') ? [{ model_id: 'm', can_do_text_to_speech: true }]
        : { voices: [{ voice_id: 'v' }], has_more: false });
    });
    try {
      const result = await elevenLabsCatalog(config.apiKey);
      const other = blocked === 'voices' ? 'models' : 'voices';
      assert.equal(result.errors[blocked as 'models' | 'voices'], 'tts_elevenlabs_permission_error');
      assert.equal(result.errors[other], undefined);
      assert.equal(result[other].length, 1);
    } finally { fetch.mock.restore(); }
  }
});

test('rejects repeated pagination tokens', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    voices: [], has_more: true, next_page_token: 'same-token',
  }));
  await assert.rejects(listElevenLabsVoices(config.apiKey), /invalid voice pagination token/);
  assert.equal(fetch.mock.callCount(), 2);
});

test('lists only text-to-speech models', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    assert.equal(url, 'https://api.elevenlabs.io/v1/models');
    assert.equal(new Headers(init?.headers).get('xi-api-key'), config.apiKey);
    return Response.json([
      { model_id: config.model, name: 'Eleven Multilingual v2', can_do_text_to_speech: true },
      { model_id: 'eleven_unnamed', can_do_text_to_speech: true },
      { model_id: 'eleven_stt', name: 'Eleven STT', can_do_text_to_speech: false },
    ]);
  });
  assert.deepEqual(await listElevenLabsModels(config.apiKey), [
    { id: config.model, name: 'Eleven Multilingual v2' },
    { id: 'eleven_unnamed', name: 'eleven_unnamed' },
  ]);
});

test('preserves useful provider errors without exposing upstream details', async (t) => {
  const provider = createElevenLabsProvider(() => config);
  const cases = [
    [401, 'tts_elevenlabs_auth_error'],
    [403, 'tts_elevenlabs_access_denied'],
    [402, 'tts_elevenlabs_payment_required'],
    [429, 'tts_elevenlabs_rate_limit'],
    [404, 'tts_elevenlabs_invalid_request'],
    [422, 'tts_elevenlabs_invalid_request'],
  ] as const;
  const signal = new AbortController().signal;
  for (const [status, message] of cases) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
      detail: { message: 'Upstream details' },
    }, { status }));
    try {
      await assert.rejects(collect(provider.stream(request, signal)), { status, message });
      await assert.rejects(listElevenLabsVoices(config.apiKey), { status, message });
      await assert.rejects(listElevenLabsModels(config.apiKey), { status, message });
      assert.equal(fetch.mock.callCount(), 3);
    } finally {
      fetch.mock.restore();
    }
  }
});

test('reports the library voice subscription restriction returned by the preview API', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    detail: { code: 'paid_plan_required', status: 'payment_required', message: 'Free users cannot use library voices via the API.' },
  }, { status: 402 }));
  await assert.rejects(collect(createElevenLabsProvider(() => config).stream(request, new AbortController().signal)),
    { status: 402, message: 'tts_elevenlabs_library_voice_plan' });
});

test('propagates a cancelled speech request to the upstream', async (t) => {
  const provider = createElevenLabsProvider(() => config);
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    assert.ok(init?.signal);
    controller.abort();
    init.signal.throwIfAborted();
    throw new Error('Expected upstream cancellation');
  });
  await assert.rejects(collect(provider.stream(request, controller.signal)), { name: 'AbortError' });
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
test('streams the selected ElevenLabs voice as mono 24 kHz PCM', { skip: !hasFfmpeg }, async (t) => {
  const mp3 = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=1',
    '-f', 'mp3', 'pipe:1',
  ], { windowsHide: true });
  assert.equal(mp3.status, 0, mp3.stderr.toString());

  let settings: typeof config | undefined;
  const provider = createElevenLabsProvider(() => settings);
  assert.equal(provider.available(), false);
  settings = { ...config, model: 'eleven_turbo_v2_5' };
  assert.equal(provider.available(), true);
  assert.equal(provider.sampleRate, 24000);
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    assert.equal(url, 'https://api.elevenlabs.io/v1/text-to-speech/selected-voice/stream?output_format=mp3_44100_128');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('xi-api-key'), config.apiKey);
    assert.deepEqual(JSON.parse(init?.body as string), { text: request.text, model_id: settings?.model });
    return new Response(Uint8Array.from(mp3.stdout), { headers: { 'Content-Type': 'audio/mpeg' } });
  });

  const pcm = await collect(provider.stream(request, new AbortController().signal));
  assert.ok(pcm.length >= 48000 && pcm.length < 51000);
  assert.ok(pcm.some(byte => byte !== 0));
});
