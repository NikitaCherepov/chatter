import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { audioFileParts } = require('../src/main/audio-file.ts');
const { bytesPerSecond, encodeDictationWav } = require('../src/main/streaming-dictation.ts');
const { formatTranscript } = require('../src/renderer/lib/transcript.ts');

test('exports retain the original clock even after an hour; subtitle timing is mandatory', () => {
  const cues = [{ start: 3723456, end: 3724000, text: 'Тест' }];
  assert.equal(formatTranscript(cues, 'txt', false), 'Тест');
  assert.equal(formatTranscript(cues, 'txt', true), '[01:02:03] Тест');
  assert.equal(formatTranscript(cues, 'srt', false), '1\n01:02:03,456 --> 01:02:04,000\nТест\n');
  assert.equal(formatTranscript(cues, 'vtt', false), 'WEBVTT\n\n01:02:03.456 --> 01:02:04.000\nТест\n');
  assert.deepEqual(JSON.parse(formatTranscript(cues, 'json', true)), [{ start: 3723.456, end: 3724, text: 'Тест' }]);
  assert.deepEqual(JSON.parse(formatTranscript(cues, 'json', false)), [{ text: 'Тест' }]);
});

test('file decoding preserves first and last samples and skips long pauses without shifting time', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'chatter-transcript-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'voice.wav');
  const pcm = Buffer.alloc(32 * bytesPerSecond);
  pcm.fill(4, 0, bytesPerSecond * 2);
  pcm.fill(5, 16 * bytesPerSecond);
  writeFileSync(path, encodeDictationWav(pcm));

  const parts = [];
  const recognized: Buffer[] = [];
  const recognize = async (data: Buffer) => { recognized.push(data); return 'sample'; };
  for await (const part of audioFileParts(require('ffmpeg-static'), { path, engine: 'gigaam', language: 'auto' }, recognize, new AbortController().signal)) {
    assert(!part.wav);
    parts.push(part);
  }
  assert.equal(parts.at(-1).processed, 32000);
  const cues = parts.filter(p => p.text);
  assert.equal(cues.length, 3);
  assert.equal(cues[0].start, 0);
  assert.ok(cues[1].start >= 15800 && cues[1].start <= 16000);
  assert.equal(cues[1].end, cues[2].start);
  assert.equal(cues[2].end, 32000);
  assert.deepEqual(Buffer.concat(recognized).filter(b => b !== 0), pcm.filter(b => b !== 0));
});
