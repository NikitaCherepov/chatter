import crypto from 'node:crypto';
import { db } from '../db.js';
import { decryptJson, encryptJson } from '../utils/encryption.js';

const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

export const isServerAccessKeyGateEnabled = () => {
  const row = db.prepare('SELECT enabled FROM server_access_key_state WHERE id = 1').get() as { enabled: number } | undefined;
  return row?.enabled === 1;
};

export const isServerAccessKeyActive = (keyId: number) => Boolean(db.prepare(
  'SELECT 1 FROM server_access_keys WHERE id = ? AND revoked_at IS NULL'
).get(keyId));

export const validateServerAccessKey = (rawKey: string) => {
  const key = `${rawKey || ''}`.trim();
  if (!key) return null;
  const row = db.prepare('SELECT id, name, key_prefix, key_encrypted IS NULL AS legacy FROM server_access_keys WHERE key_hash = ? AND revoked_at IS NULL')
    .get(hashKey(key)) as { id: number; name: string; key_prefix: string; legacy: number } | undefined;
  if (!row) return null;
  // Old shared passes only have a hash. Migrate once, only after the active key matches.
  const copy = row.legacy && process.env.ENCRYPTION_KEY ? encryptJson(key) : null;
  const result = db.prepare(`UPDATE server_access_keys SET last_used_at = CURRENT_TIMESTAMP,
    key_encrypted = COALESCE(key_encrypted, ?) WHERE id = ? AND revoked_at IS NULL`).run(copy, row.id);
  return result.changes ? { id: row.id, name: row.name, key_prefix: row.key_prefix } : null;
};

export const createServerAccessKey = (nameRaw: string) => {
  const name = `${nameRaw || ''}`.trim().slice(0, 100) || 'Ключ доступа';
  const key = `chatter_sk_${crypto.randomBytes(32).toString('base64url')}`;
  const keyPrefix = `${key.slice(0, 18)}…`;
  const result = db.transaction(() => {
    db.prepare('UPDATE server_access_key_state SET enabled = 1 WHERE id = 1').run();
    return db.prepare('INSERT INTO server_access_keys (name, key_hash, key_prefix, key_encrypted) VALUES (?, ?, ?, ?)')
      .run(name, hashKey(key), keyPrefix, process.env.ENCRYPTION_KEY ? encryptJson(key) : null);
  })();
  return { id: Number(result.lastInsertRowid), name, key, key_prefix: keyPrefix };
};

export const associateServerAccessKeyUser = (keyId: number, userId: number) => db.prepare(`
  INSERT INTO server_access_key_users (key_id, user_id) VALUES (?, ?)
  ON CONFLICT(key_id, user_id) DO UPDATE SET last_used_at = CURRENT_TIMESTAMP
`).run(keyId, userId);

export function revealServerAccessKey(keyId: number) {
  const row = db.prepare('SELECT key_encrypted, key_hash FROM server_access_keys WHERE id = ? AND revoked_at IS NULL')
    .get(keyId) as { key_encrypted: string | null; key_hash: string } | undefined;
  if (!row?.key_encrypted) return null;
  const key = decryptJson<string>(row.key_encrypted);
  if (typeof key !== 'string' || hashKey(key) !== row.key_hash) throw Error('invalid_key_copy');
  return key;
}

export const revokeServerAccessKey = (keyId: number) => db.prepare(
  'UPDATE server_access_keys SET key_encrypted = NULL, revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP) WHERE id = ?'
).run(keyId);

export const listServerAccessKeys = () => db.prepare(`
  SELECT k.id, k.name, k.key_prefix, k.created_at, k.last_used_at, k.revoked_at,
    k.revoked_at IS NULL AND k.key_encrypted IS NOT NULL AS can_reveal,
    COUNT(ku.user_id) AS user_count,
    COALESCE(SUM(u.weekly_tokens_used), 0) AS weekly_tokens_used
  FROM server_access_keys k
  LEFT JOIN server_access_key_users ku ON ku.key_id = k.id
  LEFT JOIN users u ON u.id = ku.user_id
  GROUP BY k.id ORDER BY k.id DESC
`).all();

export const getLastServerAccessKeyForUser = (userId: number) => db.prepare(`
  SELECT k.id, k.name, k.key_prefix, ku.last_used_at, k.revoked_at
  FROM server_access_key_users ku JOIN server_access_keys k ON k.id = ku.key_id
  WHERE ku.user_id = ? ORDER BY datetime(ku.last_used_at) DESC, k.id DESC LIMIT 1
`).get(userId) || null;
