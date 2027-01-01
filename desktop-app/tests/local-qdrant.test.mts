import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const desktop = path.resolve(import.meta.dirname, '..');
const runtime = path.join(desktop, 'release/local-runtime/local-backend');
test('Qdrant persists indexed memory under a deep Windows profile', {
  skip: process.platform !== 'win32' || !fs.existsSync(path.join(runtime, 'qdrant.exe')) ? 'Requires Windows and prepare:local' : false,
  timeout: 45_000,
}, async t => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'chatter-q-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true, maxRetries: 5 }));
  const cwd = path.join(root, 'профиль-'.padEnd(Math.max(8, 177 - root.length), 'x'));
  fs.mkdirSync(cwd);
  fs.mkdirSync(path.join(root, 'dist'));
  fs.copyFileSync(path.join(runtime, 'qdrant.exe'), path.join(root, 'qdrant.exe'));
  fs.copyFileSync(path.join(desktop, 'scripts/local-start.cjs'), path.join(root, 'start.cjs'));
  // Return the worker's private endpoint to the test instead of starting the web server.
  fs.writeFileSync(path.join(root, 'dist/server.js'), 'process.send([process.env.QDRANT_URL, process.env.QDRANT_API_KEY])');
  for (const first of [true, false]) {
    const worker = fork(path.join(root, 'start.cjs'), [], { cwd, windowsHide: true,
      execPath: path.join(runtime, 'node.exe'), execArgv: [], env: { ...process.env, CHATTER_LOCAL_DESKTOP: '1' } });
    const exit = once(worker, 'exit');
    const timer = setTimeout(() => worker.kill(), 20_000);
    try {
      const [[url, key]] = await Promise.race([once(worker, 'message'), exit.then(() => { throw Error('worker exited'); })]);
      const request = async (tail: string, body?: object) => {
        const response = await fetch(url + '/collections/chatter_memory' + tail, {
          headers: { 'api-key': key, 'content-type': 'application/json' },
          method: body ? 'PUT' : 'GET', body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
        });
        const data: any = await response.json();
        assert.equal(response.status, 200, JSON.stringify(data.status));
        return data.result;
      };
      if (first) {
        await request('', { vectors: { size: 384, distance: 'Cosine', on_disk: true }, hnsw_config: { on_disk: true }, on_disk_payload: true });
        await request('/index?wait=true', { field_name: 'user_id', field_schema: 'integer' });
        await request('/points?wait=true', { points: [{ id: 1, vector: Array(384).fill(1), payload: { user_id: 17 } }] });
      }
      assert.equal((await request('/points/1')).payload.user_id, 17);
    } finally {
      if (worker.connected) worker.send('shutdown', () => {});
      try { await exit; } finally { clearTimeout(timer); }
    }
  }
});
