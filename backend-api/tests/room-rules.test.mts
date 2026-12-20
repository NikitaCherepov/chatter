import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-room-rules-'));
process.env.API_DB_PATH = path.join(dir, 'test.sqlite');
const { db } = await import('../src/db.js');
const { runMigrations } = await import('../src/services/migrations.js');
const { wsClients } = await import('../src/ws-clients.js');
const { handleRoomSession, disconnectRoomSessions, listRoomSessions, deleteRoomSession } = await import('../src/services/room-sessions.js');
const { runRoomRule, getThemeSettings, setThemeServerLogic } = await import('../src/services/room-rules.js');
runMigrations({ stopAfter: '0014_room_sessions' });
try {
  db.exec(`INSERT INTO users (id,name) VALUES (10,'Owner'),(20,'Guest');
    INSERT INTO user_chats(id,user_id,title,room_enabled) VALUES (1,10,'Table',1);
    INSERT INTO chat_members(chat_id,user_id,role) VALUES (1,10,'admin'),(1,20,'member');`);
  // A pre-upgrade room must still be readable after adding server rules.
  const previous = [['music', { scope: 'room', persist: true, write: 'admin', rate: 4 }]];
  db.prepare("INSERT INTO room_sessions VALUES (1,'lantern.v1',?)").run(JSON.stringify(previous));
  db.prepare("INSERT INTO room_session_values VALUES (1,'lantern.v1',0,'music',?)").run(JSON.stringify('jazz'));
  runMigrations();
  const schema = {
    table: { scope: 'room', write: 'server' }, card: { scope: 'private', write: 'server' },
    name: { scope: 'member' }, bell: { scope: 'event', write: 'server' },
  };
  const source = `exports.default = ({isAdmin,userId,action,secret,randomInt}) => {
    if (action === 'bad') return {state:{table:'bad'}, private:{30:{card:'oops'}}};
    if (action === 'show') return {state:{table:secret.deck},events:{bell:userId}};
    if (!isAdmin) return {reject:'owner_only'};
    return {state:{table:randomInt(52)}, secret:{deck:'hidden-deck'}, private:{10:{card:'top-secret'},20:{card:'other-card'}}};
  }`;
  const rules = source.padEnd(144 * 1024);
  const ruleHash = createHash('sha256').update(rules).digest('hex');
  function connect(accountId: number) {
    const received: any[] = [];
    const client = { accountId, ws: { readyState: 1, send: (text: string) => received.push(JSON.parse(text)) } } as any;
    wsClients.set(accountId, client);
    const send = (msg: object) => handleRoomSession(client, { id:'view', ...msg });
    const join = (opts = {}) => send({ action:'join', chatId:1, name:'cards', schema, ruleHash, ...(accountId===10 ? { rules } : {}), ...opts });
    const turn = (key: string, revision = 0) => send({action:'dispatch', userId:10, key, revision, value:null});
    return {received, join, send, turn, last:()=>received.at(-1), close:()=>disconnectRoomSessions(client)};
  }
  const owner = connect(10), guest = connect(20);
  const [legacy] = listRoomSessions(10,1);
  assert.match(legacy.id,/^[a-f0-9]{32}$/);
  assert.equal(legacy.governed,false);
  assert.equal(getThemeSettings().serverLogicEnabled,true);
  setThemeServerLogic(false);
  await owner.join();
  assert.equal(owner.last().error,'session_rules_disabled');
  assert.equal(listRoomSessions(10,1).length,1);
  await owner.send({action:'join',name:'lantern.v1',chatId:1,schema:{music:{scope:'room',write:'admin'}}});
  assert.equal(owner.last().state.music,'jazz');
  await owner.send({action:'send',key:'music',value:'blues'});
  assert.equal(owner.last().value,'blues');
  await owner.send({action:'leave'});
  setThemeServerLogic(true);
  deleteRoomSession(10,1,legacy.id);
  await guest.join({rules});
  assert.equal(guest.last().error,'session_missing');
  const oversized = rules + 'x';
  await owner.join({rules:oversized, ruleHash:createHash('sha256').update(oversized).digest('hex')});
  assert.equal(owner.last().error,'session_rules_missing');
  await owner.join({rules:source});
  assert.equal(owner.last().error,'session_rules_missing');
  await owner.join();
  await guest.join({ruleHash:'0'.repeat(64)});
  assert.equal(guest.last().error,'session_incompatible');
  await guest.join();
  await guest.send({action:'send',key:'card',value:'ace'});
  assert.equal(guest.last().error,'session_forbidden');
  await guest.turn('deal');
  assert.equal(guest.last().error,'rule_owner_only');
  await owner.turn('bad');
  assert.equal(owner.last().error,'session_rule_target');
  assert.equal(listRoomSessions(10,1)[0].revision,0);
  const a = owner.turn('deal'), b = guest.turn('deal');
  await Promise.all([a,b]);
  assert.ok(guest.received.some(r=>r.error==='session_busy'));
  assert.equal(guest.last().revision,1);
  assert.ok(!JSON.stringify(guest.received).includes('top-secret'));
  assert.ok(!JSON.stringify(owner.received).includes('other-card'));
  assert.ok(!JSON.stringify(owner.received).includes('hidden-deck'));
  await guest.turn('show',0);
  assert.equal(guest.last().error,'session_stale');
  setThemeServerLogic(false);
  await guest.turn('show',1);
  assert.equal(guest.last().error,'session_rules_disabled');
  assert.equal(listRoomSessions(10,1)[0].revision,1);
  setThemeServerLogic(true);
  guest.close(); owner.close();
  const back = connect(20);
  await back.join();
  assert.equal(back.last().private.card,'other-card');
  assert.equal(back.last().revision,1);
  await back.turn('show',1);
  assert.equal(back.received.at(-2).changes[0].value,'hidden-deck');
  assert.equal(back.received.at(-2).changes[1].value,20);
  const record = listRoomSessions(10,1)[0];
  assert.equal(record.online,1);
  assert.throws(()=>listRoomSessions(20,1),/forbidden/);
  assert.throws(()=>deleteRoomSession(20,1,record.id),/forbidden/);
  const pending = back.turn('show',2);
  deleteRoomSession(10,1,record.id);
  await pending;
  assert.equal(back.last().error,'session_deleted');
  assert.equal(db.prepare('SELECT count(*) FROM room_session_values').pluck().get(),0);
  assert.equal(db.prepare('SELECT count(*) FROM chat_members').pluck().get(),2);
  const host = connect(10);
  await host.join();
  assert.throws(()=>deleteRoomSession(10,1,record.id),/session_not_found/);
  assert.equal(listRoomSessions(10,1).length,1);
  const interrupted = runRoomRule('exports.default=()=>({ok:true})',{});
  await Promise.resolve();
  const queued = runRoomRule('exports.default=()=>({ok:true})',{});
  setThemeServerLogic(false);
  setThemeServerLogic(true);
  await Promise.all([interrupted, queued].map(turn => assert.rejects(turn,/session_rules_disabled/)));
  assert.deepEqual(await runRoomRule('exports.default=()=>({env:typeof process,fs:typeof require,net:typeof fetch})',{}),
    {env:'undefined',fs:'undefined',net:'undefined'});
  for (const code of ['while(true){}','exports.default=()=>new ArrayBuffer(16*1024*1024)','exports.default=async()=>({})'])
    await assert.rejects(runRoomRule(code,{}),/session_rule_failed/);
  assert.deepEqual(await runRoomRule('exports.default=()=>({ok:true})',{}),{ok:true});
  console.log('PASS isolated rules, identity, atomic private deal, stale/busy, restart, exact session deletion and limits');
} finally {
  wsClients.clear();
  db.close();
  fs.rmSync(dir,{recursive:true,force:true});
}
