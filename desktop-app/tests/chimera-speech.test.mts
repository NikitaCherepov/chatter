import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { ChimeraSpeech } = createRequire(import.meta.url)('../src/main/chimera-speech.ts');
const executable = fileURLToPath(new URL('../models/chimera/chimera.exe', import.meta.url));

test('native Chimera streams bounded PCM and discards an interrupted utterance', {
  skip: process.platform !== 'win32' || !existsSync(executable),
  timeout: 15000,
}, async t => {
  const synth = new ChimeraSpeech(executable);
  t.after(() => synth.close());
  const owner = new EventEmitter();
  await synth.warm('en-female');
  const warmed = synth.processId;
  assert.ok(warmed);
  const first = await synth.pull(owner, 'a', { voice: 'ru-male', text: 'Привет! '.repeat(60) });
  assert.equal(first.bytes.byteLength, 8192);
  await synth.warm('ru-male');
  assert.equal(synth.processId, warmed);
  await assert.rejects(synth.pull(new EventEmitter(), 'a'), /speech_inactive/);
  const current = synth.pull(owner, 'a');
  const discarded = assert.rejects(current, /interrupted/);
  synth.stop(owner, 'a');
  assert.equal(synth.processId, warmed);
  const replacement = await synth.pull(owner, 'replace', { voice: 'en-female', text: 'Hello!' });
  assert.equal(replacement.bytes.byteLength, 8192);
  await discarded;
  assert.equal(synth.processId, warmed);
  synth.stop(owner, 'replace', true);
  await assert.rejects(synth.pull(owner, 'a'), /speech_inactive/);
  assert.equal(synth.processId, undefined);

  let block = await synth.pull(owner, 'b', { voice: 'en-female', text: 'Hello!' });
  const restarted = synth.processId;
  assert.ok(restarted);
  let samplesHeard = false;
  while (block) {
    assert.ok(block.bytes.byteLength <= 8192 && block.bytes.byteLength % 2 === 0);
    samplesHeard ||= block.bytes.some((byte: number) => byte !== 0);
    block = await synth.pull(owner, 'b');
  }
  assert.ok(samplesHeard);
  assert.equal(synth.processId, restarted);
  const changes: (number | undefined)[] = [];
  synth.onProcessChange = () => changes.push(synth.processId);
  synth.close();
  assert.deepEqual(changes, [undefined]);
  assert.equal(owner.listenerCount('destroyed'), 0);
});
