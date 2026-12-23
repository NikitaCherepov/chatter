import fs from 'node:fs';
import { db } from '../db.js';
import { getUploadsDir } from './image-storage.js';
import { getPlanLimits, loadPlanLimitsFromDb } from './plan-limits.js';

export const MiB = 1024 * 1024;
export function expiry(days: unknown) {
  const ttl = Number(days ?? 0);
  if (![0, 1, 7, 30].includes(ttl)) throw Error('invalid_expiry');
  return ttl ? Math.floor(Date.now() / 1000) + ttl * 86400 : null;
}
const defaults = { poolMiB: 8192, reserveMiB: 2048, fileMiB: 500, analysisMiB: 25 };
const maximums = { poolMiB: 1048576, reserveMiB: 1048576, fileMiB: 4096, analysisMiB: 25 };

// Index just the metadata. Summing usage never reads extracted document text.
const indexColumns = `filename, user_id, name, size_bytes, message_id, chat_id`;
const messageFiles = (source: string) =>
  `
  SELECT json_extract(a.value,'$.filename'), m.user_id, json_extract(a.value,'$.name'),
         json_extract(a.value,'$.size_bytes'), m.id, m.chat_id
  FROM ` +
  source +
  ` m, json_each(CASE WHEN json_valid(m.attachments) THEN m.attachments ELSE '[]' END) a
  WHERE m.role='user' AND a.type='object' AND json_extract(a.value,'$.url') LIKE '/api/v1/attachments/%'`;

export function initStorage() {
  db.transaction(() => {
    const migrate = !db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='storage_documents'")
      .get();
    db.exec(`
      CREATE TABLE IF NOT EXISTS storage_overrides (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, mib INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS storage_documents (
        filename TEXT PRIMARY KEY NOT NULL, user_id INTEGER NOT NULL, name TEXT NOT NULL,
        size_bytes INTEGER NOT NULL, message_id INTEGER, chat_id INTEGER, upload_id TEXT UNIQUE,
        pending_until INTEGER, expires_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS storage_owner ON storage_documents(user_id);
      CREATE INDEX IF NOT EXISTS storage_page ON storage_documents(user_id,size_bytes,filename) WHERE message_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS storage_message ON storage_documents(message_id);
      CREATE INDEX IF NOT EXISTS storage_expires ON storage_documents(expires_at);
      CREATE INDEX IF NOT EXISTS storage_pending ON storage_documents(pending_until);
      CREATE INDEX IF NOT EXISTS storage_photos ON media_assets(user_id,size_bytes) WHERE kind='user_photo';
      CREATE TRIGGER IF NOT EXISTS storage_msg_removed AFTER DELETE ON chat_messages BEGIN
        UPDATE storage_documents SET pending_until=unixepoch(), message_id=NULL WHERE message_id=OLD.id;
      END;
    `);
    for (const [action, event] of [
      ['insert', 'INSERT'],
      ['update', 'UPDATE OF attachments, user_id, chat_id'],
    ]) {
      db.exec(
        `CREATE TRIGGER IF NOT EXISTS storage_msg_` +
          action +
          ` AFTER ` +
          event +
          ` ON chat_messages
        WHEN NEW.role='user' AND (` +
          (action === 'update' ? 'OLD.attachments IS NOT NULL OR ' : '') +
          `NEW.attachments IS NOT NULL)
        BEGIN
          UPDATE storage_documents SET pending_until=unixepoch(), message_id=NULL WHERE message_id=NEW.id;
          INSERT OR IGNORE INTO storage_documents (` +
          indexColumns +
          `)
          ` +
          messageFiles('(SELECT * FROM chat_messages WHERE id=NEW.id)') +
          `
          ON CONFLICT(filename) DO UPDATE SET message_id=NEW.id, chat_id=NEW.chat_id, user_id=NEW.user_id,
            upload_id=NULL, pending_until=NULL;
        END;`,
      );
    }
    if (migrate)
      db.exec('INSERT OR IGNORE INTO storage_documents (' + indexColumns + ') ' + messageFiles('chat_messages'));
  })();
}

export function storageConfig(): typeof defaults {
  const value = db.prepare("SELECT value_json FROM system_settings WHERE key='chat_storage'").pluck().get();
  return value ? { ...defaults, ...JSON.parse(String(value)) } : defaults;
}

export function saveStorageSettings(body: any) {
  const { config, userId, overrideMiB } = body || {};
  if (config) {
    const next = { ...defaults };
    for (const k of Object.keys(defaults)) {
      if (!Number.isSafeInteger(config[k]) || config[k] < (k === 'reserveMiB' ? 0 : 1) || config[k] > maximums[k])
        return false;
      next[k] = config[k];
    }
    db.prepare(
      `INSERT INTO system_settings(key,value_json,updated_at) VALUES('chat_storage',?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`,
    ).run(JSON.stringify(next), Date.now());
  } else {
    if (!Number.isSafeInteger(userId) || !db.prepare('SELECT 1 FROM users WHERE id=?').get(userId)) return false;
    if (overrideMiB === null) db.prepare('DELETE FROM storage_overrides WHERE user_id=?').run(userId);
    else if (Number.isSafeInteger(overrideMiB) && overrideMiB >= 0 && overrideMiB <= 1048576) {
      db.prepare('INSERT OR REPLACE INTO storage_overrides(user_id,mib) VALUES(?,?)').run(userId, overrideMiB);
    } else return false;
  }
  return true;
}

const usage = `SELECT user_id,size_bytes FROM storage_documents WHERE pending_until IS NULL OR pending_until>unixepoch()
  UNION ALL SELECT user_id,size_bytes FROM media_assets WHERE kind='user_photo'`;

function diskSpace() {
  const dir = getUploadsDir();
  const disk = fs.statfsSync(dir);
  return { totalBytes: disk.blocks * disk.bsize, availableBytes: disk.bavail * disk.bsize };
}

export function adminStorage() {
  const plans = loadPlanLimitsFromDb();
  const users = (
    db
      .prepare(
        `SELECT u.id,u.name,u.plan,o.mib overrideMiB,COALESCE(f.bytes,0) usedBytes
    FROM users u LEFT JOIN storage_overrides o ON o.user_id=u.id
    LEFT JOIN (SELECT user_id,sum(size_bytes) bytes FROM (` +
          usage +
          `) GROUP BY user_id) f ON u.id=f.user_id
    ORDER BY usedBytes DESC`,
      )
      .all() as any[]
  ).map((u) => ({ ...u, limitMiB: u.overrideMiB ?? (plans[u.plan] ?? plans.free).storage_mib }));
  const dbBytes = [db.name, db.name + '-wal', db.name + '-shm'].reduce(
    (sum, file) => sum + (fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0),
    0,
  );
  return {
    config: storageConfig(),
    users,
    disk: { ...diskSpace(), dbBytes },
    usedBytes: db
      .prepare('SELECT COALESCE(sum(size_bytes),0) FROM (' + usage + ')')
      .pluck()
      .get(),
  };
}

export function userStorage(userId: number) {
  const row = db
    .prepare(
      `SELECT plan, mib FROM users LEFT JOIN storage_overrides ON users.id=storage_overrides.user_id WHERE id=?`,
    )
    .get(userId) as { plan: string; mib: number | null } | undefined;
  if (!row) throw Error('user_not_found');
  const usedBytes = db
    .prepare('SELECT COALESCE(sum(size_bytes),0) FROM (' + usage + ') WHERE user_id=?')
    .pluck()
    .get(userId) as number;
  return { usedBytes, limitMiB: row.mib ?? getPlanLimits(row.plan).storage_mib };
}

// The backend serves HTTP and WS on the same event loop. Reserve synchronously before any await.
const pending = new Map<number, number>();
export function reserveStorage(userId: number, bytes: number, batch = false) {
  const config = storageConfig();
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || (!batch && bytes > config.fileMiB * MiB))
    throw Error('file_too_large');
  const { usedBytes, limitMiB } = userStorage(userId);
  const own = pending.get(userId) ?? 0;
  if (limitMiB && usedBytes + own + bytes > limitMiB * MiB) throw Error('user_storage_full');
  const allocated = db
    .prepare('SELECT COALESCE(sum(size_bytes),0) FROM (' + usage + ')')
    .pluck()
    .get() as number;
  const incoming = Array.from(pending.values()).reduce((a, b) => a + b, bytes);
  if (
    allocated + incoming > config.poolMiB * MiB ||
    diskSpace().availableBytes < incoming + config.reserveMiB * MiB
  )
    throw Error('server_storage_full');
  pending.set(userId, own + bytes);
  return () => {
    const left = pending.get(userId)! - bytes;
    if (left) pending.set(userId, left);
    else pending.delete(userId);
  };
}
