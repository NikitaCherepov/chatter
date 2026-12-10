import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { downloadableSpeechModel, DOWNLOADABLE_SPEECH_IDS } = require('../src/main/local-speech-catalog.ts');
const { createLocalSpeechEngines } = require('../src/main/local-speech-engines.ts');
const { SpeechModels } = require('../src/main/speech-models.ts');
const manifest = require('../src/main/speech-model-manifest.json');
const { hasSpeechHeadroom } = require('../src/main/speech-capacity.ts');

test('parallel speech requires both CPU and memory headroom', () => {
  const GiB = 1024 ** 3;
  assert.equal(hasSpeechHeadroom(4, 8 * GiB, 1), false);
  assert.equal(hasSpeechHeadroom(8, GiB, 1), false);
  assert.equal(hasSpeechHeadroom(8, 8 * GiB, 0.25), false);
  assert.equal(hasSpeechHeadroom(8, 8 * GiB, 0.5), true);
});

test('each driver discovers its own voices without starting workers or blocking other drivers', t => {
  const dir = mkdtempSync(join(tmpdir(), 'chatter-voice-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const packages = new SpeechModels(dir, dir, () => assert.fail('discovery attempted a download'));
  const { engines, listModels } = createLocalSpeechEngines(dir, packages, () => assert.fail('discovery started a worker'));
  assert.deepEqual(listModels().map(model => model.id), DOWNLOADABLE_SPEECH_IDS);
  for (const id of ['piper', 'chimera']) {
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, id + '.exe'), '');
  }
  const voicesDir = join(dir, 'piper-voices');
  writeFileSync(voicesDir, 'malformed directory');
  assert.ok(listModels().some(model => model.id === 'kitten'));
  rmSync(voicesDir);
  mkdirSync(join(voicesDir, 'ruslan'), { recursive: true });
  writeFileSync(join(voicesDir, 'ruslan', 'voice.onnx'), '');
  writeFileSync(join(voicesDir, 'ruslan', 'voice.onnx.json'), JSON.stringify({ dataset: 'ruslan', language: { code: 'ru_RU' } }));
  const installed = listModels();
  assert.deepEqual(installed[0].voices, [{ id: 'ruslan', name: 'Ruslan', lang: 'ru-RU' }]);
  const chimera = installed.find(model => model.id === 'chimera');
  if (process.platform === 'win32') {
    assert.deepEqual(chimera.voices.map(voice => voice.id), ['ru-male', 'ru-female', 'en-male', 'en-female']);
  } else assert.equal(chimera, undefined);
  for (const { id } of installed) assert.ok(engines.has(id));
  for (const engine of engines.values()) assert.equal(engine.processId, undefined);
});

test('only downloadable voice models route to speech packages', () => {
  for (const id of DOWNLOADABLE_SPEECH_IDS) {
    const model = downloadableSpeechModel(id);
    assert.ok(manifest[model.packageId].bytes > 0);
    assert.ok(model.voices.length);
  }
  for (const id of [undefined, 'piper', 'chimera', 'builtin', 'cartesia', 'local', 'gigaam-multi', '__proto__']) {
    assert.throws(() => downloadableSpeechModel(id), /invalid_speech_model/);
  }
});
