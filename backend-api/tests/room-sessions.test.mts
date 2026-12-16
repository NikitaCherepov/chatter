import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-room-'));
process.env.API_DB_PATH = path.join(dir, 'test.sqlite');
const { db } = await import('../src/db.js');
const { runMigrations } = await import('../src/services/migrations.js');
const { wsClients } = await import('../src/ws-clients.js');
const { handleRoomSession, disconnectRoomSessions, pruneRoomSessions } = await import('../src/services/room-sessions.js');
const { createChatRoomInvite, joinChatRoomByInvite, removeChatRoomMember } = await import('../src/services/chat-rooms.js');
runMigrations();
try {
  db.exec("INSERT INTO users (id,name) VALUES (10,'Owner'),(20,'Guest'),(30,'Other')");
  const chatId = Number(db.prepare("INSERT INTO user_chats (user_id,title,room_enabled) VALUES (10,'Room',1)").run().lastInsertRowid);
  db.prepare("INSERT INTO chat_members(chat_id,user_id,role) VALUES (?,10,'admin')").run(chatId);
  joinChatRoomByInvite(20, createChatRoomInvite(10, chatId).token);
  const schema = {
    table: { scope: 'room', write: 'admin' }, character: { scope: 'member' }, hand: { scope: 'private' },
    position: { scope: 'member', persist: false }, wave: { scope: 'event' },
  };
  function connect(accountId: number) {
    const received: any[] = [];
    const client = { accountId, ws: { readyState: 1, send: (text: string) => received.push(JSON.parse(text)) } } as any;
    wsClients.set(accountId, client);
    const send = (msg: object) => handleRoomSession(client, { id: 'test', ...msg });
    return { received, send, last: () => received.at(-1), close: () => disconnectRoomSessions(client),
      join: (contract: unknown = schema) => send({ action: 'join', name: 'bar', chatId, schema: contract }),
      set: (key: string, value: unknown) => send({ action: 'send', key, value, userId: 10 }) };
  }
  const owner = connect(10), guest = connect(20), outsider = connect(30);
  owner.send({ action: 'join', name: 'bar', chatId, schema, create: false });
  assert.equal(owner.last().error, 'session_missing');
  outsider.join();
  assert.equal(outsider.last().error, 'session_access');
  guest.join();
  assert.equal(guest.last().error, 'session_missing');
  owner.join();
  assert.equal(owner.last().action, 'snapshot');
  owner.set('table', 'oak');
  owner.set('hand', 'secret');
  guest.join({ ...schema, hand: { scope: 'room' } });
  assert.equal(guest.last().error, 'session_incompatible');
  guest.join();
  assert.equal(guest.last().state.table, 'oak');
  assert.equal(owner.last().action, 'joined');
  const notices = owner.received.length;
  guest.send({ action: 'join', name: 'bar', chatId, schema, id: 'another-view' });
  assert.equal(guest.last().members.length, 2);
  guest.send({ action: 'leave', id: 'another-view' });
  assert.equal(owner.received.length, notices);
  guest.set('position', 'я'.repeat(4096));
  assert.equal(guest.last().error, 'session_size');
  guest.set('table', 'glass');
  assert.equal(guest.last().error, 'session_forbidden');
  guest.set('position', [1, 2]);
  assert.equal(owner.last().userId, 20);
  guest.set('character', { name: 'Guest' });
  assert.equal(owner.last().value.name, 'Guest');
  owner.set('hand', 'secret-2');
  assert.ok(!JSON.stringify(guest.received).includes('secret'));
  guest.set('wave', true);
  assert.equal(owner.last().scope, 'event');
  owner.close();
  assert.equal(guest.last().action, 'left');
  guest.close();
  const back = connect(20);
  back.join();
  assert.deepEqual(back.last().members, [{ userId: 20, state: { character: { name: 'Guest' } } }]);
  assert.equal(back.last().state.table, 'oak');
  assert.deepEqual(back.last().private, {});
  const host = connect(10);
  host.join();
  assert.equal(host.last().private.hand, 'secret-2');
  removeChatRoomMember(10, chatId, 20);
  pruneRoomSessions(chatId);
  assert.equal(back.last().error, 'session_access');
  assert.equal(host.last().action, 'left');
  assert.equal(db.prepare('SELECT count(*) FROM room_session_values WHERE member_id=20').pluck().get(), 0);
  host.set('table', 'private table');
  assert.equal(back.last().action, 'closed');
  db.prepare('DELETE FROM chat_members WHERE chat_id=?').run(chatId);
  pruneRoomSessions();
  assert.equal(host.last().error, 'session_access');
  assert.equal(db.prepare('SELECT count(*) FROM room_session_values').pluck().get(), 0);
  console.log('PASS room session membership, schema, privacy, reconnect, admin rights, transient updates and cleanup');
} finally {
  wsClients.clear();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
