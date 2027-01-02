import type { ArchiveData } from './transfer-schema.js';
import { sendToDesktop } from '../ws-clients.js';
import type express from 'express';
import type { AuthedRequest } from '../auth.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { db } from '../db.js';
import { prepareTransferLookup } from './accounts.js';
import { exportChats, importChats } from './transfer-chats.js';
import { exportMemory, importProfiles, planMemory, preflightMemory } from './transfer-memory.js';
import { exportFiles, prepareFiles } from './transfer-files.js';
import { streamArchive, receiveArchive, readArchive, type Sources } from './transfer-archive.js';
import { assertBackupSpace, type ArchiveEntry } from './sillytavern-archive-stream.js';
import { beginVectorMemoryWrite } from './vector-memory-reembedding.js';
import { getMediaAssetByUrl } from './media-assets.js';

const kinds = {
  chat: 'chats',
  folder: 'folders',
  agent: 'agents',
  message: 'messages',
  persona: 'personas',
  prompt: 'prompts',
  memory: 'memories',
  space: 'spaces',
  image: 'files',
} as const;
type Id = string | number;
const key = (kind: string, id: Id) => kind + ':' + id;

// Keep local row IDs out of cross-instance lookups. A returning export carries
// the same opaque IDs, scoped to the signed-in destination account.
function identityMap(user: number, data: ArchiveData, exporting: boolean) {
  const tokens = new Map<string, string>();
  const lookup = db
    .prepare('SELECT token FROM account_transfer_ids WHERE user_id=? AND kind=? AND local_id=? LIMIT 1')
    .pluck();
  const bind = db.prepare(`INSERT INTO account_transfer_ids(user_id,kind,token,local_id) VALUES(?,?,?,?)
    ON CONFLICT(user_id,kind,token) DO UPDATE SET local_id=excluded.local_id`);
  for (const [kind, field] of Object.entries(kinds)) {
    const seen = new Set<string>();
    for (const row of data[field]) {
      const id = 'url' in row ? row.url : row.id;
      if (
        kind === 'image' || kind === 'memory'
          ? typeof id !== 'string' || !id || id.length > 512
          : typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1
      )
        throw Error('transfer_invalid');
      const name = key(kind, id);
      if (tokens.has(name)) throw Error('transfer_invalid');
      if (exporting) {
        const local = kind === 'image' ? (getMediaAssetByUrl(String(id))?.id ?? id) : id;
        let token = lookup.get(user, kind, String(local)) as string;
        if (!token) {
          token = randomUUID();
          bind.run(user, kind, token, String(local));
        }
        data.ids[name] = token;
      }
      const token = data.ids[name];
      if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/.test(token) || seen.has(token))
        throw Error('transfer_invalid');
      tokens.set(name, token);
      seen.add(token);
    }
  }
  const find = prepareTransferLookup();
  const added = new Set<string>();
  const resolve = (kind: string, id: Id) => {
    const token = tokens.get(key(kind, id));
    return token ? (find.get(user, kind, token) as string | undefined) : undefined;
  };
  return {
    id(kind: string, id: Id) {
      const local = Number(resolve(kind, id));
      return Number.isSafeInteger(local) && local > 0 ? local : undefined;
    },
    known: (kind: string, id: Id) => resolve(kind, id) !== undefined,
    created: (kind: string, id: Id) => added.has(key(kind, id)),
    remember(kind: string, id: Id, local: Id) {
      const name = key(kind, id);
      const token = tokens.get(name);
      if (!token) throw Error('transfer_invalid');
      bind.run(user, kind, token, String(local));
      added.add(name);
    },
  };
}
export type TransferContext = ReturnType<typeof identityMap>;

const snapshot = db.transaction((user: number) => {
  const sources: Sources = new Map();
  const chats = exportChats(user);
  const memory = exportMemory(user, new Set(chats.chats.map((c) => c.id)));
  const files = exportFiles(user, chats, (name, source) => sources.set(name, source), [
    ...memory.personas,
    ...memory.prompts,
  ]);
  const data: ArchiveData = { format: 'chatter', version: 1, ids: {}, ...chats, ...memory, files };
  identityMap(user, data, true);
  return { data, sources };
});

async function transfer(user: number, entries: Map<string, ArchiveEntry>, apply: boolean, signal: AbortSignal) {
  const data = readArchive(entries);
  const ctx = identityMap(user, data, false);
  const pending = (kind: 'persona' | 'prompt') => data[kinds[kind]].filter((row) => !ctx.known(kind, row.id));
  const avatars = [...pending('persona'), ...pending('prompt')];
  const files = await prepareFiles(user, data.files, entries, ctx, data, avatars);
  assertBackupSpace(path.dirname(db.name), entries.get('chatter.json')!.size * 4 + files.bytes);
  const stats = () => {
    const count = (kind: Exclude<keyof typeof kinds, 'image'>) =>
      data[kinds[kind]].filter((row) => (apply ? ctx.created(kind, row.id) : !ctx.known(kind, row.id))).length;
    return {
      chats: count('chat'),
      messages: count('message'),
      memories: count('memory'),
      prompts: count('prompt'),
      personas: count('persona'),
      files: files.count,
      bytes: files.bytes,
    };
  };
  await preflightMemory(user, data, ctx);
  if (!apply) return stats();
  const release = beginVectorMemoryWrite();
  try {
    const memory = await planMemory(user, data, ctx, signal);
    let changed: Map<number, number>;
    try {
      await memory.index();
      signal.throwIfAborted();
      changed = db.transaction(() => {
        files.write();
        importProfiles(user, data, ctx);
        const updates = importChats(user, data, ctx);
        memory.commit();
        files.finish();
        return updates;
      })();
    } catch (error) {
      files.rollback();
      await memory.rollback();
      throw error;
    }
    // Only existing conversations can be open. Notify once per chat after commit.
    for (const [chat_id, message_id] of changed) {
      sendToDesktop(user, { type: 'chat_updated', chat_id, message_id, phase: 'user' });
    }
    return stats();
  } finally {
    release();
  }
}

type Session = { id: string; dir: string; entries: Map<string, ArchiveEntry>; timeout: NodeJS.Timeout };
const sessions = new Map<number, Session>();
const busy = new Set<number>();
const root = path.join(path.dirname(db.name), '.chatter-imports');
const lifetime = 30 * 60 * 1000;
function cleanup(dir: string) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    console.warn('[transfer] preview cleanup failed');
  }
}
function discard(user: number) {
  const session = sessions.get(user);
  if (!session) return;
  sessions.delete(user);
  clearTimeout(session.timeout);
  cleanup(session.dir);
}

function fail(res: any, error: any) {
  if (res.headersSent) return res.destroy();
  const message = error instanceof SyntaxError ? 'transfer_invalid' : String(error?.message);
  if (message === 'transfer_token_quota') return res.status(400).json({ error: message });
  const code = /storage_full|insufficient_space|ENOSPC|transfer_quota/.test(message)
    ? 'transfer_quota'
    : /too_large|too_many/.test(message)
      ? 'transfer_too_large'
      : /migration_in_progress|transfer_busy/.test(message)
        ? 'transfer_busy'
        : /transfer_expired/.test(message)
          ? 'transfer_expired'
          : /embedding|qdrant|transfer_memory_unavailable/.test(message)
            ? 'transfer_memory_unavailable'
            : /invalid|sillytavern_backup|image_format|SyntaxError/.test(message)
              ? 'transfer_invalid'
              : 'transfer_failed';
  res.status(code === 'transfer_quota' ? 507 : code === 'transfer_busy' ? 409 : 400).json({ error: code });
}

export function registerTransferRoutes(app: ReturnType<typeof express>, account: (req: AuthedRequest) => number) {
  // Previews only live in memory. Clean up expired uploads left by an interrupted process.
  if (fs.existsSync(root)) {
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue;
        const dir = path.join(root, entry.name);
        if (Date.now() - fs.statSync(dir).mtimeMs > lifetime) cleanup(dir);
      }
    } catch {
      console.warn('[transfer] could not check expired previews');
    }
  }
  const base = '/api/v1/data/chatter';
  app.get(base + '/export', async (req, res) => {
    const user = account(req);
    if (busy.has(user)) return fail(res, Error('transfer_busy'));
    busy.add(user);
    try {
      const { data, sources } = snapshot(user);
      res.set('Cache-Control', 'no-store').attachment('Chatter.zip').type('application/zip');
      await streamArchive(data, sources, res);
    } catch (error) {
      fail(res, error);
    } finally {
      busy.delete(user);
    }
  });
  app.post(base + '/preview', async (req, res) => {
    const user = account(req);
    if (busy.has(user)) return fail(res, Error('transfer_busy'));
    busy.add(user);
    const id = randomUUID();
    const dir = path.join(root, id);
    try {
      discard(user);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      assertBackupSpace(dir, Number(req.headers['content-length']) || 0);
      const entries = await receiveArchive(req, dir);
      const stats = await transfer(user, entries, false, AbortSignal.timeout(60000));
      if (res.destroyed) return;
      const timeout = setTimeout(() => discard(user), lifetime).unref();
      sessions.set(user, { id, dir, entries, timeout });
      res.json({ importId: id, ...stats });
    } catch (error) {
      fail(res, error);
    } finally {
      busy.delete(user);
      if (!sessions.has(user)) cleanup(dir);
    }
  });
  app.delete(base + '/preview/:id', (req, res) => {
    const user = account(req);
    if (sessions.get(user)?.id === req.params.id && !busy.has(user)) discard(user);
    res.json({ ok: true });
  });
  app.post(base + '/import', async (req, res) => {
    const user = account(req);
    const session = sessions.get(user);
    if (!session || session.id !== req.body?.importId) return fail(res, Error('transfer_expired'));
    if (busy.has(user)) return fail(res, Error('transfer_busy'));
    busy.add(user);
    clearTimeout(session.timeout);
    const stop = new AbortController();
    res.once('close', () => stop.abort());
    try {
      res.json(await transfer(user, session.entries, true, stop.signal));
    } catch (error) {
      fail(res, error);
    } finally {
      busy.delete(user);
      discard(user);
    }
  });
}
