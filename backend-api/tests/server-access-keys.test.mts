import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'chatter-server-keys-'));
const file = join(dir, 'test.sqlite');
process.env.API_DB_PATH = file;
process.env.ENCRYPTION_KEY = randomUUID();
const { db } = await import('../src/db.js');
const { runMigrations } = await import('../src/services/migrations.js');
const { createServerAccessKey, validateServerAccessKey, revealServerAccessKey, listServerAccessKeys, revokeServerAccessKey } =
  await import('../src/services/server-access-keys.js');
const { rotateDatabase } = createRequire(import.meta.url)('../scripts/rotate-encryption.cjs');

try {
  runMigrations({ stopAfter: '0015_room_rules' });
  const legacy = 'chatter_sk_' + randomUUID();
  const id = Number(db.prepare('INSERT INTO server_access_keys(name, key_hash, key_prefix) VALUES (?, ?, ?)')
    .run('Legacy', createHash('sha256').update(legacy).digest('hex'), legacy.slice(0, 18)).lastInsertRowid);
  runMigrations();
  const issued = createServerAccessKey('Friends');
  const encrypted = (id: number) => db.prepare('SELECT key_encrypted FROM server_access_keys WHERE id=?').pluck().get(id);
  assert.equal(revealServerAccessKey(id), null);
  assert.equal(validateServerAccessKey(legacy + 'invalid'), null);
  assert.equal(encrypted(id), null);
  assert.equal(validateServerAccessKey(legacy)?.id, id);
  assert.equal(revealServerAccessKey(id), legacy);
  assert.equal(revealServerAccessKey(issued.id), issued.key);
  assert.ok(encrypted(issued.id) && encrypted(issued.id) !== issued.key);
  const list = JSON.stringify(listServerAccessKeys());
  assert.ok(!list.includes(issued.key) && !list.includes(legacy) && !list.includes('key_encrypted') && !list.includes('key_hash'));
  const next = randomUUID();
  rotateDatabase(file, process.env.ENCRYPTION_KEY, next);
  process.env.ENCRYPTION_KEY = next;
  assert.equal(revealServerAccessKey(id), legacy);
  assert.equal(revealServerAccessKey(issued.id), issued.key);
  db.prepare('UPDATE server_access_keys SET key_encrypted=? WHERE id=?').run(encrypted(id), issued.id);
  assert.throws(() => revealServerAccessKey(issued.id), /invalid_key_copy/);
  revokeServerAccessKey(id);
  assert.equal(encrypted(id), null);
  assert.equal(validateServerAccessKey(legacy), null);
  assert.equal(revealServerAccessKey(id), null);
  delete process.env.ENCRYPTION_KEY;
  const hashOnly = createServerAccessKey('Local');
  assert.equal(validateServerAccessKey(hashOnly.key)?.id, hashOnly.id);
  assert.equal(revealServerAccessKey(hashOnly.id), null);
  process.env.ENCRYPTION_KEY = next;
  assert.equal(validateServerAccessKey(hashOnly.key)?.id, hashOnly.id);
  assert.equal(revealServerAccessKey(hashOnly.id), hashOnly.key);
  console.log('PASS server access keys: migration, list privacy, reveal, rotation, swapped copies and revocation');
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
