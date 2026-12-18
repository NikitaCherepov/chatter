import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { SpeechWarmup } = createRequire(import.meta.url)('../src/main/speech-warmup.ts');

test('only the selected local voice is preloaded and manual unload survives repeated settings', async () => {
  const calls: string[] = [];
  const engine = (id: string) => ({
    warm: async (voice: string) => { calls.push(id + '/' + voice); },
    close: () => { calls.push('close ' + id); },
  });
  const a = engine('a');
  const b = engine('b');
  const settings = new SpeechWarmup(new Map([['a', a], ['b', b]]));
  const first = { engine: 'a', voice: 'one', warmOnStartup: false };
  await settings.configure(first);
  assert.deepEqual(calls, []);
  const enabled = { ...first, warmOnStartup: true };
  await settings.configure(enabled);
  a.close();
  await settings.configure({ ...enabled });
  assert.deepEqual(calls, ['a/one', 'close a']);
  await settings.configure({ ...enabled, engine: 'b' });
  assert.equal(settings.shouldRetain('a'), false);
  assert.equal(settings.shouldRetain('b'), true);
  await settings.configure({ ...enabled, engine: 'b', voice: 'two' });
  await settings.configure({ ...enabled, engine: 'remote' });
  assert.deepEqual(calls.slice(2), ['close a', 'b/one', 'close b', 'b/two', 'close b']);
});

test('changing models supersedes an unfinished startup warmup', async () => {
  let cancel!: (error: Error) => void;
  const engine = {
    warm: () => new Promise<void>((_, reject) => { cancel = reject; }),
    close: () => cancel(Error('warmup interrupted')),
  };
  const settings = new SpeechWarmup(new Map([['a', engine]]));
  const first = settings.configure({ engine: 'a', voice: 'one', warmOnStartup: true });
  await settings.configure({ engine: 'builtin', voice: 'system', warmOnStartup: false });
  await first;
  assert.equal(settings.shouldRetain('a'), false);
});
