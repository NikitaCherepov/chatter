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
  const first = await synth.pull(owner, 'a', { voice: 'ru-male', text: 'Привет! '.repeat(60) });
  assert.equal(first.bytes.byteLength, 8192);
  await assert.rejects(synth.pull(new EventEmitter(), 'a'), /speech_inactive/);
  owner.emit('destroyed');
  await assert.rejects(synth.pull(owner, 'a'), /speech_inactive/);

  let block = await synth.pull(owner, 'b', { voice: 'en-female', text: 'Hello!' });
  let samplesHeard = false;
  while (block) {
    assert.ok(block.bytes.byteLength <= 8192 && block.bytes.byteLength % 2 === 0);
    samplesHeard ||= block.bytes.some((byte: number) => byte !== 0);
    block = await synth.pull(owner, 'b');
  }
  assert.ok(samplesHeard);
  assert.equal(owner.listenerCount('destroyed'), 0);
});
