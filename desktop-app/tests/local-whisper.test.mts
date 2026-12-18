import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { LocalWhisper } = createRequire(import.meta.url)('../src/main/local-whisper.ts');
const exe = fileURLToPath(new URL('../models/whisper-server.exe', import.meta.url));
const model = fileURLToPath(new URL('../models/ggml-small.bin', import.meta.url));

test('recorders share Whisper until the last microphone releases it', {
  skip: process.platform !== 'win32' || !existsSync(exe) || !existsSync(model),
  timeout: 25_000,
}, async t => {
  const service = new LocalWhisper(exe, model, 100);
  t.after(() => service.close());
  const chat = new EventEmitter(), shell = new EventEmitter();
  service.setRecording(chat, true);
  service.setRecording(shell, true);
  const first = service.worker;
  await first.ready;
  const exit = once(first.child, 'exit');
  chat.emit('destroyed');
  await delay(250);
  assert.equal(first.child.exitCode, null);
  assert.equal(first.child.killed, false);
  assert.equal(service.worker, first);
  shell.emit('did-start-navigation', {}, '', false, true);
  await exit;
  assert.equal(service.worker, undefined);
  assert.equal(shell.listenerCount('destroyed'), 0);
});
