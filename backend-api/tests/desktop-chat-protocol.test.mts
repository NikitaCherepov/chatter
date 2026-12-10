import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';
const require=createRequire(new URL('../../desktop-app/package.json',import.meta.url)),ts=require('typescript');
const source=fs.readFileSync(new URL('../src/server.ts',import.meta.url),'utf8'),tree=ts.createSourceFile('server.ts',source,ts.ScriptTarget.Latest,true);
let activations=0;
const shared:any={exports:{},accountIdFromRequest:()=>7,ensureActiveChat:()=>{activations++;return 99;},listUserChats:()=>[],countUserChats:()=>0,listChatFolders:()=>({folders:[],unfiled_count:0,total_count:0}),getUnfiledActivityCounts:()=>({}),listUserChatPreviews:()=>[],getUserChatListItem:(_user:number,id:number)=>id===2?{id:2,title:'Desktop'}:null,listTaskTargetChats:()=>[],getTaskAllowedToolNames:()=>[]};
function handler(route:string,method='get'){
 const statement=tree.statements.find((node:any)=>ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(tree)==='app.'+method&&node.expression.arguments[0]?.text===route);
 assert(statement,route);
 const callback=statement.expression.arguments.at(-1),exports:any={};
 vm.runInNewContext(ts.transpileModule('exports.handler='+callback.getText(tree),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{...shared,exports});return exports.handler;
}
function response(){return {code:200,value:null as any,status(code:number){this.code=code;return this;},json(value:any){this.value=value;return this;},set(){return this;}};}
for(const route of ['/api/v1/chats','/api/v1/chat-folders','/api/v1/tasks/options']){
 const res=response();handler(route)({query:{client:'desktop'}},res);assert.equal(res.code,200);assert.equal(res.value.active_chat_id,null);assert.equal(activations,0,'desktop list reads never activate/create a Telegram chat');
}
let res=response();handler('/api/v1/chat-folders')({query:{client:'desktop',chat_id:'2'}},res);assert.equal(res.value.active_chat.id,2);assert.equal(activations,0);
res=response();handler('/api/v1/chat-folders')({query:{client:'desktop',chat_id:'3'}},res);assert.equal(res.value.active_chat,null,'selected metadata still respects account access');
res=response();handler('/api/v1/chat-folders')({query:{client:'desktop',chat_id:'bad'}},res);assert.equal(res.code,400);
res=response();handler('/api/v1/chats')({query:{}},res);assert.equal(res.value.active_chat_id,99,'legacy/Telegram API still owns its selection');assert.equal(activations,1);
res=response();await handler('/api/v1/chat/send','post')({body:{text:'Hi',is_desktop:true}},res);assert.equal(res.code,400);assert.equal(res.value.error,'chat_id_required');assert.equal(activations,1);
const websocket=tree.statements.find((node:any)=>ts.isFunctionDeclaration(node)&&node.name?.text==='handleWsChatSend');assert(websocket);
const exports:any={};vm.runInNewContext(ts.transpileModule(websocket.getText(tree)+';exports.send=handleWsChatSend;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{exports});
let sent:any;await exports.send({ws:{send:(value:string)=>{sent=JSON.parse(value);}}},{text:'Hi'});assert.equal(sent.error,'chat_id_required');
console.log('PASS: desktop list/folder/task reads do not create or select Telegram chats; HTTP/WS sends require explicit targets; legacy selection remains');

// Both immediate interruptions and queued messages enter through the ordinary send route.
// Exercise the real HTTP handler and the lifetime of an already-open fallback response.
const queued: any[] = [];
const streams = new Map<number, Set<Function>>();
const broadcast: { id: number; event: any }[] = [];
const userId = 7, chatId = 2;
const streamId = 'c0d80000-0000-4000-8000-000000000001';
const requestId = 'c0d80000-0000-4000-8000-000000000002';
let emitCurrent: (payload: any) => void = () => { throw Error('missing running turn'); };
Object.assign(shared, {
  conversationOptions: (_owner: number, _chat: number, _view: string, _request: string, _emit: Function) => ({ conversationMode: true }),
  ownsPersonalChat: (owner: number, id: number) => owner === userId && id === chatId,
  isQueueId: (value: string) => value === streamId || value === requestId,
  MAX_IMAGE_ATTACHMENTS_PER_REQUEST: 3, MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES: 100,
  getUserById: () => ({}), getEnabledMacros: () => [], parseFeatureFlags: () => ({}),
  parseUiSettings: () => ({}), resolveDiceForceValue: () => undefined, parseNewspaperChatView: () => null,
  isRoomChat: () => false, personalChatStreams: streams,
  getChatAgentForResponse: () => ({ owner_user_id: userId, name: 'Room assistant' }),
  runChatSteps: async (_id: number, _steps: any[], emit: typeof emitCurrent) => { emitCurrent = emit; },
  broadcastToChat: (id: number, event: any) => {
    broadcast.push({ id, event });
    streams.get(id)?.forEach(listener => listener(event, JSON.stringify(event)));
  },
  enqueuePendingChatMessage: (id: number, step: any, emit: typeof emitCurrent, request: string, stream: string, mode: string) => {
    queued.push({ id, step, emit, request, stream, mode });
    return { id: request, text: step.prompt };
  },
});
const send = handler('/api/v1/chat/send', 'post');
const body = { chat_id: chatId, text: 'Original request', is_desktop: true, preferred_model: 'test-model', view_id: 'main' };
const received: any[] = [];
let closed = false, onClose = () => {};
await send({ body }, { ...response(), setHeader() {}, on(_event: string, fn: () => void) { onClose = fn; },
  write(line: string) { if (line.startsWith('data: ')) received.push(JSON.parse(line.slice(6))); },
  end() { closed = true; onClose(); } });
assert.equal(closed, false, 'the fallback response can carry subsequent runs');
for (const delivery of ['next', 'interrupt']) {
  const ack = response();
  await send({ body: { ...body, text: 'Next message', delivery, request_id: requestId, stream_id: streamId,
    is_voice: true, conversation_mode: true, voice_request_id: 'spoken-followup' } }, ack);
  assert.equal(ack.code, 202);
  const accepted = queued.at(-1);
  assert.equal(accepted.mode, delivery === 'next' ? 'queue' : 'now');
  assert.equal(accepted.step.kind, 'default');
  assert.equal(accepted.step.prompt, 'Next message');
  assert.equal(accepted.step.ownerUserId, userId);
  assert.equal(accepted.step.options.preferredModel, body.preferred_model);
  assert.equal(accepted.step.options.clientViewId, body.view_id);
  assert.equal(accepted.step.options.isVoice, true);
  assert.equal(accepted.step.options.conversationMode, true);
  assert.equal(accepted.step.options.voiceRequestId, 'spoken-followup');
}
emitCurrent({ type: 'chat_agent_done' });
queued[1].emit({ type: 'chat_user_message_saved' });
queued[1].emit({ type: 'chat_queue_done' });
assert.deepEqual(received.map(event => event.type), ['chat_agent_done', 'chat_user_message_saved', 'chat_queue_done']);
assert.equal(closed, true);
assert.equal(streams.size, 0);
const denied = response();
await send({ body: { ...body, chat_id: 3, delivery: 'interrupt' } }, denied);
assert.equal(denied.code, 404);
assert.equal(queued.length, 2);
console.log('PASS: ordinary HTTP send queues or interrupts with the original chat settings; private SSE follows the queue until idle');

for (const request of [{ ...body, agent_id: 14 }, { ...body, is_desktop: false }]) {
  const writes: string[] = [];
  const fallback = { ...response(), writableEnded: false, setHeader() {},
    write(line: string) { writes.push(line); }, end() { this.writableEnded = true; } };
  await send({ body: request }, fallback);
  assert.equal(fallback.writableEnded, true);
  const before = broadcast.length;
  const priorWrites = writes.length;
  emitCurrent({ type: 'chat_subagent_trace', stream_id: streamId, trace: { background_status: 'running' } });
  emitCurrent({ type: 'chat_agent_token', text: 'Obsolete run token' });
  assert.equal(broadcast.length, before, 'transient events stay scoped to the original HTTP stream');
  const event = { type: 'chat_subagent_trace', chat_id: chatId, message_id: 18, variant_index: 1,
    trace: { tool_call_id: 'call-1', background_status: 'completed' } };
  emitCurrent(event);
  assert.equal(writes.length, priorWrites, 'a persisted trace cannot write to closed SSE');
  assert.deepEqual(broadcast.slice(before), [{ id: chatId, event }]);
}
console.log('PASS: persisted subagent traces outlive SSE-only sends for default and explicit agents');
