import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { MessageAudio } from '../src/types';
import type { TtsProvider, TtsStreams as Service } from '../src/services/tts-stream';

const { TtsStreams, TtsStreamError } = createRequire(import.meta.url)('../src/services/tts-stream.ts') as
  { TtsStreams: typeof Service; TtsStreamError: new (status: number, error: string) => Error };
const input = { provider: 'cartesia', voice_id: 'chosen-voice', language: 'ru', text: 'Hello.' };
const live_id = '40a4ef4f-855d-4c12-8207-0ecb62d80b19';

function fixture(stream: TtsProvider['stream'], createLive?: TtsProvider['createLive']) {
  let version = 'variant-0';
  let content = 'Raw intermediate text.\n\nHello. World!';
  let stored: MessageAudio | undefined;
  const writes: Buffer[] = [];
  const spoolPaths: string[] = [];
  const streams = new TtsStreams({
    providers: new Map([['cartesia', { available: () => true, sampleRate: 24000, stream, createLive }]]),
    readMessage(user, messageId) {
      if (user !== 1 || messageId !== 20) throw new TtsStreamError(403, 'access_denied');
      return { version, content, audio: stored };
    },
    async saveMessage(user, messageId, snapshot, audio, wave) {
      if (user !== 1 || messageId !== 20) throw new TtsStreamError(403, 'access_denied');
      if (version !== snapshot) throw new TtsStreamError(409, 'tts_message_changed');
      if (!Buffer.isBuffer(wave)) spoolPaths.push(wave.path);
      writes.push(Buffer.isBuffer(wave) ? wave : await readFile(wave.path));
      return stored = { ...audio, url: `/api/v1/audio/${writes.length}.wav` };
    },
  });
  return { streams, writes, spoolPaths, edit: () => { version = 'variant-1'; content = 'Edited content'; stored = undefined; } };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function collect<T>(stream: AsyncIterable<T>) {
  const received: T[] = [];
  for await (const item of stream) received.push(item);
  return received;
}

test('streams aligned mono PCM and independently binds one audio result for concurrent clients', async () => {
  let calls = 0;
  const gate = deferred();
  const { streams, writes } = fixture(async function* () {
    calls++;
    yield Buffer.from([1, 2, 3]);
    await gate.promise;
    yield Buffer.from([4, 5, 6]);
  });
  const request = { ...input, message_id: 20 };
  const abort = new AbortController();
  const first = streams.open(1, request, abort.signal)[Symbol.asyncIterator]();
  const second = collect(streams.open(1, request));
  assert.deepEqual((await first.next()).value, { type: 'audio', data: 'AQI=', sample_rate: 24000 });
  assert.equal(writes.length, 0);
  abort.abort();
  assert.equal((await first.next()).done, true);
  gate.resolve();
  const frames = await second;
  assert.equal(calls, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].toString('ascii', 0, 4), 'RIFF');
  assert.equal(writes[0].readUInt32LE(24), 24000);
  assert.deepEqual(writes[0].subarray(44), Buffer.from([1, 2, 3, 4, 5, 6]));
  assert.deepEqual(await collect(streams.open(1, request)), [frames[2]]);
  assert.equal(calls, 1);
  await collect(streams.open(1, { ...request, regenerate: true }));
  assert.equal(calls, 2);
  assert.equal(writes.length, 2);
});

test('an edit during streaming prevents the stale waveform from overwriting message audio', async () => {
  const gate = deferred();
  const { streams, writes, edit } = fixture(async function* () {
    yield Buffer.from([1, 2]);
    await gate.promise;
  });
  const request = { ...input, message_id: 20 };
  assert.throws(() => streams.open(2, request), /access_denied/);
  const frames = streams.open(1, request)[Symbol.asyncIterator]();
  await frames.next();
  edit();
  gate.resolve();
  assert.deepEqual((await frames.next()).value, { type: 'error', error: 'tts_message_changed' });
  assert.equal(writes.length, 0);
});

test('orders live provider phrases, replays cached PCM and binds only the selected final phrases', async () => {
  const gate = deferred();
  let opened = 0, closed = 0;
  const phrases: string[] = [];
  const { streams, writes } = fixture(async function* () {
    assert.fail('Live transport should be used for live phrases');
  }, () => {
    opened++;
    return {
      async *phrase(text) {
        phrases.push(text);
        if (text === 'Hello.') await gate.promise;
        yield Buffer.from([phrases.length, 0]);
      },
      close() { closed++; },
    };
  });
  const first = collect(streams.open(1, { ...input, live_id, part: 0 }));
  const replay = collect(streams.open(1, { ...input, live_id, part: 0 }));
  const extra = collect(streams.open(1, { ...input, live_id, part: 1, text: 'Discarded.' }));
  const last = collect(streams.open(1, { ...input, live_id, part: 3, text: 'World!' }));
  const final = { live_id, message_id: 20, parts: [0, 3], text: 'Hello.\n World!',
    message_content: 'Raw intermediate text.\n\nHello. World!' };
  await assert.rejects(streams.finish(2, final), /tts_live_not_found/);
  await assert.rejects(streams.finish(1, { ...final, text: 'Wrong.' }), /tts_live_text_mismatch/);
  await assert.rejects(streams.finish(1, { ...final, parts: [3, 0] }), /invalid_tts_parts/);
  const ready = streams.finish(1, final);
  const repeated = streams.finish(1, final);
  assert.throws(() => streams.open(1, { ...input, live_id, part: 4 }), /tts_live_finalized/);
  assert.deepEqual(phrases, ['Hello.']);
  gate.resolve();
  const [firstFrames] = await Promise.all([first, extra, last]);
  assert.deepEqual(phrases, ['Hello.', 'Discarded.', 'World!']);
  assert.deepEqual(await repeated, await ready);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].subarray(44), Buffer.from([1, 0, 3, 0]));
  assert.equal(opened, 1);
  assert.equal(closed, 1);
  assert.deepEqual(await replay, firstFrames);
  assert.deepEqual(await streams.finish(1, final), await ready);
  assert.throws(() => streams.open(1, { ...input, live_id, part: 0 }), /tts_live_finalized/);
});

test('completed turns release session slots and finish receipts reject stale message content', async () => {
  let calls = 0;
  const { streams, writes, edit } = fixture(async function* () {
    calls++;
    yield Buffer.from([1, 0]);
  });
  const request = { ...input, live_id: randomUUID(), part: 0 };
  await collect(streams.open(1, request));
  edit();
  await assert.rejects(streams.finish(1, {
    live_id: request.live_id, message_id: 20, parts: [0], text: request.text,
    message_content: 'Raw intermediate text.\n\nHello. World!',
  }), /tts_message_changed/);
  assert.equal(writes.length, 0);

  for (let turn = 0; turn < 8; turn++) {
    const live_id = randomUUID();
    await collect(streams.open(1, { ...input, live_id, part: 0 }));
    const finish = { live_id, message_id: 20, parts: [0], text: input.text, message_content: 'Edited content' };
    const audio = await streams.finish(1, finish);
    assert.deepEqual(await streams.finish(1, finish), audio);
  }
  assert.equal(writes.length, 8);
  assert.equal(calls, 9);
});

test('a failed live phrase releases its bytes and can be synthesized on a new connection', async () => {
  let opened = 0, closed = 0;
  const { streams, writes } = fixture(async function* () {
    assert.fail('Live transport should be used for live phrases');
  }, () => {
    const attempt = ++opened;
    return {
      async *phrase() {
        yield Buffer.from([attempt, 0]);
        if (attempt === 1) throw Error('provider connection stopped');
      },
      close() { closed++; },
    };
  });
  const request = { ...input, live_id, part: 0 };
  const failed = await collect(streams.open(1, request));
  assert.deepEqual(failed.at(-1), { type: 'error', error: 'tts_generation_error' });
  assert.equal(closed, 1);
  await assert.rejects(streams.finish(1, { live_id, message_id: 20, parts: [0], text: input.text }), /tts_part_missing/);
  const retry = await collect(streams.open(1, request));
  assert.deepEqual(retry.at(-1), { type: 'done' });
  await streams.finish(1, { live_id, message_id: 20, parts: [0], text: input.text });
  assert.deepEqual(writes[0].subarray(44), Buffer.from([2, 0]));
  assert.equal(opened, 2);
  assert.equal(closed, 2);
});

test('a live phrase interrupted mid-audio recovers via the regular stream and is saved exactly once', async () => {
  const normal: string[] = [];
  const live: string[] = [];
  const { streams, writes } = fixture(async function* ({text}) {
    normal.push(text);
    yield Buffer.from([8, 0, 9, 0]);
  }, () => ({
    async *phrase(text) {
      live.push(text);
      yield Buffer.from([1, 0]);
      if (text === 'Небо.') throw new Error('test disconnect');
    },
    close() {},
  }));
  const request = { ...input, live_id, part: 0, text: 'Небо.' };
  const failed = await collect(streams.open(1, request));
  assert.equal(failed[0].type, 'audio');
  assert.equal(failed.at(-1)?.type, 'error');
  const following = collect(streams.open(1, { ...request, part: 1, text: 'Ветер.' }));
  assert.throws(() => streams.open(1, { ...request, text: 'Чужой текст.', recover_phrase: true }), /tts_part_text_changed/);
  const recovered = await collect(streams.open(1, { ...request, recover_phrase: true }));
  assert.equal(recovered.at(-1)?.type, 'done');
  assert.deepEqual(await collect(streams.open(1, request)), recovered);
  await following;
  await streams.finish(1, { live_id, message_id: 20, parts: [0, 1], text: 'Небо. Ветер.' });
  assert.deepEqual(normal, ['Небо.']);
  assert.deepEqual(live, ['Небо.', 'Ветер.']);
  assert.deepEqual(writes[0].subarray(44), Buffer.from([8, 0, 9, 0, 1, 0]));
});

test('a ten minute recording streams from disk and replays after a second subscriber joins', async () => {
  const gate = deferred();
  const bytesPerSecond = 24_000 * 2;
  const pcm = Buffer.alloc(bytesPerSecond, 3);
  const { streams, writes, spoolPaths } = fixture(async function* () {
    for (let second = 0; second < 200; second++) yield pcm;
    await gate.promise;
    for (let second = 200; second < 600; second++) yield pcm;
  });
  const request = { ...input, message_id: 20 };
  const listener = new AbortController();
  const initial = streams.open(1, request, listener.signal)[Symbol.asyncIterator]();
  assert.equal((await initial.next()).value?.type, 'audio');
  listener.abort();
  await initial.next();
  const replay = streams.open(1, request);
  gate.resolve();

  let bytes = 0;
  for await (const frame of replay) {
    assert.notEqual(frame.type, 'error');
    if (frame.type === 'audio') {
      const length = Buffer.from(frame.data, 'base64').length;
      assert.ok(length <= 32768);
      bytes += length;
    }
  }
  assert.equal(bytes, 600 * bytesPerSecond);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].readUInt32LE(40), bytes);
  assert.equal(writes[0].length, bytes + 44);
  assert.equal(writes[0].at(-1), 3);
  assert.equal(spoolPaths.length, 1);
  for (let attempt = 0; attempt < 20; attempt++) {
    if (!await access(spoolPaths[0]).then(() => true, () => false)) break;
    await delay(10);
  }
  await assert.rejects(access(spoolPaths[0]), { code: 'ENOENT' });
});

test('an oversized fixed recording stops at the disk spool limit', async () => {
  const pcm = Buffer.alloc(8 * 1024 * 1024);
  const { streams, writes } = fixture(async function* () {
    for (let part = 0; part < 9; part++) yield pcm;
  });
  let last: string | undefined;
  for await (const frame of streams.open(1, { ...input, message_id: 20 })) {
    if (frame.type !== 'audio') last = frame.type === 'error' ? frame.error : frame.type;
  }
  assert.equal(last, 'tts_audio_too_large');
  assert.deepEqual(writes, []);
});

test('a live fallback tail can use the full text limit, within the global PCM cache budget', async () => {
  const gate = deferred();
  const pcm = Buffer.alloc(32 * 1024 * 1024);
  const { streams } = fixture(async function* () {
    yield pcm;
    await gate.promise;
  });
  const client = new AbortController();
  const text = 'a'.repeat(20_000);
  try {
    const active = Array.from({ length: 2 }, (_value, index) =>
      streams.open(index + 1, { ...input, text, live_id: randomUUID(), part: 0 }, client.signal)[Symbol.asyncIterator]());
    await Promise.all(active.map(async iterator => assert.equal((await iterator.next()).value?.type, 'audio')));
    assert.deepEqual(await collect(streams.open(3, { ...input, text, live_id: randomUUID(), part: 0 })),
      [{ type: 'error', error: 'tts_audio_too_large' }]);
    client.abort();
    await Promise.all(active.map(iterator => iterator.next()));
  } finally { gate.resolve(); }
});
