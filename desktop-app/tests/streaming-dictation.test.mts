import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const { StreamingDictation } = require('../src/main/streaming-dictation.ts');
const ffmpeg = require('ffmpeg-static');

// Each second of voiced PCM has a unique value. This exposes gaps and duplication at a splice.
function recording(values: number[]) {
  const size = values.length * 32000;
  const wav = Buffer.alloc(44 + size);
  wav.write('RIFF'); wav.writeUInt32LE(size + 36, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(size, 40);
  values.forEach((value, i) => { for (let j = 0; j < 16000; j++) wav.writeInt16LE(value, 44 + i*32000 + j*2); });
  return wav;
}

test('a phrase settled before Stop is excluded from the final request', { timeout: 6000 }, async t => {
  const audio = recording([1000, 1000, 1000, 0, 0, 0, 2000, 2000]);
  const settled = Promise.withResolvers<void>();
  let stopping = false;
  let finalCalls = 0;
  const recognizer = {
    async segment(wav: Buffer, _language: string, _signal: AbortSignal, seal: boolean) {
      let first = false, tail = false;
      for (let i = 44; i < wav.length; i += 2) {
        first ||= wav.readInt16LE(i) === 1000;
        tail ||= wav.readInt16LE(i) === 2000;
      }
      if (!stopping && first && seal) settled.resolve();
      if (stopping) {
        assert.equal(first, false, 'already settled PCM reached the final recognizer');
        if (tail && seal) finalCalls++;
      }
      return { text: [first && 'first', tail && 'last'].filter(Boolean).join(' '), segments: [] };
    },
  };
  const session = new StreamingDictation(ffmpeg, recognizer, 'en');
  t.after(() => session.cancel());
  const end = 44 + 6 * 32000;
  await session.write(audio.subarray(0, end));
  await settled.promise;
  stopping = true;
  await session.write(audio.subarray(end));
  assert.equal(await session.finish(), 'first last');
  assert.equal(finalCalls, 1);
});

for (const [noise, resumedVoice] of [[40, 0], [40, 2000], [0, 45]]) {
  test('a pause preempts the draft and reuses the accurate pass, resumed level=' + resumedVoice, { timeout: 6000 }, async t => {
    const draft = Promise.withResolvers<void>();
    const accurate = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const calls: string[] = [];
    let aborted = false;
    const values = [1000, 1000, noise];
    if (resumedVoice) values.push(resumedVoice, resumedVoice);
    const audio = recording(values);
    const recognizer = {
      async segment(wav: Buffer, _language: string, signal: AbortSignal, seal: boolean) {
        if (!seal) {
          draft.resolve();
          await new Promise<void>(resolve => signal.addEventListener('abort', () => { aborted = true; resolve(); }, { once: true }));
          signal.throwIfAborted();
        }
        let first = false, last = false;
        for (let i = 44; i < wav.length; i += 2) {
          first ||= wav.readInt16LE(i) === 1000;
          last ||= Boolean(resumedVoice) && wav.readInt16LE(i) === resumedVoice;
        }
        const text = [first && 'first', last && 'last'].filter(Boolean).join(' ');
        calls.push(text);
        if (first) { accurate.resolve(); await release.promise; }
        return { text, segments: [] };
      },
    };
    const session = new StreamingDictation(ffmpeg, recognizer, 'en');
    t.after(() => { release.resolve(); session.cancel(); });
    const midSpeech = 44 + 70000, midPause = 44 + 89600;
    await session.write(audio.subarray(0, midSpeech));
    await draft.promise;
    await session.write(audio.subarray(midSpeech, midPause));
    await accurate.promise; // Less than a second since the draft; the periodic tick cannot fire yet.
    assert.equal(aborted, true);
    await session.write(audio.subarray(midPause));
    const final = session.finish();
    release.resolve();
    assert.equal(await final, resumedVoice ? 'first last' : 'first');
    assert.deepEqual(calls, resumedVoice ? ['first', 'last'] : ['first']);
  });
}

for (const pauses of [true, false]) {
  test('finalization preserves each spoken interval once, pauses=' + pauses, async t => {
    const words = Array.from({ length: 20 }, (_, i) => i + 1000);
    const audio = recording(words.flatMap((word, i) => pauses && i % 4 === 3 ? [word, 0] : [word]));
    const recognizer = {
      async segment(wav: Buffer) {
        const segments: { text: string; end: number }[] = [];
        let previous = 0;
        for (let i = 44; i < wav.length; i += 2) {
          const value = wav.readInt16LE(i);
          if (value && value !== previous) segments.push({ text: ' ' + value, end: 0 });
          if (value) segments[segments.length - 1].end = (i - 42) / 32000;
          previous = value;
        }
        return { text: segments.map(s => s.text).join(''), segments };
      },
    };
    const session = new StreamingDictation(ffmpeg, recognizer, 'en');
    t.after(() => session.cancel());
    for (let i = 0; i < audio.length; i += 8192) await session.write(audio.subarray(i, i + 8192));
    assert.equal(await session.finish(), words.join(' '));
  });
}
