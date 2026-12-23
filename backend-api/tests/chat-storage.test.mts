import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-storage-'));
process.env.API_DB_PATH = path.join(dir, 'test.sqlite');
process.env.UPLOADS_DIR = path.join(dir, 'uploads');
const { db } = await import('../src/db.js');
const { appendChatMessage, createUserChat, deleteMessageAttachment } =
  await import('../src/services/chats.js');
const { initStorage, storageConfig, userStorage, reserveStorage, saveStorageSettings, MiB } =
  await import('../src/services/storage-quota.js');
const { chatDocuments } = await import('../src/services/storage-uploads.js');
const { readChatAttachment, searchChatAttachment, saveParsedChatAttachment } =
  await import('../src/services/chat-attachments.js');

try {
  for (const id of [11, 12]) db.prepare('INSERT INTO users (id,name) VALUES (?,?)').run(id, 'test');
  const chat = createUserChat(11, 'test');
  const file = await saveParsedChatAttachment(Buffer.from('test'), 'test.txt', 'test');
  const message = await appendChatMessage(11, chat, 'user', 'keep', null, null, null, null, null, [file]);
  initStorage();
  initStorage();
  assert.deepEqual(userStorage(11), { usedBytes: 4, limitMiB: 500 });
  assert.equal(userStorage(12).usedBytes, 0);
  assert.ok(deleteMessageAttachment(11, chat, message, file.filename).ok);
  assert.equal(userStorage(11).usedBytes, 0);
  assert.equal(db.prepare('SELECT content FROM chat_messages WHERE id=?').pluck().get(message), 'keep');

  saveStorageSettings({ config: { ...storageConfig(), reserveMiB: 0, poolMiB: 2 } });
  saveStorageSettings({ userId: 11, overrideMiB: 1 });
  const release = reserveStorage(11, MiB);
  assert.throws(() => reserveStorage(11, 1), /user_storage_full/);
  saveStorageSettings({ userId: 11, overrideMiB: 0 });
  assert.throws(() => reserveStorage(11, MiB + 1), /server_storage_full/);
  release();
  saveStorageSettings({ userId: 11, overrideMiB: null });
  assert.equal(userStorage(11).limitMiB, 500);
  const docs = await chatDocuments(
    11,
    [{ filename: 'data.zip', base64: Buffer.from('abc').toString('base64') }],
    chat,
  );
  assert.equal(docs[0].extracted_text, '');
  assert.equal(userStorage(11).usedBytes, 3);
  await appendChatMessage(11, chat, 'user', 'zip', null, null, null, null, null, docs);
  assert.equal(userStorage(11).usedBytes, 3);
  await assert.rejects(chatDocuments(12, [{ uploadId: 'missing' }], chat), /upload_expired/);
  // Text beyond the automatic preview must still be searchable, including across UTF-8 boundaries.
  const source = 'a'.repeat(479999) + 'ЖmiddleMarker' + 'b'.repeat(160000);
  const [book] = await chatDocuments(
    11,
    [{ filename: 'book.txt', base64: Buffer.from(source).toString('base64') }],
    chat,
  );
  assert.equal(book.on_demand, true);
  assert.equal(book.extracted_text, '');
  await appendChatMessage(11, chat, 'user', 'book', null, null, null, null, null, [book]);
  const { once } = await import('node:events');
  const { storageRouter } = await import('../src/services/storage-routes.js');
  const app = (await import('express')).default();
  app.use(storageRouter(req => Number(req.headers.account), () => {}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const get = (query: string, account = '11') =>
      fetch('http://127.0.0.1:' + (server.address() as any).port + '/?' + query, { headers: { account } });
    const first = await (await get('limit=1')).json();
    assert.equal(first.total, 2);
    assert.equal(first.totals.other, 3);
    assert.ok(first.more && first.files.length === 1);
    const last = await (await get('offset=1&limit=1')).json();
    assert.equal(last.files[0].name, 'data.zip');
    assert.equal(last.more, false);
    assert.equal((await (await get('kind=other&query=ZIP')).json()).total, 1);
    assert.equal((await (await get('limit=1', '12')).json()).total, 0);
    assert.equal((await get('offset=-1')).status, 400);
  } finally {
    server.close();
  }
  const context = {
    chatId: chat,
    maxContextTokens: 100000,
    readBudget: { remaining: 50000 },
    getLatestPromptTokens: () => 10,
    getFallbackContextTokens: () => 10,
    capacityState: { unreflectedTokens: 0 },
  };
  const search = await searchChatAttachment(11, book.url, 'middleMarker', 1, context);
  assert.match(search, /"page": 41/);
  const read = () => readChatAttachment(11, book.url, 'chunk', 1, 0, context, 41);
  assert.match(await read(), /middleMarker/);
  assert.match(await readChatAttachment(12, book.url, 'chunk', 1, 0, context, 41), /forbidden/);
  db.prepare('UPDATE storage_documents SET expires_at=1 WHERE filename=?').run(book.filename);
  assert.match(await read(), /forbidden/);
  console.log('chat storage: ok');
} finally {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
