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
  const pids: (number | undefined)[] = [];
  synth.onProcessChange = () => pids.push(synth.processId);
  const warming = synth.warm(start.voice);
  assert.equal(synth.warm(start.voice), warming);
  const first = await synth.pull(owner, 'a', start);
  await warming;
  const warmed = synth.processId;
  assert.ok(warmed);
  assert.equal(first.sampleRate, 22050);
  assert.ok(first.bytes.some((byte: number) => byte !== 0));
  await assert.rejects(synth.pull(new EventEmitter(), 'a'), /inactive/);
  assert.ok((await synth.pull(owner, 'a')).bytes.length);
  assert.equal(await synth.pull(owner, 'a'), null);
  assert.equal(synth.processId, warmed);
  assert.deepEqual(pids, [warmed]);
  const killed = new Promise<void>(resolve => {
    synth.onProcessChange = () => { if (!synth.processId) resolve(); };
  });
  process.kill(warmed);
  await killed;
  assert.equal(synth.processId, undefined);
  await synth.warm(start.voice);
  assert.ok(synth.processId);
  assert.notEqual(synth.processId, warmed);
  const resumed = synth.processId;
  const long = { ...start, text: 'Это фраза, которую не нужно продолжать '.repeat(8) };
  const previous = synth.pull(owner, 'b', long);
  const stale = assert.rejects(previous, /interrupted/);
  const replacement = synth.pull(owner, 'c', start);
  await stale;
  assert.ok((await replacement).bytes.length);
  assert.equal(synth.processId, resumed);

  const reading = synth.pull(owner, 'c');
  const stopped = assert.rejects(reading, /interrupted/);
  synth.stop(owner, 'c');
  assert.equal(synth.processId, resumed);
  await assert.rejects(synth.pull(owner, 'c'), /inactive/);
  assert.ok((await synth.pull(owner, 'd', start)).bytes.length);
  await stopped;
  assert.equal(synth.processId, resumed);
  owner.emit('destroyed');
  await assert.rejects(synth.pull(owner, 'd'), /inactive/);
  assert.equal(synth.processId, undefined);
  assert.equal(owner.listenerCount('did-start-navigation'), 0);
});
