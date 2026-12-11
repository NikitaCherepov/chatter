import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const { wsClients, registerWsClient, unregisterWsClient, sendIpcToDesktop, waitForDesktop, withDesktopConnectionContext, DESKTOP_RECONNECT_INTERVAL_MS, DESKTOP_RECONNECT_ATTEMPTS } = require('../src/ws-clients.ts');
const original = { setTimeout, clearTimeout, now: Date.now, log: console.log, warn: console.warn };
let now = 1000000, next = 0;
const timers = new Map<number, { at: number; fn: () => void }>();
globalThis.setTimeout = ((fn: () => void, delay = 0) => { const id = ++next; timers.set(id, { at: now + delay, fn }); return id; }) as any;
globalThis.clearTimeout = ((id: number) => timers.delete(id)) as any;
Date.now = () => now;
console.log = () => {}; console.warn = () => {};
const tick = async () => { for (let i=0;i<20;i++) await Promise.resolve(); };
async function advance(ms: number) { const end=now+ms; while(true) { const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0]; if(!due)break; now=due[1].at; timers.delete(due[0]); due[1].fn(); await tick(); } now=end; await tick(); }
const client = (id: number) => ({ accountId:id,ws:{readyState:WebSocket.OPEN,send:(text:string,cb?:Function)=>{sent.push(JSON.parse(text));cb?.();}},pendingIpc:new Map(),lastPongAt:now,lastMessageAt:now,connectionId:'test-'+id });
let sent: any[] = [];
try {
  const progress: any[] = [];
  await assert.rejects(sendIpcToDesktop(1,'read_file',{}), /desktop_not_connected/);
  assert.equal(timers.size,0,'an initially offline PC does not start reconnect timers');
  const first = withDesktopConnectionContext(1,(p:any)=>progress.push(p),async()=>{
    await waitForDesktop(1);
    return sendIpcToDesktop(1,'write_file',{text:'once'},1000);
  });
  await advance(DESKTOP_RECONNECT_INTERVAL_MS*2);
  assert.deepEqual(progress.map(p=>p.attempt),[1,2,3]); assert.equal(sent.length,0);
  registerWsClient(client(2)); await tick(); assert.equal(sent.length,0,'another account cannot release a pending command');
  const connected=client(1);registerWsClient(connected);await tick();
  assert.equal(sent.length,1);const id=sent[0].request_id;connected.pendingIpc.get(id).resolve('saved');
  assert.equal(await first,'saved');assert.equal(progress.at(-1).status,'connected');assert.equal(timers.size,0);

  sent=[];
  const running=sendIpcToDesktop(1,'execute_commands',{commands:['one action']},1000);await tick();
  const requestId=sent[0].request_id;connected.ws.readyState=WebSocket.CLOSED;unregisterWsClient(connected);
  await advance(30000);
  const replacement=client(1);registerWsClient(replacement);await tick();
  assert.equal(sent.length,1,'already sent actions must never execute twice');
  assert.ok(replacement.pendingIpc.has(requestId),'the same request ID survives reconnect');
  replacement.pendingIpc.get(requestId).resolve('done');assert.equal(await running,'done');assert.equal(timers.size,0);

  unregisterWsClient(replacement);sent=[];progress.length=0;
  let exhausted: any;
  const failed=withDesktopConnectionContext(1,(p:any)=>progress.push(p),()=>waitForDesktop(1)).catch((e:any)=>{exhausted=e;});
  await advance(DESKTOP_RECONNECT_INTERVAL_MS*DESKTOP_RECONNECT_ATTEMPTS);await failed;
  assert.equal(exhausted.message,'desktop_reconnect_exhausted');
  assert.deepEqual(progress.filter(p=>p.status==='waiting').map(p=>p.attempt),[1,2,3,4,5]);assert.equal(sent.length,0);assert.equal(timers.size,0);

  const abort=new AbortController();let cancelled: any;
  abort.abort();
  const cancel=sendIpcToDesktop(3,'read_file',{},1000,abort.signal).catch((e:any)=>{cancelled=e;});
  await cancel;assert.equal(cancelled.name,'AbortError');assert.equal(timers.size,0);

  const inFlight=client(4);registerWsClient(inFlight);sent=[];let lost: any;
  const lostCall=sendIpcToDesktop(4,'write_file',{},1000).catch((e:any)=>{lost=e;});
  inFlight.ws.readyState=WebSocket.CLOSED;unregisterWsClient(inFlight);
  await advance(DESKTOP_RECONNECT_INTERVAL_MS*DESKTOP_RECONNECT_ATTEMPTS);await lostCall;
  assert.equal(lost.message,'desktop_reconnect_exhausted');const late=client(4);registerWsClient(late);
  assert.equal(late.pendingIpc.size,0,'late reconnect must not resurrect an expired command');assert.equal(sent.length,1);assert.equal(timers.size,0);

  const fallbackClient=client(5);registerWsClient(fallbackClient);sent=[];
  const fallback=withDesktopConnectionContext(5,undefined,()=>sendIpcToDesktop(5,'read_webpage',{})
    .catch(()=> 'server fallback'));
  fallbackClient.ws.readyState=WebSocket.CLOSED;unregisterWsClient(fallbackClient);
  await advance(DESKTOP_RECONNECT_INTERVAL_MS*DESKTOP_RECONNECT_ATTEMPTS);
  assert.equal(await fallback,'server fallback','a handled IPC error cannot override a successful fallback');
  assert.equal(timers.size,0);
} finally { wsClients.clear();globalThis.setTimeout=original.setTimeout;globalThis.clearTimeout=original.clearTimeout;Date.now=original.now;console.log=original.log;console.warn=original.warn; }
console.log('PASS: immediate offline error, five reconnect attempts, single execution, request transfer, expiry, cancellation and fallback isolation');
