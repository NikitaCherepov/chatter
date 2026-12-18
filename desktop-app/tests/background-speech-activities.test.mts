import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import type {
  ActiveBackgroundActivityPreview,
  BackgroundActivityRegistry as Registry,
  BackgroundActivitySnapshot,
} from '../src/main/background-activity-registry';

const { BackgroundActivityRegistry, isSpeechProcessActivityId } = createRequire(import.meta.url)(
  '../src/main/background-activity-registry.ts',
) as {
  BackgroundActivityRegistry: typeof Registry;
  isSpeechProcessActivityId: (id: string) => boolean;
};

test('speech worker appears across chats and stops through its own lifecycle', { timeout: 5000 }, async t => {
  const states: BackgroundActivitySnapshot[] = [];
  const previews: ActiveBackgroundActivityPreview[] = [];
  const registry = new BackgroundActivityRegistry({
    emitState: state => states.push(state),
    emitActivePreview: preview => previews.push(preview),
  });
  registry.setActiveChatId(10);
  const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore', windowsHide: true,
  });
  t.after(() => worker.kill());
  await once(worker, 'spawn');
  const pid = worker.pid!;
  const stop = () => { worker.kill(); };
  worker.once('exit', () => registry.setSpeechProcess('kitten', 'KittenTTS Mini', undefined, stop));
  const exit = once(worker, 'exit');

  registry.setSpeechProcess('kitten', 'KittenTTS Mini', pid, stop);
  const row = states.at(-1)!.activities[0];
  assert.equal(isSpeechProcessActivityId(row.id), true);
  assert.deepEqual(row.openTarget, { type: 'speech_process', engine: 'kitten', pid });
  assert.equal(row.chatId, null);
  assert.equal(previews.length, 1);
  assert.deepEqual(registry.setActiveChatId(20).activities, [row]);
  assert.equal(previews.at(-1)?.active, false);
  assert.deepEqual(registry.clear().activities, [row]);

  assert.deepEqual(registry.stopSpeechProcess('kitten-nano', pid), { stopped: false });
  assert.deepEqual(registry.stopSpeechProcess('kitten', pid + 1), { stopped: false });
  assert.equal(worker.killed, false);
  assert.deepEqual(registry.stopSpeechProcess('kitten', pid), { stopped: true });
  await exit;
  assert.deepEqual(states.at(-1)?.activities, []);
});

test('speech changes preserve browser previews and stale PIDs cannot stop replacements', () => {
  const previews: ActiveBackgroundActivityPreview[] = [];
  const registry = new BackgroundActivityRegistry({
    emitState: () => {},
    emitActivePreview: preview => previews.push(preview),
  });
  registry.upsert({
    id: 'browser-session', chatId: null, title: 'Search', status: 'working',
    openTarget: { type: 'browser_session', sessionId: 'session' }, image: 'preview.png',
  });
  const stop = () => assert.fail('Unexpected stop');
  registry.setSpeechProcess('piper', 'Piper', 10, stop);
  registry.setSpeechProcess('piper', 'Piper', 20, stop);
  assert.deepEqual(registry.stopSpeechProcess('piper', 10), { stopped: false });
  assert.equal(previews.length, 1);
  registry.setActiveChatId(30);
  assert.deepEqual(previews.at(-1), {
    active: true, activityId: 'browser-session', chatId: null, image: 'preview.png',
  });
});
