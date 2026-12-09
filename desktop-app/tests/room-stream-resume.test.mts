import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');
const { RoomStreamBuffer, interruptedMessage } = require('../src/renderer/lib/room-stream-buffer.ts');
const { ChatStreamBuffer } = require('../../backend-api/src/services/chat-stream-buffer.ts');
// Exercise the actual page effect/handler with controllable HTTP timing, no model calls.
const page = fs.readFileSync(new URL('../src/renderer/pages/ChatPage.tsx', import.meta.url),'utf8').replace(/\r\n/g,'\n');
const ast=ts.createSourceFile('ChatPage.tsx',page,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const snippets: string[]=[];
function find(node:any) {
  if (ts.isVariableStatement(node) && node.declarationList.declarations.some((decl:any)=>decl.name.getText(ast)==='restoreRoomStream')) snippets.push(node.getText(ast));
  if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(ast)==='useEffect') {
    const text=node.getText(ast);
    if (text.includes('const status = await api.getRoomStreamStatus') || text.includes('return api.subscribeRoomEvents((event) =>')) snippets.push(text);
  }
  ts.forEachChild(node,find);
}
find(ast);
assert.equal(snippets.length,3,'extract the actual restore function, sync effect and stream handler');
const code=ts.transpileModule('(()=>{'+snippets.join('\n')+'})()',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const ref = (current:any) => ({current});
let cleanups:Array<()=>void> = [], onEvent:any, onConnect:any, state:any, saved:any[] = [], status:any, load:any;
const no = () => {};
const context:any = {
  desktopView:{viewId:'main'},voiceReplyChatsRef:ref(new Set()),pendingActivityRef:ref(new Map()),loadChats:no,
  RoomStreamBuffer, interruptedMessage, viewChatId:1, viewChatIdRef:ref(1), user:{id:1},
  messageCache:{receiveVariants:no, changed:no, accept:no}, variantSwitchBusyRef:ref(false),
  suppressNextMessageAutoScrollRef:ref(false),
  roomStreamBuffersRef:ref(new Map()), roomStreamRevisionRef:ref(new Map()), roomStreamChatIdsRef:ref(new Set()),
  roomEventAgentMsgIds:ref(new Map()), pendingUserMessageIdByChatRef:ref(new Map()), regeneratingMessageRef:ref(null),prevMsgCountRef:ref(0),
  notifyAssistantResponse:no,refreshContextTokens:no,t:(s:string)=>s,clearSendWatchdog:no,applyAvatarState:no,promoteChat:no,markAsRead:no,incrementUnread:no,
  setMessages:(update:any)=>{state.messages=typeof update==='function'?update(state.messages):update;},
  setSending:(v:any)=>{state.sending=v;},setShowTyping:(v:any)=>{state.typing=v;},setTypingIdentity:no,
  setStreamingState:(v:any)=>{state.phase=typeof v==='function'?v(state.phase):v;},setStreamingMsgId:(v:any)=>{state.streamId=v;},
  toast:{error:no,info:no},
  loadMessages:async (id:number,valid=()=>true)=>{const rows=await load(id);if(valid()&&context.viewChatIdRef.current===id)state.messages=rows;},
  api:{isNewspaperChat:()=>false,getRoomStreamStatus:async()=>await status(),
    onWebSocketConnect:(fn:any)=>{onConnect=fn;return no;},subscribeRoomEvents:(fn:any)=>{onEvent=fn;return no;}},
  useEffect:(fn:any)=>{const cleanup=fn();if(cleanup)cleanups.push(cleanup);}, Date, console,
};
vm.createContext(context);
const tick = async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
const mount = (id:number)=>{for(const cleanup of cleanups)cleanup();cleanups=[];context.viewChatId=id;context.viewChatIdRef.current=id;vm.runInContext(code,context);};
const emit=(event:any)=>onEvent({...event,chat_id:1});
const start={type:'chat_agent_start',chat_id:1,agent_id:null,prompt_name:'Bot'};
state={messages:[],sending:false}; load=async()=>saved.slice(); status=async()=>({active:false,stream:null});
mount(1); await tick();
const server=new ChatStreamBuffer(start); emit(server.snapshot());emit(server.event({type:'chat_agent_token',text:'Hello'}));
mount(2); await tick(); emit(server.event({type:'chat_agent_token',text:' world'})); emit(server.event({type:'chat_agent_reasoning',text:'Reason'}));
assert.equal(state.messages.length,0,'background chat must not leak into the open chat');
let resolveStatus:any;const snapshot=server.snapshot();status=()=>new Promise(resolve=>{resolveStatus=resolve;});
mount(1);await tick();assert.equal(state.messages[0].content,'Hello world','return restores cached text before HTTP completes');
const next=server.event({type:'chat_agent_token',text:'!'});emit(next);resolveStatus({active:true,stream:snapshot});await tick();emit(next);
assert.equal(state.messages.length,1);assert.equal(state.messages[0].content,'Hello world!');assert.equal(state.messages[0].reasoning_content,'Reason');
assert.equal(state.sending,true);assert.equal(state.streamId,state.messages[0].id);
// A completed response must not be resurrected by an older status response.
onConnect();await tick();const stale=server.snapshot();
emit(server.event({type:'chat_agent_done',owner_user_id:1,result:{message_id:77,reply_text:'Finished'}}));emit({type:'chat_queue_done'});
resolveStatus({active:true,stream:stale});await tick();assert.equal(state.messages[0].id,77);assert.equal(state.sending,false);
// Late join after losing start and early tokens, with a newer token before status arrives.
context.roomStreamBuffersRef.current.clear();context.roomEventAgentMsgIds.current.clear();
const lateServer=new ChatStreamBuffer({...start,regenerate_message_id:77});lateServer.event({type:'chat_agent_token',text:'Replacement'});
saved=[{id:77,role:'assistant',content:'Old'}];mount(2);await tick();mount(1);await tick();
emit(lateServer.event({type:'chat_agent_token',text:' answer'}));resolveStatus({active:true,stream:lateServer.snapshot()});await tick();
assert.equal(state.messages.length,1);assert.equal(state.messages[0].content,'Replacement answer');assert.ok(state.messages[0].id<0);
// Completion during a slow history fetch: fetch persisted history again, not the old partial bubble.
let resolveLoad:any;load=()=>new Promise(resolve=>{resolveLoad=resolve;});mount(2);mount(1);
saved=[{id:88,role:'assistant',content:'Persisted'}];emit(lateServer.event({type:'chat_agent_done',owner_user_id:1,result:{message_id:88,reply_text:'Persisted'}}));emit({type:'chat_queue_done'});
load=async()=>saved.slice();status=async()=>({active:false,stream:null});resolveLoad([]);await tick();
assert.equal(state.messages.length,1);assert.equal(state.messages[0].id,88);assert.equal(state.sending,false);
// Current tool status is separate, replaces previous status, and survives chat switching.
const activityServer = new ChatStreamBuffer(start);
emit(activityServer.snapshot());
emit(activityServer.event({type:'chat_tool_status',text:'Searching'}));
const activityMessage = () => state.messages.find((m:any) => m.id === state.streamId);
assert.equal(activityMessage().tool_status,'Searching');
assert.equal(activityMessage().content,'');
assert.equal(state.typing,false,'activity replaces the initial typing indicator');
emit(activityServer.event({type:'chat_tool_status',text:'Reading page'}));
assert.equal(activityMessage().tool_status,'Reading page');
mount(2);await tick();status=async()=>({active:true,stream:activityServer.snapshot()});
mount(1);await tick();
assert.equal(activityMessage().tool_status,'Reading page');
assert.equal(activityMessage().content,'');
emit(activityServer.event({type:'chat_agent_reasoning',text:'Reviewing results'}));
assert.equal(activityMessage().tool_status,null,'model reasoning ends the active tool display');
emit(activityServer.event({type:'chat_agent_token',text:'Answer'}));
assert.equal(activityMessage().content,'Answer');
// The full intermediate event confirms the step already streamed into the bubble.
emit(activityServer.event({type:'chat_intermediate',text:'Answer',content:'Answer'}));
assert.equal(activityMessage().content,'Answer','intermediate confirmation must not append token text twice');
emit(activityServer.event({type:'chat_agent_token',text:'\n\nNext step'}));
emit(activityServer.event({type:'chat_intermediate',text:'Next step',content:'Answer\n\nNext step'}));
assert.equal(activityMessage().content,'Answer\n\nNext step');
mount(2);await tick();status=async()=>({active:true,stream:activityServer.snapshot()});
mount(1);await tick();assert.equal(activityMessage().content,'Answer\n\nNext step');
assert.equal(activityMessage().intermediate_messages.join('|'),'Answer|Next step');
// A tool can run before any text exists; it must survive switching away and back.
const onlyToolServer = new ChatStreamBuffer(start);
emit(onlyToolServer.snapshot());
emit(onlyToolServer.event({type:'chat_tool_status',text:'',call:{id:'pending-only',name:'get_user_time',arguments:{},running:true}}));
assert.equal(activityMessage().work_log[0].call.running,true);
mount(2);await tick();status=async()=>({active:true,stream:onlyToolServer.snapshot()});
mount(1);await tick();
assert.equal(activityMessage().work_log[0].call.running,true);
assert.equal(state.typing,false);
emit(onlyToolServer.event({type:'chat_tool_status',text:'',call:{id:'pending-only',name:'get_user_time',arguments:{},running:false,result_preview:'Time'}}));
assert.equal(activityMessage().work_log.length,1);
assert.equal(activityMessage().work_log[0].call.running,false);
emit(onlyToolServer.event({ type: 'chat_agent_done', result: { message_id: 89, reply_text: 'Done' } }));
emit({ type: 'chat_queue_done' });

const intuition = {
  status: 'ready', model: 'decision', createdAt: 1, fingerprint: 'test',
  historyMessages: 1, signals: [{ id: 'humor', name: 'Humor', question: 'A joke?', enabled: true, probability: 0.9 }],
};
const intuitionServer = new ChatStreamBuffer(start);
emit(intuitionServer.snapshot());
emit(intuitionServer.event({ type: 'chat_intuition', snapshot: intuition }));
assert.equal(activityMessage().streamingIntuition, intuition, 'intuition is visible before the first token');
assert.equal(activityMessage().usage, undefined, 'streaming intuition does not fake token usage');
const intuitionOnlySnapshot = intuitionServer.snapshot();
mount(2);
await tick();
context.roomStreamBuffersRef.current.clear();
context.roomEventAgentMsgIds.current.clear();
status = async () => ({ active: true, stream: intuitionOnlySnapshot });
mount(1);
await tick();
assert.equal(activityMessage().streamingIntuition, intuition, 'intuition-only HTTP snapshots restore a message');
assert.equal(state.typing, false);
emit(intuitionServer.event({ type: 'chat_agent_reasoning', text: 'Reasoning' }));
assert.equal(activityMessage().streamingIntuition, intuition);
assert.equal(activityMessage().reasoning_content, 'Reasoning');

emit(intuitionServer.event({
  type: 'chat_agent_done', result: { message_id: 90, reply_text: 'Answer', message_usage: { intuition } },
}));
emit({ type: 'chat_queue_done' });
const finishedWithIntuition = state.messages.find((message: any) => message.id === 90);
assert.equal(finishedWithIntuition.usage.intuition, intuition);
assert.equal(finishedWithIntuition.streamingIntuition, undefined);
const noIntuitionServer = new ChatStreamBuffer(start);
emit(noIntuitionServer.snapshot());
emit(noIntuitionServer.event({ type: 'chat_agent_reasoning', text: 'Reasoning' }));
assert.equal(activityMessage().streamingIntuition, undefined, 'a new response does not inherit a previous score');
assert.equal(activityMessage().usage?.intuition, undefined);

// A real terminal error must retain the partial text and work log.
const broken = new ChatStreamBuffer(start);
emit(broken.snapshot());
emit(broken.event({type:'chat_agent_token',text:'Keep this partial answer'}));
emit(broken.event({type:'chat_tool_status',text:'Writing a file',call:{id:'write',name:'write_file',running:true}}));
const interruptedId=state.streamId;
emit(broken.event({type:'chat_agent_error',error:'ws_disconnected'}));
const interrupted=state.messages.find((message:any)=>message.id===interruptedId);
assert.ok(interrupted,'a terminal error must not delete the assistant bubble');
assert.equal(interrupted.content,'Keep this partial answer');
assert.equal(interrupted.work_log[0].call.name,'write_file');
assert.ok(interrupted.stream_error);assert.equal(state.sending,false);
assert.equal(interrupted.work_log[0].call.running,false,'interrupted tools must stop spinning');
for(const cleanup of cleanups)cleanup();
console.log('PASS: actual ChatPage switching, background text, racing status/tokens, completion during status/history, late join, reconnect, regeneration and interrupted response preservation');
