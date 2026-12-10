import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const profile = mkdtempSync(path.join(tmpdir(), 'chatter-music-volume-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
try {
  const fixture = fileURLToPath(new URL('./music-volume.electron.cjs', import.meta.url));
  const result = spawnSync(require('electron'), [`--user-data-dir=${profile}`, fixture],
    { env, windowsHide: true, timeout: 30000, stdio: 'inherit' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0);
} finally {
  assert.equal(path.dirname(path.resolve(profile)), path.resolve(tmpdir()));
  assert.ok(path.basename(profile).startsWith('chatter-music-volume-'));
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
