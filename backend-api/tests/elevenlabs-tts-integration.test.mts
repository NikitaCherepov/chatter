import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { MessageAudio } from '../src/types.js';

async function collect<T>(stream: AsyncIterable<T>) {
  const frames: T[] = [];
  for await (const frame of stream) frames.push(frame);
  return frames;
}

function speechFixture(frequency: number) {
  const mp3 = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', `sine=frequency=${frequency}:sample_rate=44100:duration=0.2`, '-b:a', '128k', '-f', 'mp3', 'pipe:1',
  ], { windowsHide: true });
  assert.equal(mp3.status, 0, mp3.stderr.toString());
  return mp3.stdout;
}

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
test('ElevenLabs account voice synthesizes and caches manual and ordered live audio', { skip: !hasFfmpeg }, async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'chatter-elevenlabs-tts-'));
  process.env.API_DB_PATH = path.join(directory, 'chatter.db');
  process.env.ENCRYPTION_KEY = 'elevenlabs-tts-integration-test-encryption';
  const { db } = await import('../src/db.js');
  t.after(async () => {
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  const { importModelKey } = await import('../src/services/model-settings.js');
  const { cloudTtsProvider, getCloudTtsSettings, updateCloudTtsSettings } = await import('../src/services/cloud-tts.js');
  const { TtsStreams } = await import('../src/services/tts-stream.js');

  const apiKey = 'fixture-elevenlabs-key';
  const apiKeyId = importModelKey('ElevenLabs fixture key', apiKey);
  const model = 'eleven_multilingual_v2';
  const defaultVoice = 'configured-default-voice';
  const accountVoice = { voice_id: 'account-voice', name: 'Account voice' };
  const providerName = 'elevenlabs';
  const settings = { apiKeyId, model, voice: defaultVoice };
  assert.equal(cloudTtsProvider(getCloudTtsSettings(providerName), providerName), undefined);
  updateCloudTtsSettings(settings, providerName);
  assert.deepEqual(getCloudTtsSettings(providerName), settings);

  const base = 'https://api.elevenlabs.io';
  const phrases = ['First phrase.', 'Second phrase.'];
  const samples = new Map(phrases.map((phrase, index) => [phrase, speechFixture(440 + index * 220)]));
  const speechCalls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    assert.equal(new Headers(init?.headers).get('xi-api-key'), apiKey);
    if (url === `${base}/v2/voices?page_size=100&include_total_count=false`) {
      assert.equal(init?.method ?? 'GET', 'GET');
      return Response.json({ voices: [accountVoice], has_more: false });
    }
    assert.equal(url, `${base}/v1/text-to-speech/${accountVoice.voice_id}/stream?output_format=mp3_44100_128`);
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body, { text: body.text, model_id: model });
    const mp3 = samples.get(body.text);
    assert.ok(mp3);
    speechCalls.push(body.text);
    return new Response(Uint8Array.from(mp3), { headers: { 'Content-Type': 'audio/mpeg' } });
  });

  const provider = cloudTtsProvider(getCloudTtsSettings(providerName), providerName);
  assert.ok(provider?.available());
  assert.equal(provider.id, `elevenlabs:${model}`);
  const voice = (await provider.voices()).find(item => item.id === accountVoice.voice_id);
  assert.ok(voice);
  assert.equal(voice.name, accountVoice.name);
  const text = phrases.join(' ');
  const audio = new Map<number, MessageAudio>();
  const waveforms = new Map<number, Buffer>();
  const streams = new TtsStreams({
    providers: new Map([[provider.id, provider]]),
    readMessage(userId, messageId) {
      assert.equal(userId, 1);
      return { content: text, version: text, audio: audio.get(messageId) };
    },
    async saveMessage(userId, messageId, version, details, wave) {
      assert.equal(userId, 1);
      assert.equal(version, text);
      assert.equal(waveforms.has(messageId), false);
      waveforms.set(messageId, Buffer.isBuffer(wave) ? wave : await readFile(wave.path));
      const saved = { ...details, url: `/api/v1/audio/${messageId}.wav` };
      audio.set(messageId, saved);
      return saved;
    },
  });
  const selection = { provider: provider.id, voice_id: voice.id, language: 'en' };
  const manual = { ...selection, message_id: 20, text };
  const manualFrames = await collect(streams.open(1, manual));
  assert.equal(manualFrames[0]?.type, 'audio');
  assert.deepEqual(manualFrames.at(-1), { type: 'done', audio: audio.get(20) });
  assert.deepEqual(await collect(streams.open(1, manual)), [manualFrames.at(-1)]);
  assert.deepEqual(speechCalls, phrases);

  const live_id = randomUUID();
  const liveFrames = await Promise.all(phrases.map((phrase, part) =>
    collect(streams.open(1, { ...selection, live_id, part, text: phrase }))));
  const livePcm = liveFrames.map(frames => Buffer.concat(frames.flatMap(frame => {
    assert.notEqual(frame.type, 'error');
    if (frame.type !== 'audio') return [];
    assert.equal(frame.sample_rate, 24000);
    return [Buffer.from(frame.data, 'base64')];
  })));
  assert.ok(livePcm.every(pcm => pcm.length > 0));
  assert.notDeepEqual(livePcm[0], livePcm[1]);
  const finish = { live_id, message_id: 21, parts: [0, 1], text };
  const saved = await streams.finish(1, finish);
  assert.equal(saved.tts_type, provider.id);
  assert.equal(saved.voice_id, accountVoice.voice_id);
  assert.equal(saved.source_text, text);
  assert.deepEqual(await collect(streams.open(1, { ...selection, message_id: 21, text })), [{ type: 'done', audio: saved }]);
  assert.deepEqual(speechCalls, [...phrases, ...phrases]);

  const liveWave = waveforms.get(21)!;
  assert.equal(liveWave.toString('ascii', 0, 4), 'RIFF');
  assert.equal(liveWave.readUInt32LE(24), 24000);
  assert.deepEqual(liveWave.subarray(44), Buffer.concat(livePcm));
  assert.deepEqual(waveforms.get(20), liveWave);
});
