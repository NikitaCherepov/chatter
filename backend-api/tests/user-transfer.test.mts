import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { unzipSync, zipSync } from 'fflate';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-transfer-'));
process.env.API_DB_PATH = path.join(dir, 'test.sqlite');
process.env.UPLOADS_DIR = path.join(dir, 'uploads');
const { db } = await import('../src/db.js');
const { registerTransferRoutes } = await import('../src/services/user-transfer.js');
(await import('../src/services/storage-quota.js')).initStorage();
const app = express();
app.use(express.json());
registerTransferRoutes(app, (req) => Number(req.headers['x-test-user']));
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port + '/api/v1/data/chatter/';
const request = (user: number, route: string, body?: Uint8Array | string) =>
  fetch(base + route, {
    method: body ? 'POST' : 'GET',
    body,
    headers: {
      'x-test-user': String(user),
      'Content-Type': typeof body === 'string' ? 'application/json' : 'application/zip',
    },
  });
const archive = async (user: number) => new Uint8Array(await (await request(user, 'export')).arrayBuffer());
const preview = async (user: number, bytes: Uint8Array) => {
  const response = await request(user, 'preview', bytes);
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  return JSON.stringify({ importId: data.importId });
};
const add = db.prepare("INSERT INTO chat_messages(user_id,chat_id,role,content) VALUES(?,?,'user',?)");
try {
  db.exec(`INSERT INTO users(id,name,language,status) VALUES(91,'A','ru','approved'),(92,'B','ru','approved');
    INSERT INTO user_chats(id,user_id,title) VALUES(10,91,'Common'),(20,92,'Private');`);
  add.run(91, 10, 'first');
  const bytes = await archive(91);
  assert.equal(bytes[0], 80, Buffer.from(bytes.slice(0, 120)).toString());
  const files = unzipSync(bytes);
  const { parseManifest } = await import('../src/services/transfer-schema.js');
  const manifest = JSON.parse(Buffer.from(files['chatter.json']).toString());
  for (const patch of [{ chat_id: 999 }, { role: 'unknown' }, { content: null }]) {
    const invalid = { ...manifest, messages: [{ ...manifest.messages[0], ...patch }] };
    assert.throws(() => parseManifest(Buffer.from(JSON.stringify(invalid))), /transfer_invalid/);
  }
  files['chatter.json'][0] ^= 1;
  assert.equal((await request(92, 'preview', zipSync(files))).status, 400);
  const pending = await preview(92, bytes);
  assert.equal((await request(91, 'import', pending)).status, 400);
  db.exec("CREATE TRIGGER reject_message BEFORE INSERT ON chat_messages BEGIN SELECT RAISE(ABORT,'test'); END");
  assert.equal((await request(92, 'import', pending)).status, 400);
  db.exec('DROP TRIGGER reject_message');
  assert.equal(db.prepare('SELECT title FROM user_chats WHERE user_id=92').pluck().all().join(), 'Private');
  async function copy(user: number, zip: Uint8Array) {
    const response = await request(user, 'import', await preview(user, zip));
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data.messages;
  }
  assert.equal(await copy(92, bytes), 1);
  assert.equal(await copy(92, bytes), 0);
  const local = db.prepare("SELECT id FROM user_chats WHERE user_id=92 AND title='Common'").pluck().get();
  add.run(92, local, 'PC');
  add.run(91, 10, 'server');
  assert.equal(await copy(91, await archive(92)), 1);
  assert.equal(await copy(92, await archive(91)), 1);
  for (const id of [10, local]) {
    const rows = db.prepare('SELECT content,timeline_index FROM chat_messages WHERE chat_id=?').all(id);
    assert.deepEqual(rows.map((row) => row.content).sort(), ['PC', 'first', 'server']);
    assert.equal(new Set(rows.map((row) => row.timeline_index)).size, 3);
  }

  // Manual restore must rebind the archive token even on the originating account.
  const { deleteUserChat, removeUser } = await import('../src/services/chats.js');
  const { mergeAccounts } = await import('../src/services/accounts.js');
  db.prepare("DELETE FROM chat_messages WHERE user_id=91 AND content='first'").run();
  assert.equal(await copy(91, bytes), 1);
  assert.equal(deleteUserChat(91, 10), true);
  const restored = await request(91, 'preview', bytes).then((response) => response.json());
  assert.equal(restored.chats, 1);
  assert.equal(restored.messages, 1);
  assert.equal(await copy(91, bytes), 1);
  assert.equal(await copy(91, bytes), 0);

  // The target has a stale copy of the same identity. The surviving chat wins.
  assert.equal(deleteUserChat(92, local), true);
  assert.equal(mergeAccounts(91, 92, 'telegram_link'), 92);
  assert.equal(await copy(92, bytes), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM user_chats WHERE user_id=92 AND title='Common'").pluck().get(), 1);
  assert.equal(db.prepare('SELECT 1 FROM account_transfer_ids WHERE user_id=91').get(), undefined);
  removeUser(92);
  assert.equal(db.prepare('SELECT 1 FROM account_transfer_ids WHERE user_id=92').get(), undefined);
} finally {
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
