import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { createRequire } from 'node:module';
const { CartesiaLiveSpeech } = createRequire(import.meta.url)('../src/services/cartesia-live.ts');

test('live phrases stream before flush, keep their context, and abort a pending read', { timeout: 5000 }, async t => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const contexts: string[] = [];
  let finishPhrase!: () => void;
  let connected = 0;
  server.on('connection', socket => {
    connected++;
    socket.on('message', raw => {
      const msg = JSON.parse(raw.toString());
      assert.equal(msg.continue, true);
      assert.equal(msg.output_format.encoding, 'pcm_s16le');
      if (msg.flush) return;
      assert.ok(msg.transcript.endsWith(' '));
      contexts.push(msg.context_id);
      socket.send(JSON.stringify({ type: 'chunk', context_id: msg.context_id, data: 'AQI=' }));
      finishPhrase = () => socket.send(JSON.stringify({ type: 'flush_done', context_id: msg.context_id }));
    });
  });
  const live = new CartesiaLiveSpeech({ apiKey: 'fixture', version: 'test', model: 'test', voice: 'voice', language: 'ru' },
    () => new WebSocket('ws://127.0.0.1:' + address.port));
  t.after(() => { live.close(); for (const socket of server.clients) socket.terminate(); server.close(); });
  const signal = new AbortController();
  for (const text of ['Проверю прогноз.', 'Сегодня солнечно.']) {
    const phrase = live.phrase(text, signal.signal);
    assert.deepEqual((await phrase.next()).value, Buffer.from([1, 2]));
    finishPhrase();
    assert.equal((await phrase.next()).done, true);
  }
  assert.equal(connected, 1);
  assert.equal(contexts[0], contexts[1]);
  // A tool call can exceed the upstream context lifetime. Reuse the transport only.
  await new Promise(resolve => setTimeout(resolve, 1050));
  const pending = live.phrase('Последняя фраза.', signal.signal);
  await pending.next();
  assert.notEqual(contexts[1], contexts[2]);
  assert.equal(connected, 1);
  const waiting = pending.next();
  signal.abort();
  await assert.rejects(waiting);
});
