import { db } from '../db.js';
import { wsClients, type WsClient } from '../ws-clients.js';

type Field = { scope: 'room' | 'member' | 'private' | 'event'; persist: boolean; write: 'admin' | 'member'; rate: number };
type Data = Record<string, unknown>;
type Participant = { userId: number; state: Data };
type Session = {
  chatId: number; name: string; schema: Map<string, Field>; peers: Set<Peer>;
  state: Data; members: Map<number, Participant>; personal: Map<number, Data>;
};
type Peer = { client: WsClient; id: string; session: Session };
const byClient = new WeakMap<WsClient, Map<string, Peer>>();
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
    if (typeof persist !== 'boolean' || (scope === 'event' && persist) || !['admin','member'].includes(write)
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

function join(client: WsClient, id: string, msg: Data) {
  const userId = client.accountId, chatId = msg.chatId as number, name = msg.name as string;
  if (!Number.isSafeInteger(chatId) || !validName(name)) throw Error('session_schema');
  const role = memberRole.get(chatId, userId);
  if (!role) throw Error('session_access');
  const schema = parseSchema(msg.schema);
  const contract = JSON.stringify([...schema]);
  const key = chatId + '/' + name;
  let session = sessions.get(key);
  if (!session) {
    const stored = db.prepare('SELECT schema_json FROM room_sessions WHERE chat_id = ? AND name = ?').pluck().get(chatId, name);
    if (!stored) {
      if (role !== 'admin' || msg.create === false) throw Error('session_missing');
      if (Number(db.prepare('SELECT count(*) FROM room_sessions WHERE chat_id = ?').pluck().get(chatId)) >= 16)
        throw Error('session_limit');
      db.prepare('INSERT INTO room_sessions VALUES (?, ?, ?)').run(chatId, name, contract);
    } else if (stored !== contract) throw Error('session_incompatible');
    session = { chatId, name, schema, peers: new Set(), state: {}, members: new Map(), personal: new Map() };
    restore(session, 0);
    sessions.set(key, session);
  } else if (contract !== JSON.stringify([...session.schema])) throw Error('session_incompatible');
  if (!session.members.has(userId)) {
    if (session.members.size >= 32) throw Error('session_full');
    const member = { userId, state: {} };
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
  emit(client, id, { action: 'snapshot', userId, state: session.state,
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
  if (field.write === 'admin' && role !== 'admin') throw Error('session_forbidden');
  if (!permit(client, session.chatId + '/' + session.name + '/' + key, field.rate)) throw Error('session_rate');
  const json = JSON.stringify(msg.value);
  if (Buffer.byteLength(json) > 8192) throw Error('session_size');
  if (field.persist) {
    db.prepare(`INSERT INTO room_session_values VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(chat_id,name,member_id,field) DO UPDATE SET value_json = excluded.value_json`)
      .run(session.chatId, session.name, field.scope === 'room' ? 0 : userId, key, json);
  }
  if (field.scope !== 'event') target(session, userId, field)[key] = msg.value;
  broadcast(session, { action: 'update', scope: field.scope, userId, key, value: msg.value },
    field.scope === 'private' ? userId : undefined);
}

export function handleRoomSession(client: WsClient, msg: Data) {
  const id = msg.id as string;
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || wsClients.get(client.accountId) !== client) return;
  try {
    const subscriptions = byClient.get(client);
    const peer = subscriptions?.get(id);
    if (peer) {
      if (msg.action === 'leave') return detach(peer);
      if (msg.action === 'send' && permit(client, '*', 80, 16)) return write(peer, msg);
      throw Error('session_rate');
    }
    if (msg.action !== 'join') return;
    if ((subscriptions?.size ?? 0) >= 8 || !permit(client, '+', 6, 8)) throw Error('session_limit');
    join(client, id, msg);
  } catch (error) {
    const code = error instanceof Error && /^session_[a-z]+$/.test(error.message) ? error.message : 'session_failed';
    emit(client, id, { action: msg.action === 'join' ? 'closed' : 'error', error: code });
  }
}
