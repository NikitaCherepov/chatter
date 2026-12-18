import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-stream-recovery-'));
process.env.API_DB_PATH = path.join(dir, 'test.sqlite');
process.env.ENCRYPTION_KEY = 'stream-recovery-test';
const { db } = await import('../src/db.js');
const { encryptSecret, runEmailCheck } = await import('../src/services/mail.js');
const { appendChatMessage, getChatMessages, getChatMessageVariants } = await import('../src/services/chats.js');
const { ChatStreamBuffer } = await import('../src/services/chat-stream-buffer.js');
const { ChatStreamCheckpoint, recoverInterruptedChatStreams } = await import('../src/services/chat-stream-recovery.js');

// Disconnect during login. ImapFlow emits a late error after its connect promise rejects.
const imap = net.createServer(socket => {
  socket.write('* OK Local IMAP ready\r\n');
  socket.on('data', data => {
    const [tag, command] = String(data).trim().split(' ');
    if (command === 'CAPABILITY') socket.write('* CAPABILITY IMAP4rev1\r\n' + tag + ' OK capabilities\r\n');
    else socket.end();
  });
});
await new Promise<void>(resolve => imap.listen(0, '127.0.0.1', resolve));
try {
  db.prepare("INSERT INTO users(id,imap_user,imap_pass,imap_host,imap_port,imap_secure) VALUES(81,'test@example.invalid',?,'127.0.0.1',?,0)")
    .run(encryptSecret('test'), (imap.address() as net.AddressInfo).port);
  db.exec("INSERT INTO user_chats(id,user_id,title) VALUES(77,81,'Test')");
  const history = () => getChatMessages(81, 77);
  await appendChatMessage(81, 77, 'user', 'Question');
  const begin = (regenerate_message_id: number | null = null) => {
    const stream = new ChatStreamBuffer({ chat_id: 77, owner_user_id: 81, regenerate_message_id,
      agent_id: null, prompt_id: null, prompt_name: 'Agent' });
    const checkpoint = new ChatStreamCheckpoint(77, stream);
    stream.event({ type: 'chat_agent_token', text: 'Partial' });
    checkpoint.update();
    return { stream, checkpoint };
  };
  const { stream, checkpoint } = begin();
  assert.match(await runEmailCheck(81), /^IMAP error:/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(history().length, 1, 'live checkpoints are private until recovery');
  stream.event({ type: 'chat_agent_token', text: ' reply' });
  checkpoint.update();
  checkpoint.flush();
  await recoverInterruptedChatStreams();
  await recoverInterruptedChatStreams();
  assert.deepEqual(history().map(m => m.content), ['Question', 'Partial reply']);
  const reply = history()[1];
  assert.ok(reply.usage?.generation_interrupted);

  begin(reply.id);
  await recoverInterruptedChatStreams();
  assert.deepEqual(getChatMessageVariants(81, 77, reply.id).map(m => m.content), ['Partial reply', 'Partial']);
  begin(reply.id);
  await appendChatMessage(81, 77, 'assistant', 'Complete', null, null, null, null, null, null, null, { regenerateMessageId: reply.id });
  await recoverInterruptedChatStreams();
  assert.equal(history()[1].content, 'Complete', 'committed variant wins over a stale checkpoint');
  begin();
  await appendChatMessage(81, 77, 'assistant', 'Next');
  await recoverInterruptedChatStreams();
  assert.deepEqual(history().map(m => m.content), ['Question', 'Complete', 'Next']);
  assert.equal(db.prepare('SELECT 1 FROM chat_stream_checkpoints').get(), undefined);
  console.log('PASS: IMAP disconnect, hidden stream, recovery once, variants, completed reply wins');
} finally {
  imap.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
