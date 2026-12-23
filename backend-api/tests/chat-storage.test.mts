import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-storage-'));
process.env.API_DB_PATH = path.join(dir, 'test.sqlite');
process.env.UPLOADS_DIR = path.join(dir, 'uploads');
const { db } = await import('../src/db.js');
const { appendChatMessage, createUserChat, deleteMessageAttachment } = await import('../src/services/chats.js');
const { initStorage, storageConfig, userStorage, reserveStorage, saveStorageSettings, MiB } =
  await import('../src/services/storage-quota.js');
const { chatDocuments } = await import('../src/services/storage-uploads.js');
const { saveParsedChatAttachment } = await import('../src/services/chat-attachments.js');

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
  console.log('chat storage: ok');
} finally {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
