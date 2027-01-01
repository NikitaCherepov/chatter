import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { audioFileParts, extractMp3 } = require('../src/main/audio-file.ts');
const { TranscriptArchive } = require('../src/main/transcript-archive.ts');
const { bytesPerSecond, encodeDictationWav } = require('../src/main/streaming-dictation.ts');
const { findTranscript, formatTranscript } = require('../src/renderer/lib/transcript.ts');

test('phrase search counts repeated matches and keeps a split phrase on its first timecode', () => {
  const cues = [{ start: 0, end: 1000, text: 'Всё ещё. Всё' }, { start: 1000, end: 2000, text: 'еще. C++ C++' }];
  const { starts, highlights } = findTranscript(cues, ' ВСЕ  ЕЩЕ ');
  assert.deepEqual(starts, [0, 0]);
  assert.deepEqual(highlights.get(0), [{ from: 0, to: 7, index: 0 }, { from: 9, to: 12, index: 1 }]);
  assert.deepEqual(highlights.get(1), [{ from: 0, to: 3, index: 1 }]);
  assert.deepEqual(findTranscript(cues, 'C++').starts, [1000, 1000]);
  assert.deepEqual(findTranscript(cues, 'ещё всё').starts, [0]);
  assert.deepEqual(findTranscript(cues, '  ').starts, []);
});

test('exports retain the original clock even after an hour; subtitle timing is mandatory', () => {
  const cues = [{ start: 3723456, end: 3724000, text: 'Тест' }];
  assert.equal(formatTranscript(cues, 'txt', false), 'Тест');
  assert.equal(formatTranscript(cues, 'txt', true), '[01:02:03] Тест');
  assert.equal(formatTranscript(cues, 'md', true), '**01:02:03**  Тест');
  assert.equal(formatTranscript(cues, 'srt', false), '1\n01:02:03,456 --> 01:02:04,000\nТест\n');
  assert.equal(formatTranscript(cues, 'vtt', false), 'WEBVTT\n\n01:02:03.456 --> 01:02:04.000\nТест\n');
  assert.deepEqual(JSON.parse(formatTranscript(cues, 'json', true)), [{ start: 3723.456, end: 3724, text: 'Тест' }]);
  assert.deepEqual(JSON.parse(formatTranscript(cues, 'json', false)), [{ text: 'Тест' }]);
});

test('video extraction keeps the audio offset and reuses the playable MP3 in history', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'chatter-video-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'video.mp4');
  const ffmpeg = require('ffmpeg-static');
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=128x96:r=5:d=3',
    '-itsoffset', '2', '-f', 'lavfi', '-i', 'sine=d=1', '-c:v', 'mpeg4', '-c:a', 'aac', source], { windowsHide: true });
  const scope = JSON.stringify(['localhost', 1]);
  const archive = new TranscriptArchive(dir);
  const { signal } = new AbortController();
  const track = await archive.prepareMp3(scope, source, output => extractMp3(ffmpeg, source, output, signal), signal);
  assert.equal(track.name, 'video.mp3');
  assert.deepEqual(await archive.list(scope), []);
  const path = await archive.mp3Path(track.audioUrl);
  const pcm = execFileSync(ffmpeg, ['-v', 'error', '-i', path, '-ar', '16000', '-ac', '1', '-f', 's16le', '-'], { windowsHide: true });
  assert(pcm.length > 2.9 * bytesPerSecond);
  assert(!pcm.subarray(0, bytesPerSecond).some(Boolean));
  assert(pcm.subarray(2 * bytesPerSecond).some(Boolean));
  const data = { name: track.name, size: track.size, status: 'done', engine: 'gigaam', language: 'auto',
    elapsed: 350, processed: 3000, format: 'srt', timestamps: true, cues: [{ start: 2000, end: 3000, text: 'Tone' }] };
  await assert.rejects(archive.save(JSON.stringify(['localhost', 2]), data, track));
  const entry = await archive.save(scope, data, track);
  assert.equal(entry.audioUrl, track.audioUrl);
  assert.notEqual((await archive.save(scope, data, track)).id, entry.id);
  await archive.remove(scope, entry.id);
  assert(existsSync(source));
});

test('history survives reopening, is account-specific and deletes only the saved copy', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'chatter-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'clip.wav');
  const wav = encodeDictationWav(Buffer.alloc(bytesPerSecond));
  writeFileSync(source, wav);
  const scope = JSON.stringify(['localhost', 1]);
  const data = { name: 'clip.wav', size: wav.length, status: 'done', engine: 'gigaam', language: 'auto',
    elapsed: 350, processed: 1000, format: 'txt', timestamps: true, cues: [{ start: 0, end: 1000, text: 'Привет' }] };
  const { id } = await new TranscriptArchive(dir).save(scope, data, source);
  const archive = new TranscriptArchive(dir);
  assert.deepEqual(await archive.list(JSON.stringify(['localhost', 2])), []);
  await assert.rejects(archive.open(scope, '..'));
  const saved = await archive.open(scope, id);
  assert.deepEqual(saved.cues, data.cues);
  await archive.saveTranslation(scope, id, 'en', ['Hello']);
  await archive.saveTranslation(scope, id, 'de', ['Hallo']);
  await assert.rejects(archive.saveTranslation(scope, id, '../en', ['Wrong path']));
  await assert.rejects(archive.saveTranslation(scope, id, 'en', ['Extra', 'line']));
  await assert.rejects(archive.saveTranslation(JSON.stringify(['localhost', 2]), id, 'en', ['Other user']));
  const reopened = await new TranscriptArchive(dir).open(scope, id);
  assert.deepEqual(reopened.translations, { en: ['Hello'], de: ['Hallo'] });
  assert.deepEqual(reopened.cues, data.cues);
  assert.equal((await archive.list(scope))[0].translations, undefined);
  assert.equal(reopened.audioUrl, saved.audioUrl);
  const response = await archive.media(new Request(saved.audioUrl, { headers: { Range: 'bytes=12-43' } }));
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 12-43/' + wav.length);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), wav.subarray(12, 44));
  await archive.remove(scope, id);
  assert.equal(existsSync(join(await archive.folder(scope), id)), false);
  assert.deepEqual(readFileSync(source), wav);
  assert.deepEqual(await archive.list(scope), []);
  const missing = await archive.save(scope, data, source + '.missing.wav');
  assert.equal(missing.audioUrl, null);
  assert.deepEqual((await archive.open(scope, missing.id)).cues, data.cues);
});

test('recover copies validated history once and never follows links or replaces target data', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'chatter-recover-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const archive = new TranscriptArchive(dir);
  const source = JSON.stringify(['http://127.0.0.1:39101', 1]);
  const target = JSON.stringify(['local:272993b1-c34f-4696-946c-4c236b019ef1', 1]);
  const wav = encodeDictationWav(Buffer.alloc(bytesPerSecond));
  const path = join(dir, 'clip.wav');
  writeFileSync(path, wav);
  const data = { name: 'clip.wav', size: wav.length, status: 'done', engine: 'gigaam', language: 'auto',
    elapsed: 350, processed: 1000, format: 'txt', timestamps: true, cues: [{ start: 0, end: 1000, text: 'Привет' }] };
  const { id, audioUrl } = await archive.save(source, data, path);
  const folder = join(await archive.folder(source), id);
  await archive.saveTranslation(source, id, 'en', ['Hello']);
  writeFileSync(join(folder, 'translation-fr.json'), '{}');
  writeFileSync(join(folder, 'extra.txt'), 'private');
  const broken = await archive.save(source, data, path);
  writeFileSync(join(await archive.folder(source), broken.id, 'audio.wav'), 'short');
  symlinkSync(folder, join(await archive.folder(source), '12345678-4321-4321-4321-fbcd12123456'), 'junction');
  assert.equal(await archive.recover(source, target), 2);
  const copy = await archive.open(target, id);
  assert.deepEqual(copy.translations, { en: ['Hello'] });
  assert.notEqual(copy.audioUrl, audioUrl);
  assert.deepEqual(readFileSync(await archive.audioPath(copy.audioUrl)), wav);
  assert.equal((await archive.open(target, broken.id)).audioUrl, null);
  for (const [key, file] of [[id, 'extra.txt'], [id, 'translation-fr.json'], [broken.id, 'audio.wav']])
    assert(!existsSync(join(await archive.folder(target), key, file)));
  await archive.saveTranslation(target, id, 'en', ['Hi']);
  assert.equal(await archive.recover(source, target), 0);
  assert.deepEqual((await archive.open(target, id)).translations, { en: ['Hi'] });
  assert.deepEqual((await archive.open(source, id)).translations, { en: ['Hello'] });
  assert.deepEqual(readFileSync(await archive.audioPath(audioUrl)), wav);
});

test('resuming a stopped transcript appends once and keeps its audio and translation prefix', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'chatter-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.wav');
  const wav = encodeDictationWav(Buffer.alloc(bytesPerSecond * 2));
  writeFileSync(path, wav);
  const archive = new TranscriptArchive(dir);
  const scope = JSON.stringify(['localhost', 1]);
  const first = { start: 0, end: 800, text: 'Привет' };
  const saved = await archive.save(scope, { name: 'test.wav', size: wav.length, status: 'stopped', engine: 'gigaam',
    language: 'auto', format: 'srt', timestamps: true, processed: 1000, elapsed: 300, cues: [first] }, path);
  await archive.saveTranslation(scope, saved.id, 'en', ['Hello']);
  const next = { start: 1100, end: 2000, text: 'Мир' };
  const progress = { status: 'done', format: 'srt', timestamps: true, processed: 2000, elapsed: 600, cues: [next] };
  await assert.rejects(archive.append(scope, saved.id, 800, progress));
  await assert.rejects(archive.append(scope, saved.id, 1000, { ...progress, cues: [first] }));
  await archive.append(scope, saved.id, 1000, progress);
  await assert.rejects(archive.append(scope, saved.id, 1000, progress));
  const done = await archive.open(scope, saved.id);
  assert.deepEqual(done.cues, [first, next]);
  assert.deepEqual(done.translations.en, ['Hello']);
  assert.equal(done.audioUrl, saved.audioUrl);
  assert.equal((await archive.list(scope)).length, 1);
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
  const offsetMs = cues[1].processed;
  const resumed = [];
  for await (const part of audioFileParts(require('ffmpeg-static'), { path, engine: 'gigaam', language: 'auto', offsetMs },
    recognize, new AbortController().signal)) resumed.push(part);
  assert.deepEqual(resumed, parts.filter(part => part.processed > offsetMs));
  assert.deepEqual(recognized.at(-1), pcm.subarray(offsetMs * bytesPerSecond / 1000));
});
