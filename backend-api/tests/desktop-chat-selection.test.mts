import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'chatter-desktop-selection-'));process.env.API_DB_PATH=path.join(directory,'test.sqlite');
const {db}=await import('../src/db.js');
const {createUserChat,activateUserChat,forkChat,appendChatMessage,ensureActiveChat}=await import('../src/services/chats.js');
const {createConfiguredChat}=await import('../src/services/chat-creation.js');
try{
 db.prepare("INSERT INTO users(id,name,status) VALUES(401,'Owner','approved')").run();
 const telegram=createUserChat(401,'Telegram');
 db.exec(`CREATE TABLE selection_writes(value INTEGER); CREATE TRIGGER watch_selection AFTER UPDATE OF active_chat_id ON users WHEN NEW.id=401 BEGIN INSERT INTO selection_writes VALUES(NEW.active_chat_id); END;`);
 const desktop=createUserChat(401,'Desktop',false);
 const configured=await createConfiguredChat(401,{title:'Desktop character',activate:false,firstMessage:{content:'Hello'}});
 const anchor=await appendChatMessage(401,desktop,'user','Fork anchor');
 const fork=forkChat(401,desktop,anchor!,'Desktop fork',false);assert(fork);
 assert.equal(db.prepare('SELECT active_chat_id AS id FROM users WHERE id=401').get().id,telegram);
 assert.equal(db.prepare('SELECT COUNT(*) AS count FROM selection_writes').get().count,0,'desktop creation and forking never transiently rewrite Telegram selection');
 assert.equal(ensureActiveChat(401),telegram);
 assert(activateUserChat(401,configured.chatId));assert.equal(ensureActiveChat(401),configured.chatId,'explicit Telegram selection still works');
 assert.notEqual(desktop,telegram);
 console.log('PASS: desktop creation/configured greetings/forks preserve Telegram selection without transient writes; explicit Telegram activation remains supported');
}finally{db.close();fs.rmSync(directory,{recursive:true,force:true});}
