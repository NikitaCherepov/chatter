import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const source=fs.readFileSync(new URL('../src/renderer/lib/api.ts',import.meta.url),'utf8');
const ast=ts.createSourceFile('api.ts',source,ts.ScriptTarget.Latest,true);
const vars=new Set(['ws','reconnectTimer','wsTokenRefreshTimer','wsAuthRefreshAckTimer','WS_RECONNECT_ATTEMPTS','WS_RECONNECT_DELAY_MS','WS_UPDATE_RECONNECT_ATTEMPTS','WS_CONNECT_TIMEOUT_MS','reconnectAttempt','reconnectEpoch','wsConnectTimer','wsLivenessTimer','wsConnectionState','wsConnectionListeners','ipcResultOutbox','wsCallbacks','backendRestoredListeners']);
const funcs=new Set(['publishWsConnection','scheduleWsReconnect','acknowledgeIpcResult','flushIpcResults','queueIpcResult','initWebSocket','closeWebSocket','reconnectWebSocket','isWsConnected','reconnectAuthenticatedWebSocket','notifyBackendRestored']);
const code=ast.statements.filter((n:any)=>ts.isFunctionDeclaration(n)?funcs.has(n.name?.text):ts.isVariableStatement(n)&&n.declarationList.declarations.some((d:any)=>vars.has(d.name.getText(ast)))).map((n:any)=>n.getText(ast)).join('\n');
let now=0,id=0;const timers=new Map<number,{at:number;fn:Function}>(),sockets:any[]=[],sent:any[]=[];
class Socket {
 static CONNECTING=0;static OPEN=1;static CLOSED=3;
 readyState=0;onopen:any;onclose:any;onmessage:any;
 constructor(_url:string){sockets.push(this);}
 open(){this.readyState=1;this.onopen();}
 message(data:any){this.onmessage({data:JSON.stringify(data)});}
 send(data:string){sent.push(JSON.parse(data));}
 close(code=1006){this.readyState=3;queueMicrotask(()=>this.onclose?.({code,reason:'fixture'}));}
}
const tick=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
async function advance(ms:number){const end=now+ms;while(true){const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;now=due[1].at;timers.delete(due[0]);due[1].fn();await tick();}now=end;await tick();}
const context:any={exports:{},WebSocket:Socket,setTimeout:(fn:Function,ms:number)=>{const n=++id;timers.set(n,{at:now+ms,fn});return n;},clearTimeout:(n:number)=>timers.delete(n),
 console:{log:()=>{},warn:()=>{}},ensureBrowserDownloadBridge:()=>{},loadTokens:()=>({access_token:'fixture'}),API_BASE:'https://fixture.invalid',
 resourceEvents:{connect:()=>()=>{}},scheduleWebSocketTokenRefresh:()=>{},connectionSubscribers:new Set(),notifySubscribers:()=>{},syncLocalMcp:async()=>{},syncLocalSkills:async()=>{},flushBrowserDownloadEvents:()=>{},clearCommandOutput:()=>{},
 localMcpRequests:new Set(),widgetCaptureRequests:new Map(),incomingVoiceRequests:new Map(),captureDesktopRequestScope:()=>()=>true,window:{electronAPI:{}},refreshWebSocketAccessToken:async()=>false};
vm.createContext(context);
vm.runInContext(ts.transpileModule(code+'\nexports.reauth=reconnectAuthenticatedWebSocket;exports.restored=notifyBackendRestored;exports.state=()=>wsConnectionState;exports.queue=queueIpcResult;exports.flush=flushIpcResults;exports.pending=()=>ipcResultOutbox.size;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
const api=context.exports;
api.reauth();assert.equal(sockets.length,0,'HTTP-only token maintenance must not create a desktop WebSocket');
api.restored();assert.equal(sockets.length,0,'HTTP-only backend recovery must not create a desktop WebSocket');
api.initWebSocket();sockets.at(-1).open();sockets.at(-1).message({type:'pong'});
sockets.at(-1).close();await tick();assert.equal(api.state().attempt,1);
await advance(50000);
assert.equal(sockets.length,6,'initial connection plus exactly five retries');assert.equal(api.state().status,'failed');assert.equal(api.state().attempt,5);
await advance(300000);api.reauth();assert.equal(sockets.length,6,'background auth maintenance cannot restart an exhausted budget');
api.reconnectWebSocket();sockets.at(-1).open();sockets.at(-1).message({type:'pong'});assert.equal(api.state().status,'connected');
const beforeRecovery=sockets.length;api.restored();assert.equal(sockets.length,beforeRecovery,'backend recovery preserves the existing desktop channel');
let scope=true;
api.queue({type:'ipc_result',request_id:'same-request',data:'already executed'},()=>scope);
const delivered=()=>sent.filter(x=>x.type==='ipc_result');assert.equal(delivered().length,1);
sockets.at(-1).close();await tick();await advance(5000);sockets.at(-1).open();sockets.at(-1).message({type:'pong'});
assert.equal(delivered().length,2);assert.equal(delivered()[1].request_id,'same-request','replay the result, never the command');
sockets.at(-1).message({type:'ipc_result_ack',request_id:'same-request'});assert.equal(api.pending(),0);
api.flush();assert.equal(delivered().length,2);
api.closeWebSocket();await tick();api.queue({type:'ipc_result',request_id:'old-account',data:'private'},()=>scope);scope=false;
api.reconnectWebSocket();sockets.at(-1).open();sockets.at(-1).message({type:'pong'});assert.equal(api.pending(),0);assert.equal(delivered().length,2,'stale account results never cross a reconnect');
sockets.at(-1).close(4001);await tick();await advance(25000);assert.equal(api.state().status,'failed','failed token refresh also consumes the retry budget');
api.closeWebSocket();await tick();assert.equal(timers.size,0,'manual close clears retry and liveness timers');
const update = { type: 'server_update', server_updating: true };
api.initWebSocket();sockets.at(-1).open();sockets.at(-1).message(update);
const preparing = api.state();assert.equal(preparing.serverUpdating,true);
sockets.at(-1).message(update);assert.equal(api.state(),preparing,'repeated preparation is silent');
const oldSocket=sockets.at(-1);oldSocket.close();await tick();await advance(55000);
assert.equal(api.state().status,'reconnecting','planned downtime may exceed five retries');
sockets.at(-1).open();assert.equal(api.state().serverUpdating,true,'open alone does not confirm readiness');
sockets.at(-1).message({type:'pong',server_updating:true});
oldSocket.message({type:'server_update',server_updating:false});assert.equal(api.state().serverUpdating,true);
sockets.at(-1).message({type:'server_update',server_updating:false});assert.equal(api.state().serverUpdating,false);
sockets.at(-1).message(update);api.reauth();sockets.at(-1).open();assert.equal(api.state().serverUpdating,true);
sockets.at(-1).message({type:'pong',server_updating:false});assert.equal(api.state().serverUpdating,false);
assert.equal(api.state().maxAttempts,5);
sockets.at(-1).message(update);api.closeWebSocket();await tick();assert.equal(api.state().serverUpdating,false,'logout clears the notice');
console.log('PASS: HTTP-only auth/health isolation, active channel preservation, five bounded WebSocket retries, connect timeouts, manual restart, bounded auth recovery, acknowledged result replay and account isolation');
