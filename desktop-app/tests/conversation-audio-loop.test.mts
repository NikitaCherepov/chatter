import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const local = (file: string) => fileURLToPath(new URL('../' + file, import.meta.url));
const executable = local('models/piper/piper.exe');
const voice = local('models/piper-voices/ruslan/ru_RU-ruslan-medium.onnx');
const detectors = local('wakeword/models');

test('real Silero and Smart Turn ignore quiet noise and detect a Russian Piper utterance', {
  skip: ![executable, voice, local('wakeword/models/smart-turn-v3.2-cpu.onnx'), local('wakeword/models/silero_vad.onnx')].every(existsSync),
  timeout: 30000,
}, async t => {
  const { PiperSpeech } = require('../src/main/piper-speech.ts');
  const { ConversationTurnModels, ConversationTurnDetector } = require('../src/main/conversation-turn.ts');
  const synth = new PiperSpeech(executable, () => voice);
  t.after(() => synth.close());
  const models = new ConversationTurnModels(detectors);
  const vad = await models.createVad();
  assert.ok(vad);
  for (let i = 0; i < 100 && !models.hasTurnModel; i++) await delay(50);
  assert.ok(models.hasTurnModel);
  const events: string[] = [];
  const detector = new ConversationTurnDetector(vad, models, (event: {phase: string}) => events.push(event.phase));
  t.after(() => detector.stop());
  const feed = async (samples: Int16Array) => {
    for (let offset = 0; offset < samples.length; offset += 640) {
      detector.process(samples.subarray(offset, offset + 640));
      await delay(40);
    }
  };
  let seed = 121;
  await feed(Int16Array.from({ length: 16000 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 2 ** 32 - 0.5) * 700;
  }));
  assert.deepEqual(events, []);
  const owner = new EventEmitter();
  let chunk = await synth.pull(owner, 'turn', { voice: 'ruslan', text: 'Проверь сервер в Казахстане.' });
  assert.ok(chunk);
  const rate = chunk.sampleRate;
  const chunks: Buffer[] = [];
  while (chunk) {
    chunks.push(Buffer.from(chunk.bytes));
    chunk = await synth.pull(owner, 'turn');
  }
  const pcm = Buffer.concat(chunks);
  const samples = Int16Array.from({ length: Math.floor(pcm.length / 2 * 16000 / rate) }, (_, i) =>
    pcm.readInt16LE(2 * Math.floor(i * rate / 16000)));
  await feed(samples);
  await feed(new Int16Array(40000));
  assert.deepEqual(events, ['speech', 'endpoint']);
  assert.ok(models.hasTurnModel);
});
