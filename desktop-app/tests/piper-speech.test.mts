import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { PiperSpeech } = createRequire(import.meta.url)('../src/main/piper-speech.ts');
const models = fileURLToPath(new URL('../models/', import.meta.url));
const executable = path.join(models, 'piper/piper.exe');
const model = path.join(models, 'piper-voices/ruslan/ru_RU-ruslan-medium.onnx');

test('Piper streams one phrase at a time and isolates cancelled or replaced utterances', {
  skip: process.platform !== 'win32' || !existsSync(executable) || !existsSync(model),
  timeout: 30000,
}, async t => {
  const synth = new PiperSpeech(executable, () => model);
  const owner = new EventEmitter();
  t.after(() => synth.close());
  const start = { voice: 'ruslan', text: 'Привет! Это вторая фраза.' };
  const first = await synth.pull(owner, 'a', start);
  assert.equal(first.sampleRate, 22050);
  assert.ok(first.bytes.some((byte: number) => byte !== 0));
  await assert.rejects(synth.pull(new EventEmitter(), 'a'), /inactive/);
  assert.ok((await synth.pull(owner, 'a')).bytes.length);
  assert.equal(await synth.pull(owner, 'a'), null);
  const previous = synth.pull(owner, 'b', start);
  const stale = assert.rejects(previous, /interrupted/);
  const replacement = synth.pull(owner, 'c', start);
  await stale;
  assert.ok((await replacement).bytes.length);
  owner.emit('destroyed');
  await assert.rejects(synth.pull(owner, 'c'), /inactive/);
  assert.equal(owner.listenerCount('did-start-navigation'), 0);
});
