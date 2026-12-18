import assert from 'node:assert/strict';
import { createCipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { MessageAudio } from '../src/types.js';

async function collect<T>(stream: AsyncIterable<T>) {
  const frames: T[] = [];
  for await (const frame of stream) frames.push(frame);
  return frames;
}

test('configured OpenRouter voice synthesizes and caches manual and ordered live audio', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'chatter-openrouter-tts-'));
  process.env.API_DB_PATH = path.join(directory, 'chatter.db');
  process.env.ENCRYPTION_KEY = 'openrouter-tts-integration-test-encryption';
  const { db } = await import('../src/db.js');
  t.after(async () => {
    db.close();
    await rm(path.join(directory, 'chatter.db'), { force: true });
    await rmdir(directory);
  });
  const { getEncryptionKey } = await import('../src/utils/encryption.js');
  const { cloudTtsProvider, getCloudTtsSettings, updateCloudTtsSettings } = await import('../src/services/cloud-tts.js');
  const { TtsStreams } = await import('../src/services/tts-stream.js');

  const apiKey = 'fixture-openrouter-key';
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', getEncryptionKey(['ENCRYPTION_KEY']), iv);
  const encrypted = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  const apiKeyId = Number(db.prepare('INSERT INTO api_keys (name, key_encrypted, key_prefix) VALUES (?, ?, ?)')
    .run('Fixture key', `${iv.toString('hex')}::${encrypted.toString('hex')}`, 'fixture').lastInsertRowid);
  const model = 'fixture/speech-model';
  const { VoiceCueStream } = await import('../src/services/voice-cues.js');
  const voice = 'configured-voice';
  assert.equal(cloudTtsProvider(), undefined);
  updateCloudTtsSettings({ apiKeyId, model, voice });
  assert.deepEqual(getCloudTtsSettings(), { apiKeyId, model, voice });

  const base = 'https://openrouter.ai/api/v1/audio/speech';
  const inputs = new Map([['Manual.', 1], ['First.', 2], ['Second.', 3]]);
  const speechCalls: string[] = [];
  let holdFirst: Promise<void> | undefined;
  let secondReady: (() => void) | undefined;
  let metadataCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === `${base}/models/${model}`) {
      metadataCalls++;
      return Response.json({ data: { output_modalities: [{ type: 'speech', supported_parameters: {
        instructions: { type: 'unknown' }, voice: { values: [voice, 'alternate-voice'] }, response_format: { values: ['pcm'] },
      } }] } });
    }
    assert.equal(url, base);
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${apiKey}`);
    const body = JSON.parse(String(init?.body));
    const delivery = speechCalls.length === 2 ? { instructions: 'Vocal delivery: whispers.' } : {};
    assert.deepEqual(body, { model, input: body.input, voice, response_format: 'pcm', ...delivery });
    const sample = inputs.get(body.input);
    assert.ok(sample);
    speechCalls.push(body.input);
    if (body.input === 'Manual.') await holdFirst;
    if (body.input === 'First.') secondReady?.();
    return new Response(Uint8Array.of(sample, 0), { headers: { 'Content-Type': 'audio/pcm; rate=24000; channels=1' } });
  });

  const provider = cloudTtsProvider();
  assert.ok(provider?.available());
  assert.equal(provider.id, `openrouter:${model}`);
  assert.deepEqual((await provider.voices()).map(item => item.id), [voice, 'alternate-voice']);
  const messages = new Map([[20, 'Manual. Second.'], [21, 'First. Second.']]);
  const audio = new Map<number, MessageAudio>();
  const waveforms = new Map<number, Buffer>();
  const providers = new Map([[provider.id, provider]]);
  const streams = new TtsStreams({
    providers,
    readMessage(userId, messageId) {
      assert.equal(userId, 1);
      const content = messages.get(messageId);
      assert.ok(content);
      return { content, version: content, audio: audio.get(messageId) };
    },
    async saveMessage(userId, messageId, version, details, wave) {
      assert.equal(userId, 1);
      assert.equal(messages.get(messageId), version);
      assert.equal(waveforms.has(messageId), false, 'do not save the same take twice');
      waveforms.set(messageId, Buffer.isBuffer(wave) ? wave : await readFile(wave.path));
      const saved = { ...details, url: `/api/v1/audio/${messageId}.wav` };
      audio.set(messageId, saved);
      return saved;
    },
  });
  const selection = { provider: provider.id, voice_id: voice, language: 'en' };
  const manual = { ...selection, message_id: 20, text: 'Manual. Second.' };
  const frames = await collect(streams.open(1, manual));
  assert.deepEqual(frames[0], { type: 'audio', data: 'AQA=', sample_rate: 24000 });
  assert.deepEqual(frames.at(-1), { type: 'done', audio: audio.get(20) });
  assert.deepEqual(waveforms.get(20)!.subarray(44), Buffer.from([1, 0, 3, 0]));
  assert.deepEqual(await collect(streams.open(1, manual)), [frames.at(-1)]);

  const live_id = randomUUID();
  const { speech } = new VoiceCueStream().push('[[tts:whisper]] First.', true);
  const first = collect(streams.open(1, { ...selection, live_id, part: 0, text: 'First.', speech_text: speech }));
  // A stale direction for different words must never replace the second phrase.
  const second = collect(streams.open(1, { ...selection, live_id, part: 1, text: 'Second.', speech_text: speech }));
  await Promise.all([first, second]);
  const finish = { live_id, message_id: 21, parts: [0, 1], text: 'First. Second.' };
  const saved = await streams.finish(1, finish);
  assert.equal(saved.tts_type, provider.id);
  assert.equal(saved.voice_id, voice);
  assert.equal(saved.source_text, finish.text);
  assert.deepEqual(await streams.finish(1, finish), saved);
  assert.deepEqual(await collect(streams.open(1, { ...selection, message_id: 21, text: finish.text })), [{ type: 'done', audio: saved }]);
  assert.deepEqual(speechCalls, ['Manual.', 'Second.', 'First.', 'Second.']);
  assert.equal(metadataCalls, 1);
  const wave = waveforms.get(21)!;
  assert.equal(wave.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wave.readUInt32LE(24), 24000);
  assert.deepEqual(wave.subarray(44), Buffer.from([2, 0, 3, 0]));

  const parallelSelection = { ...selection, parallel_phrases: true };
  for (const [messageId, live] of [[22, false], [23, true]] as const) {
    let release!: () => void;
    holdFirst = new Promise(resolve => { release = resolve; });
    const secondStarted = new Promise<void>(resolve => { secondReady = resolve; });
    const text = 'Manual. First. Second.';
    messages.set(messageId, text);
    const id = randomUUID();
    const start = speechCalls.length;
    const result = live
      ? Promise.all(['Manual.', 'First.', 'Second.'].map((phrase, part) =>
        collect(streams.open(1, { ...parallelSelection, live_id: id, part, text: phrase }))))
      : collect(streams.open(1, { ...parallelSelection, message_id: messageId, text }));
    try {
      await Promise.race([secondStarted, new Promise((_, reject) =>
        setTimeout(() => reject(Error('second sentence waited for the first')), 1500).unref())]);
      assert.deepEqual(speechCalls.slice(start), ['Manual.', 'First.']);
    } finally { release(); }
    await result;
    if (live) await streams.finish(1, { live_id: id, parts: [0, 1, 2], text, message_id: messageId });
    assert.deepEqual(waveforms.get(messageId)!.subarray(44), Buffer.from([1, 0, 2, 0, 3, 0]));
  }
});
