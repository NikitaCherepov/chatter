import { db } from '../db.js';
import { createHash, randomBytes } from 'node:crypto';
import { requireRoomAdmin } from './chat-rooms.js';
import { getThemeSettings, runRoomRule } from './room-rules.js';
import { wsClients, type WsClient } from '../ws-clients.js';

type Field = { scope: 'room' | 'member' | 'private' | 'event'; persist: boolean; write: 'admin' | 'member' | 'server'; rate: number };
type Data = Record<string, unknown>;
type Participant = { userId: number; state: Data };
type Session = {
  id: string; rules: string | null; revision: number; secret: unknown; running?: boolean; roster: number;
  chatId: number; name: string; schema: Map<string, Field>; peers: Set<Peer>;
  state: Data; members: Map<number, Participant>; personal: Map<number, Data>;
};
type Peer = { client: WsClient; id: string; session: Session };
const byClient = new WeakMap<WsClient, Map<string, Peer>>();
export const ROOM_SESSION_LIMIT = 16;
const ROOM_RULE_MAX_BYTES = 144 * 1024;
const sessions = new Map<string, Session>();
const validName = (key: string) => typeof key === 'string' && /^[a-zA-Z][\w.-]{0,63}$/.test(key)
  && key !== 'constructor' && key !== 'prototype';

// Normalize before comparing. The first admin fixes the contract, including privacy and write access.
function parseSchema(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('session_schema');
  const keys = Object.keys(raw).sort();
  if (!keys.length || keys.length > 32) throw Error('session_schema');
  const fields = new Map<string, Field>();
  for (const key of keys) {
    const field = (raw as Record<string, Field>)[key];
    if (!validName(key) || !field || !['room','member','private','event'].includes(field.scope)) throw Error('session_schema');
    const { scope, persist = scope !== 'event', write = 'member', rate = persist ? 4 : 15 } = field;
    if (typeof persist !== 'boolean' || (scope === 'event' && persist) || !['admin','member','server'].includes(write)
      || !Number.isInteger(rate) || rate < 1 || rate > (persist ? 8 : 30)) throw Error('session_schema');
    fields.set(key, { scope, persist, write, rate });
  }
  return fields;
}

// Movement is frequent. Reuse the statement, but check the current membership on every write.
const memberRole = db.prepare(`SELECT role FROM chat_members JOIN user_chats ON id = chat_id
  WHERE chat_id = ? AND chat_members.user_id = ? AND room_enabled = 1`).pluck();

function emit(client: WsClient, id: string, notice: Data) {
  if (client.ws.readyState === 1 && wsClients.get(client.accountId) === client)
    client.ws.send(JSON.stringify({ type: 'room_session', id, ...notice }));
}
function broadcast(session: Session, notice: Data, only?: number) {
  for (const peer of session.peers) {
    if (only === undefined || peer.client.accountId === only) emit(peer.client, peer.id, notice);
  }
}
function detach(peer: Peer, revoked = false) {
  const { session, client, id } = peer;
  byClient.get(client)?.delete(id);
  session.peers.delete(peer);
  if (revoked) emit(client, id, { action: 'closed', error: 'session_access' });
  if (!session.peers.size) sessions.delete(session.chatId + '/' + session.name);
  else if (![...session.peers].some(other => other.client.accountId === client.accountId)) {
    session.roster++;
    session.members.delete(client.accountId);
    session.personal.delete(client.accountId);
    broadcast(session, { action: 'left', userId: client.accountId });
  }
}
export function disconnectRoomSessions(client: WsClient) {
  byClient.get(client)?.forEach(peer => detach(peer));
}
// Deleting an account can remove both its own rooms and memberships in other rooms.
export function pruneRoomSessions(chatId?: number) {
  for (const session of sessions.values()) {
    if (chatId !== undefined && session.chatId !== chatId) continue;
    for (const peer of session.peers)
      if (!memberRole.get(session.chatId, peer.client.accountId)) detach(peer, true);
  }
}

export function listRoomSessions(userId: number, chatId: number) {
  requireRoomAdmin(userId, chatId);
  const rows = db.prepare(`SELECT session_id AS id, name, revision, rules IS NOT NULL AS governed
    FROM room_sessions WHERE chat_id = ? ORDER BY name COLLATE NOCASE`).all(chatId) as
    { id: string; name: string; revision: number; governed: number }[];
  return rows.map(row => ({ ...row, governed: !!row.governed,
    online: sessions.get(chatId + '/' + row.name)?.members.size ?? 0 }));
}

export function deleteRoomSession(userId: number, chatId: number, id: string) {
  requireRoomAdmin(userId, chatId);
  // Address the exact incarnation. An old dialog cannot delete a replacement with the same name.
  const row = db.prepare('DELETE FROM room_sessions WHERE chat_id = ? AND session_id = ? RETURNING name')
    .get(chatId, id) as { name: string } | undefined;
  if (!row) throw Error('session_not_found');
  const session = sessions.get(chatId + '/' + row.name);
  if (!session) return;
  broadcast(session, { action: 'closed', error: 'session_deleted' });
  for (const peer of session.peers) byClient.get(peer.client)?.delete(peer.id);
  session.peers.clear();
  sessions.delete(chatId + '/' + row.name);
}

function restore(session: Session, memberId: number) {
  const rows = db.prepare(`SELECT field, value_json FROM room_session_values
    WHERE chat_id = ? AND name = ? AND member_id = ?`).all(session.chatId, session.name, memberId) as { field: string; value_json: string }[];
  for (const row of rows) {
    const field = session.schema.get(row.field);
    if (field?.persist) target(session, memberId, field)[row.field] = JSON.parse(row.value_json);
  }
}
function target(session: Session, userId: number, field: Field) {
  if (field.scope === 'room') return session.state;
  if (field.scope === 'private') return session.personal.get(userId)!;
  return session.members.get(userId)!.state;
}

const hashRules = (code: string) => createHash('sha256').update(code).digest('hex');
function join(client: WsClient, id: string, msg: Data) {
  const userId = client.accountId, chatId = msg.chatId as number, name = msg.name as string;
  if (!Number.isSafeInteger(chatId) || !validName(name)) throw Error('session_schema');
  const role = memberRole.get(chatId, userId);
  if (!role) throw Error('session_access');
  const schema = parseSchema(msg.schema);
  const contract = JSON.stringify([...schema]);
  const governed = [...schema.values()].some(field => field.write === 'server');
  if (governed && !getThemeSettings().serverLogicEnabled) throw Error('session_rules_disabled');
  if (governed && (typeof msg.ruleHash !== 'string' || !/^[0-9a-f]{64}$/.test(msg.ruleHash)))
    throw Error('session_rules_missing');
  const key = chatId + '/' + name;
  let session = sessions.get(key);
  if (!session) {
    const stored = db.prepare('SELECT * FROM room_sessions WHERE chat_id = ? AND name = ?').get(chatId, name) as
      { session_id: string; schema_json: string; rules: string | null; secret_json: string | null; revision: number } | undefined;
    const sessionId = stored?.session_id ?? randomBytes(16).toString('hex');
    let rules = stored?.rules ?? null;
    if (!stored) {
      if (role !== 'admin' || msg.create === false) throw Error('session_missing');
      if (Number(db.prepare('SELECT count(*) FROM room_sessions WHERE chat_id = ?').pluck().get(chatId)) >= ROOM_SESSION_LIMIT)
        throw Error('session_limit');
      if (governed) {
        if (typeof msg.rules !== 'string' || !msg.rules || Buffer.byteLength(msg.rules) > ROOM_RULE_MAX_BYTES
          || hashRules(msg.rules) !== msg.ruleHash) throw Error('session_rules_missing');
        rules = msg.rules;
      }
      db.prepare('INSERT INTO room_sessions(chat_id,name,schema_json,session_id,rules) VALUES (?,?,?,?,?)')
        .run(chatId, name, contract, sessionId, rules);
    } else if (stored.schema_json !== contract || (rules && hashRules(rules) !== msg.ruleHash)) throw Error('session_incompatible');
    session = { id: sessionId, rules, revision: stored?.revision ?? 0, secret: JSON.parse(stored?.secret_json ?? 'null'),
      roster: 0, chatId, name, schema, peers: new Set(), state: {}, members: new Map(), personal: new Map() };
    restore(session, 0);
    sessions.set(key, session);
  } else if (contract !== JSON.stringify([...session.schema]) || (session.rules && hashRules(session.rules) !== msg.ruleHash))
    throw Error('session_incompatible');
  if (!session.members.has(userId)) {
    if (session.members.size >= 32) throw Error('session_full');
    const member = { userId, state: {} };
    session.roster++;
    session.members.set(userId, member);
    session.personal.set(userId, {});
    restore(session, userId);
    broadcast(session, { action: 'joined', member });
  }
  const peer = { client, id, session };
  session.peers.add(peer);
  const subscriptions = byClient.get(client) ?? new Map<string, Peer>();
  subscriptions.set(id, peer);
  byClient.set(client, subscriptions);
  emit(client, id, { action: 'snapshot', userId, revision: session.revision, state: session.state,
    members: [...session.members.values()], private: session.personal.get(userId) });
}

// A small burst tolerates frame jitter. Multiple panels share the account budget.
const budgets = new WeakMap<WsClient, Map<string, number>>();
function permit(client: WsClient, key: string, rate: number, burst = 2) {
  const now = Date.now(), budget = budgets.get(client) ?? new Map<string, number>();
  const next = Math.max(now, budget.get(key) ?? 0);
  if (next - now > (burst - 0.5) * 1000 / rate) return false;
  budget.set(key, next + 1000 / rate);
  budgets.set(client, budget);
  return true;
}
function write(peer: Peer, msg: Data) {
  const { session, client } = peer;
  const userId = client.accountId, key = msg.key as string, field = session.schema.get(key);
  if (!field || msg.value === undefined) throw Error('session_field');
  const role = memberRole.get(session.chatId, userId);
  if (!role) return detach(peer, true);
  if (field.write === 'server' || (field.write === 'admin' && role !== 'admin')) throw Error('session_forbidden');
  if (!permit(client, session.chatId + '/' + session.name + '/' + key, field.rate)) throw Error('session_rate');
  const change = { scope: field.scope, userId, key, value: msg.value };
  if (field.persist) persist(session, field, change);
  else checkedJson(msg.value);
  if (field.scope !== 'event') target(session, userId, field)[key] = msg.value;
  broadcast(session, { action: 'update', ...change },
    field.scope === 'private' ? userId : undefined);
}

type Change = { scope: Field['scope']; key: string; userId: number; value: unknown };
function object(value: unknown): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('session_rule_invalid');
  return value as Data;
}
function checkedJson(value: unknown, limit = 8192) {
  const json = JSON.stringify(value);
  if (!json || Buffer.byteLength(json) > limit) throw Error('session_size');
  return json;
}
function persist(session: Session, field: Field, change: Change) {
  db.prepare(`INSERT INTO room_session_values VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(chat_id,name,member_id,field) DO UPDATE SET value_json = excluded.value_json`)
    .run(session.chatId, session.name, field.scope === 'room' ? 0 : change.userId, change.key, checkedJson(change.value));
}

// A turn either commits in full or exposes nothing. Private values never enter a shared packet.
function commit(session: Session, actor: number, result: Data) {
  if (typeof result.reject === 'string' && validName(result.reject)) throw Error('rule_' + result.reject);
  const changes: Change[] = [];
  function add(scope: Field['scope'], userId: number, fields: unknown) {
    for (const [key, value] of Object.entries(object(fields))) {
      const field = session.schema.get(key);
      if (field?.scope !== scope || field.write !== 'server') throw Error('session_rule_invalid');
      checkedJson(value);
      changes.push({ scope, key, userId, value });
    }
  }
  for (const [key, data] of Object.entries(result)) {
    if (key === 'state') add('room', actor, data);
    else if (key === 'events') add('event', actor, data);
    else if (key === 'private' || key === 'members') {
      const entries = Object.entries(object(data));
      if (entries.length > 32) throw Error('session_size');
      for (const [id, fields] of entries) {
        const uid = Number(id);
        if (!Number.isSafeInteger(uid) || !uid || String(uid) !== id || !session.members.has(uid))
          throw Error('session_rule_target');
        add(key === 'private' ? 'private' : 'member', uid, fields);
      }
    } else if (key !== 'secret') throw Error('session_rule_invalid');
  }
  if (!changes.length && !Object.hasOwn(result, 'secret')) throw Error('session_rule_invalid');
  const secret = Object.hasOwn(result, 'secret') ? result.secret : session.secret;
  const secretJson = checkedJson(secret, 32768);
  db.transaction(() => {
    const saved = db.prepare(`UPDATE room_sessions SET revision = revision + 1, secret_json = ?
      WHERE session_id = ? AND revision = ?`).run(secretJson, session.id, session.revision);
    if (!saved.changes) throw Error('session_stale');
    for (const change of changes) {
      const field = session.schema.get(change.key)!;
      if (field.persist) persist(session, field, change);
    }
  })();
  session.revision++;
  session.secret = secret;
  for (const change of changes) {
    if (change.scope !== 'event')
      target(session, change.userId, session.schema.get(change.key)!)[change.key] = change.value;
  }
  for (const peer of session.peers) {
    emit(peer.client, peer.id, { action: 'commit', revision: session.revision,
      changes: changes.filter(c => c.scope !== 'private' || c.userId === peer.client.accountId) });
  }
}

async function dispatch(peer: Peer, msg: Data) {
  const { session, client, id } = peer;
  const userId = client.accountId;
  const role = memberRole.get(session.chatId, userId);
  if (!role) return detach(peer, true);
  if (!session.rules || !validName(msg.key as string)) throw Error('session_action');
  if (session.running) throw Error('session_busy');
  if (msg.revision !== session.revision) throw Error('session_stale');
  if (!permit(client, 'dispatch', 4)) throw Error('session_rate');
  checkedJson(msg.value);
  session.running = true;
  const roster = session.roster;
  try {
    const result = await runRoomRule(session.rules, {
      action: msg.key, payload: msg.value, userId, isAdmin: role === 'admin',
      revision: session.revision, state: session.state, members: [...session.members.values()], secret: session.secret,
    });
    if (byClient.get(client)?.get(id) !== peer || wsClients.get(userId) !== client) return;
    if (roster !== session.roster || role !== memberRole.get(session.chatId, userId)) throw Error('session_stale');
    commit(session, userId, object(result));
  } finally { session.running = false; }
}

export async function handleRoomSession(client: WsClient, msg: Data) {
  const id = msg.id as string;
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || wsClients.get(client.accountId) !== client) return;
  const subscriptions = byClient.get(client);
  const peer = subscriptions?.get(id);
  try {
    if (peer) {
      if (msg.action === 'leave') return detach(peer);
      if (msg.action === 'dispatch' && permit(client, '*', 80, 16)) {
        await dispatch(peer, msg);
        if (subscriptions?.get(id) === peer) emit(client, id, { action: 'result' });
        return;
      }
      if (msg.action === 'send' && permit(client, '*', 80, 16)) return write(peer, msg);
      throw Error('session_rate');
    }
    if (msg.action !== 'join') return;
    if ((subscriptions?.size ?? 0) >= 8 || !permit(client, '+', 6, 8)) throw Error('session_limit');
    join(client, id, msg);
  } catch (error) {
    // A worker can fail after this subscription has been closed or replaced.
    if (peer && subscriptions?.get(id) !== peer) return;
    const code = error instanceof Error && /^(?:session_[a-z_]+|rule_[\w.-]{1,64})$/.test(error.message)
      ? error.message : 'session_failed';
    emit(client, id, { action: msg.action === 'join' ? 'closed' : msg.action === 'dispatch' ? 'result' : 'error', error: code });
  }
}
