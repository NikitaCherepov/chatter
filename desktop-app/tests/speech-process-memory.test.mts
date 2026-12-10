import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { speechProcessMemory } = createRequire(import.meta.url)('../src/main/speech-process-memory.ts');

test('an empty process list needs no OS samples', async () => {
  assert.deepEqual(await speechProcessMemory([]), {});
});

test('memory follows private resident allocations in the requested worker', {
  skip: !['win32', 'linux', 'darwin'].includes(process.platform), timeout: 20_000,
}, async t => {
  const worker = spawn(process.execPath, ['-e',
    "process.on('message', () => { global.held = Buffer.alloc(64 * 1024 ** 2, 1); process.send('allocated'); }); process.send('ready');",
  ], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  t.after(() => worker.kill());
  await once(worker, 'message');
  const pid = worker.pid!;
  const before = await speechProcessMemory([pid]);
  assert.deepEqual(Object.keys(before), [String(pid)]);
  assert.ok(before[pid] > 0);
  const allocated = once(worker, 'message');
  worker.send('allocate');
  await allocated;
  const after = await speechProcessMemory([pid]);
  assert.ok(after[pid] - before[pid] > 40 * 1024 ** 2, 'private RAM should grow after touching 64 MiB');
});
