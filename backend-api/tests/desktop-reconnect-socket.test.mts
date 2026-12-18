import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const { WebSocket,WebSocketServer }=require('ws');
const { registerWsClient,unregisterWsClient,sendIpcToDesktop,handleIpcResult,wsClients }=require('../src/ws-clients.ts');
const server=new WebSocketServer({port:0,host:'127.0.0.1'});
await new Promise<void>(resolve=>server.once('listening',resolve));
const peers=new Set<any>();let executions=0;
server.on('connection',(socket:any)=>{
 peers.add(socket);const now=Date.now();
 const client={accountId:9001,ws:socket,accessToken:'fixture',pendingIpc:new Map(),connectionId:'fixture',connectedAt:now,lastMessageAt:now,lastPingAt:0,lastPongAt:now,missedPongs:0,authRefreshInFlight:false};
 registerWsClient(client);
 socket.on('message',(text:any)=>{const message=JSON.parse(String(text));if(message.type==='ipc_result')handleIpcResult(client,message);});
 socket.on('close',()=>{peers.delete(socket);unregisterWsClient(client);});
});
const open=async()=>{const socket=new WebSocket('ws://127.0.0.1:'+server.address().port);await new Promise<void>(resolve=>socket.once('open',resolve));return socket;};
const deadline=setTimeout(()=>{throw Error('Reconnect socket test timed out');},10000);
let first:any,second:any;
try {
 first=await open();
 const received=new Promise<any>(resolve=>first.once('message',(text:any)=>{executions++;resolve(JSON.parse(String(text)));}));
 const result=sendIpcToDesktop(9001,'write_file',{fixture:true},1000);
 const request=await received;
 const closed=new Promise<void>(resolve=>[...peers][0].once('close',resolve));first.terminate();await closed;
 assert.equal(wsClients.has(9001),false);
 second=await open();
 const ack=new Promise<any>(resolve=>second.once('message',(text:any)=>resolve(JSON.parse(String(text)))));
 second.send(JSON.stringify({type:'ipc_result',request_id:request.request_id,data:'saved exactly once'}));
 assert.equal(await result,'saved exactly once');assert.equal((await ack).request_id,request.request_id);assert.equal(executions,1);
 assert.equal(wsClients.get(9001).pendingIpc.size,0);
} finally {clearTimeout(deadline);first?.terminate();second?.terminate();for(const peer of peers)peer.terminate();await new Promise<void>(resolve=>server.close(resolve));}
console.log('PASS: real WebSocket disconnect/reconnect, transferred request, result acknowledgement and single execution');
