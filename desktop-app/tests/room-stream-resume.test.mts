import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');
const { LiveVoiceReply, matchesVoiceOrigin } = require('../src/renderer/lib/live-voice-reply.ts');
const { interruptedMessage } = require('../src/renderer/lib/room-stream-buffer.ts');
const { RoomStreamState } = require('../src/renderer/lib/room-stream-state.ts');
const { applyMessageChange, applyStreamActivity, completedChatMessage, updateChatCache } = require('../src/renderer/lib/chat-message-events.ts');
const { VoiceCueStream } = require('../../backend-api/src/services/voice-cues.ts');
const { ChatStreamBuffer } = require('../../backend-api/src/services/chat-stream-buffer.ts');
// Exercise the actual page effect/handler with controllable HTTP timing, no model calls.
const page = ['lib/use-chat-voice-replies.ts', 'lib/use-chat-stream-recovery.ts', 'lib/use-chat-streams.ts',
  'lib/useChatVoice.ts', 'lib/use-chat-followups.ts']
  .map(file => fs.readFileSync(new URL('../src/renderer/' + file, import.meta.url), 'utf8')).join('\n').replace(/\r\n/g, '\n');
const ast=ts.createSourceFile('ChatPage.tsx',page,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const snippets: string[]=[];
let conversationDelivery = '';
let queueHook = '';
function find(node:any) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'useChatFollowups') queueHook = node.getText(ast);
  if (ts.isVariableStatement(node) && node.declarationList.declarations.some((decl:any)=>['restoreRoomStream','onRoomEvent','syncLiveVoice','cancelVoiceReply','createVoiceReply','handleWorkerEvent','handleVoiceEnd','finishVoiceReply'].includes(decl.name.getText(ast)))) snippets.push(node.getText(ast));
  if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(ast)==='useEffect') {
    const text=node.getText(ast);
    if (text.includes('const turn = conversationTurns[0];')) conversationDelivery = text;
    if (text.includes('const status = await api.getRoomStreamStatus') || text.includes('api.subscribeRoomEvents(') && text.includes('onRoomEvent(event)')) snippets.push(text);
  }
  ts.forEachChild(node,find);
}
find(ast);
assert.equal(snippets.length,10,'extract actual stream lifecycle and voice reply callbacks');
const code=ts.transpileModule('(()=>{'+snippets.join('\n')+';globalThis.cancelVoiceForTest=cancelVoiceReply;})()',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const ttsSource = ts.createSourceFile('tts.ts',fs.readFileSync(new URL('../src/renderer/lib/tts.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
const cleaner = ttsSource.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === 'cleanText');
assert.ok(cleaner,'use the same normalization that TTS uses for final-only persistence');
const cleanText = vm.runInNewContext(ts.transpileModule('('+cleaner.getText(ttsSource).replace(/^export /,'')+')',{}).outputText);
const ref = (current:any) => ({current});
let cleanups:Array<()=>void> = [], onEvent:any, onConnect:any, state:any, saved:any[] = [], status:any, load:any;
const no = () => {};
type TestPlayback = { phrases: string[]; stopped: boolean; done?: { id: number; text: string; parts: number[]; content?: string } };
const playback = new Map<string, TestPlayback>();
const directedPhrases: string[] = [];
const legacySpoken: number[] = [];
let workerReady: string[] = [];
const cachedAudio = { url: '/voice.wav', tts_type: 'cartesia', voice_id: 'test', source_text: 'Вот ответ. Последняя часть без точки' };
assert.ok(queueHook, 'use the actual follow-up queue hook');
const queueCode = ts.transpileModule(queueHook.replace(/^export /, '') + '\nuseChatFollowups(options());', {
  compilerOptions:{ target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS },
}).outputText;
const context:any = {
  storageAttachmentErrorCodes: ['upload_failed'],
  desktopView:{viewId:'main'},voiceRequests:ref(new Map()),liveVoice:ref(undefined),audibleVoice:ref(undefined),legacyVoiceMessage:ref(undefined),library:{clearPendingActivity:()=>false},loadChats:no,
  LiveVoiceReply, matchesVoiceOrigin, composerMountedRef:ref(true),
  conversationRef:ref(undefined), composerScopeRef:ref({epoch:1}),
  setWorkerReady:(update:any)=>{workerReady=typeof update==='function'?update(workerReady):update;},
  cleanText,
  createLiveSpeechPlayback:(id:string)=>{
    const work: TestPlayback = {phrases:[],stopped:false};
    playback.set(id,work);
    return {
      enqueue:(phrase:string,speech?:string)=>{
        if (speech) directedPhrases.push(speech);
        return work.phrases.push(phrase)-1;
      },
      finish:async (messageId:number,text:string,parts:number[],content?:string)=>{work.done={id:messageId,text,parts:[...parts],content};return cachedAudio;},
      stop:()=>{work.stopped=true;},
    };
  },
  ttsSpeak:(id:number)=>legacySpoken.push(id), ttsGetPlaybackState:()=>({messageId:null}), ttsStop:no,
  interruptedMessage, viewChatId:1, viewChatIdRef:ref(1), userId:1,
  messageCache:{receiveVariants:no, changed:no, revision:()=>0, accept:no, read:()=>({messages:state.messages})}, variantSwitchBusyRef:ref(false),
  suppressNextMessageAutoScrollRef:ref(false),
  useEffectEvent: (fn: Function) => fn,
  applyMessageChange, applyStreamActivity, completedChatMessage, updateChatCache,
  pendingUserMessageIdByChatRef:ref(new Map()),prevMsgCountRef:ref(0),
  captureSendOrigin:no,notifyAssistantResponse:no,refreshContextTokens:no,t:(s:string)=>s,clearSendWatchdog:no,applyAvatarState:no,promoteChat:no,markAsRead:no,incrementUnread:no,
  setMessages:(update:any)=>{state.messages=typeof update==='function'?update(state.messages):update;},
  setSending:(v:any)=>{state.sending=v;},setShowTyping:(v:any)=>{state.typing=v;},setTypingIdentity:no,
  setStreamingState:(v:any)=>{state.phase=typeof v==='function'?v(state.phase):v;},setStreamingMsgId:(v:any)=>{state.streamId=v;},
  toast:{error:no,info:no},
  loadMessages:async (id:number,valid=()=>true)=>{const rows=await load(id);if(valid()&&context.viewChatIdRef.current===id)state.messages=rows;},
  api:{isNewspaperChat:()=>false,getRoomStreamStatus:async()=>await status(),
    onWebSocketConnect:(fn:any)=>{onConnect=fn;return no;},subscribeRoomEvents:(fn:any)=>{onEvent=fn;return no;}},
  useCallback:(fn:any)=>fn,
  useEffect:(fn:any)=>{const cleanup=fn();if(cleanup)cleanups.push(cleanup);}, Date, console,
};
context.messageCacheRef=ref(context.messageCache);
context.streams = new RoomStreamState(context.messageCache);
vm.createContext(context);
const tick = async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
let pendingCreate: { resolve: () => void; reject: (error: Error) => void } | undefined;
const queueCalls: Array<{mode:string;requestId:string;text:string}> = [];
let regularSends=0, commentSends=0;
const queueContext:any = {
  discardUploads: no,
  notifyIfUpdating:()=>false, input:'', sending:true, isPersonalChat:true, user:{id:1}, viewChatId:1, desktopView:{viewId:'main'},
  confirmationComposer:{submit:()=>{commentSends++;}}, textareaRef:ref({focus:no}),
  composerScopeRef:ref({epoch:1}), composerMountedRef:ref(true), composerBusyRef:ref(false), manualVoiceRef:ref({pending:false}),
  activeReply:{stream_id:'run-1',can_queue_messages:true},
  prepareComposerAttachments:()=>({ images:queueContext.attachedImages,documents:queueContext.attachedDocuments }),
  attachedImages:[],attachedDocuments:[], preferredModel:null, diceMode:'normal', getAvatarManifest:no,
  currentAvatarStateRef:ref(null), useState:()=>[undefined,no], useRef:ref, useCallback:(fn:any)=>fn, useEffect:no,
  t:(key:string)=>key, toast:{error:no,message:no}, crypto, handleSend:()=>{regularSends++;},
  api:{ ApiError:Error,getChatFollowup:async()=>[],createChatFollowup:(request:any)=>{
    queueCalls.push(request);
    return new Promise<void>((resolve,reject)=>{pendingCreate={resolve,reject};});
  }},
  inputDraft: { read: () => queueContext.input, set: (update:any) => { queueContext.input = update(queueContext.input); } },
  options: () => ({
    ...queueContext, userId: 1, desktopView: { viewId: 'main', chatId: 1 },
    attachments: { ...queueContext, removeSent: (() => {
      const { attachedImages, attachedDocuments } = queueContext;
      return () => {
        queueContext.attachedImages = queueContext.attachedImages.filter((item:any) => !attachedImages.includes(item));
        queueContext.attachedDocuments = queueContext.attachedDocuments.filter((item:any) => !attachedDocuments.includes(item));
      };
    })(), hasAttachments: !!(queueContext.attachedImages.length || queueContext.attachedDocuments.length) },
    notifyIfUpdating: () => queueContext.notifyIfUpdating(),
  }),
};
// Unknown chat type and shared rooms must not load or subscribe to the personal queue.
for (const isPersonalChat of [false, true]) {
  const calls: string[] = [];
  let reconnect = no;
  const api = {
    subscribeChatFollowup: () => { calls.push('subscribe'); return no; },
    onWebSocketConnect: (callback: () => void) => { reconnect = callback; return no; },
    getChatFollowup: async () => { calls.push('load'); return []; },
  };
  vm.runInNewContext(queueCode, { ...queueContext, api, useEffect: (run: () => void) => run(),
    options: () => ({ ...queueContext.options(), isPersonalChat }) });
  reconnect();
  assert.deepEqual(calls, isPersonalChat ? ['subscribe', 'load', 'load'] : []);
}
const composer = vm.runInNewContext(queueCode,queueContext);
queueContext.input='Write a new reply'; // Typing no longer re-renders ChatPage.
composer.handleKeyDown({key:'Enter',shiftKey:true,nativeEvent:{isComposing:false},preventDefault:no});
composer.handleKeyDown({key:'Enter',shiftKey:false,nativeEvent:{isComposing:true},preventDefault:no});
assert.equal(queueCalls.length,0,'multiline and IME input do not send');
queueContext.notifyIfUpdating=()=>true;
composer.submitComposer();
assert.equal(queueCalls.length,0,'a planned update must not interrupt an active response');
assert.equal(queueContext.input,'Write a new reply');
queueContext.notifyIfUpdating=()=>false;
composer.handleKeyDown({key:'Enter',shiftKey:false,nativeEvent:{isComposing:false},preventDefault:no});
composer.submitComposer();
assert.equal(queueCalls[0]?.text,queueContext.input,'submission reads the latest draft without re-rendering the page');
assert.deepEqual(queueCalls.map(call=>call.mode),['interrupt'],'Enter and the send button share a guarded immediate action');
pendingCreate!.reject(new Error('Network failed'));
await tick();
assert.equal(queueContext.input,'Write a new reply','failure preserves the draft');
composer.submitComposer();
assert.equal(queueCalls[1].requestId,queueCalls[0].requestId,'retry reuses the same request ID');
pendingCreate!.resolve();
await tick();
assert.equal(queueContext.input,'');
queueContext.input='Queued text';
const firstImage={base64:'prior-image'};
const newerImage={base64:'newer-image'};
queueContext.attachedImages=[firstImage];
const queued = vm.runInNewContext(queueCode,queueContext).sendFollowup('next');
assert.equal(queueCalls[2].mode,'next');
queueContext.input='New edits while waiting';
queueContext.attachedImages=[firstImage,newerImage];
pendingCreate!.resolve();
await queued;
assert.equal(queueContext.input,'New edits while waiting');
assert.deepEqual(Array.from(queueContext.attachedImages),[newerImage],'accepted files are removed without dropping newer files');
const switched = vm.runInNewContext(queueCode,queueContext).sendFollowup('next');
queueContext.composerScopeRef.current.epoch++;
queueContext.input='Another chat draft';
pendingCreate!.resolve();
await switched;
assert.equal(queueContext.input,'Another chat draft');
queueContext.sending=false;
vm.runInNewContext(queueCode,queueContext).submitComposer();
assert.equal(regularSends,1,'idle chat uses ordinary send');
queueContext.confirmationComposer.comment={text:'Review comment'};
vm.runInNewContext(queueCode,queueContext).submitComposer();
assert.equal(commentSends,1,'confirmation comments use their own submit action');
const mount = (id:number)=>{for(const cleanup of cleanups)cleanup();cleanups=[];context.viewChatId=id;context.viewChatIdRef.current=id;vm.runInContext(code,context);};
const emit=(event:any)=>onEvent({...event,chat_id:1});
const start={type:'chat_agent_start',chat_id:1,agent_id:null,prompt_name:'Bot'};
state={messages:[],sending:false}; load=async()=>saved.slice(); status=async()=>({active:false,stream:null});
mount(1); await tick();
const server=new ChatStreamBuffer(start);
context.options = { ownsChat: (id: number) => id !== 1 };
emit(server.snapshot());
assert.equal(state.sending, false, 'a stream owned by another pane must be ignored');
assert.equal(context.streams.snapshot(1), undefined);
context.options.ownsChat = () => true;
emit(server.snapshot());emit(server.event({type:'chat_agent_token',text:'Hello'}));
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
// Returning before the first token must not add another typing row below the original.
const replacing = new ChatStreamBuffer({ ...start, regenerate_message_id: 77 });
saved = state.messages.slice();
context.streams.regenerating.set(1, saved[0]);
emit(replacing.snapshot());
mount(2); await tick();
status = async () => ({ active: true, stream: replacing.snapshot() });
mount(1); await tick();
assert.equal(state.typing, false);
assert.equal(state.messages.length, 1);
assert.equal(state.messages[0].id, 77);
mount(2); await tick();
emit(replacing.event({type:'chat_agent_done', result:{ message_id:77, reply_text:'New variant' }}));
assert.equal(context.streams.regenerating.has(1), false, 'a background completion releases its replacement');
emit({type:'chat_queue_done'});
saved = [{...saved[0], content:'New variant'}];
status = async () => ({active:false, stream:null});
mount(1); await tick();
const ordinary = new ChatStreamBuffer({...start, regenerate_message_id:null});
emit(ordinary.snapshot());
assert.equal(state.typing, true);
emit(ordinary.event({type:'chat_agent_reasoning',text:'Thinking'}));
assert.equal(state.messages[0].content,'New variant','a new send preserves the previous answer');
emit(ordinary.event({type:'chat_agent_done',result:{aborted:true}}));
emit({type:'chat_queue_done'});
status=()=>new Promise(resolve=>{resolveStatus=resolve;});
// Late join after losing start and early tokens, with a newer token before status arrives.
context.streams.clear(1);
const lateServer=new ChatStreamBuffer({...start,regenerate_message_id:77});lateServer.event({type:'chat_agent_token',text:'Replacement'});
saved=[{id:77,role:'assistant',content:'Old'}];mount(2);await tick();mount(1);await tick();
emit(lateServer.event({type:'chat_agent_token',text:' answer'}));resolveStatus({active:true,stream:lateServer.snapshot()});await tick();
assert.equal(state.messages.length,1);assert.equal(state.messages[0].content,'Replacement answer');assert.ok(state.messages[0].id<0);
// Completion during a slow history fetch: fetch persisted history again, not the old partial bubble.
let resolveLoad:any;load=()=>new Promise(resolve=>{resolveLoad=resolve;});mount(2);mount(1);
saved=[{id:88,role:'assistant',content:'Persisted'}];emit(lateServer.event({type:'chat_agent_done',owner_user_id:1,result:{message_id:88,reply_text:'Persisted'}}));emit({type:'chat_queue_done'});
load=async()=>saved.slice();status=async()=>({active:false,stream:null});resolveLoad([]);await tick();
assert.equal(state.messages.length,1);assert.equal(state.messages[0].id,88);assert.equal(state.sending,false);
// An interrupted turn ends normally before the queued user message and new response begin.
const previousServer = new ChatStreamBuffer({ ...start, can_queue_messages: true });
emit(previousServer.snapshot());
assert.equal(context.streams.snapshot(1).can_queue_messages,true);
emit(previousServer.event({type:'chat_agent_token',text:'Shown before the interruption'}));
emit(previousServer.event({type:'chat_agent_done',owner_user_id:1,result:{
  aborted:true,message_id:94,message_timeline_index:2,reply_text:'Shown before the interruption',
}}));
const queuedServer = new ChatStreamBuffer({ ...start, can_queue_messages: true });
emit(queuedServer.snapshot());
const queuedUser = {type:'chat_user_message_saved',message_id:95,timeline_index:3,text:'New user message',view_id:'another-view',sender_user_id:1};
emit(queuedServer.event(queuedUser));
emit(queuedServer.event(queuedUser));
emit(queuedServer.event({type:'chat_agent_token',text:'A separate answer'}));
assert.deepEqual(Array.from(state.messages.slice(-3),(m:any)=>m.content),
  ['Shown before the interruption','New user message','A separate answer']);
emit(queuedServer.event({type:'chat_agent_done',owner_user_id:1,result:{message_id:96,message_timeline_index:4,reply_text:'A separate answer'}}));
emit({type:'chat_queue_done'});
assert.deepEqual(Array.from(state.messages.slice(-3),(m:any)=>m.id),[94,95,96]);
const currentHistory = saved;
saved=Array.from(state.messages,(message:any)=>({...message}));
mount(2); await tick(); mount(1); await tick();
assert.deepEqual(Array.from(state.messages.slice(-3),(m:any)=>m.id),[94,95,96]);
saved=currentHistory;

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
context.streams.clear(1);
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
const origin = { is_voice:true, initiator_user_id:1, view_id:'main', voice_request_id:'local-request' };
context.voiceRequests.current.set(1,{id:'local-request',completed:new Set()});
const wrong = new ChatStreamBuffer({...start,...origin,view_id:'another-view'});
emit(wrong.snapshot());
emit(wrong.event({type:'chat_agent_token',text:'Wrong window.'}));
const foreignUser = new ChatStreamBuffer({...start,...origin,initiator_user_id:2});
emit(foreignUser.snapshot());
emit(foreignUser.event({type:'chat_agent_token',text:'Wrong user.'}));
const otherRequest = new ChatStreamBuffer({...start,...origin,voice_request_id:'different-request'});
emit(otherRequest.snapshot());
emit(otherRequest.event({type:'chat_agent_token',text:'Wrong request.'}));
assert.equal(playback.size,0);

const voiced = new ChatStreamBuffer({...start,...origin});
const liveId = voiced.snapshot().stream_id;
emit(voiced.snapshot());
const whisper = new VoiceCueStream().push('[[tts:whisper]] Да.',true).speech;
const sigh = new VoiceCueStream().push('[[tts:sigh]] Вот ответ.',true).speech;
emit(voiced.event({type:'chat_agent_token',text:'Да. Сейчас узнаю',speech_delta:whisper+' Сейчас узнаю'}));
assert.deepEqual(playback.get(liveId)!.phrases,['Да.'],'the first short sentence plays before the response is complete');
emit(voiced.event({type:'chat_agent_reasoning',text:'Private reasoning.'}));
emit(voiced.event({type:'chat_tool_status',text:'Private tooling.'}));
assert.deepEqual(playback.get(liveId)!.phrases,['Да.']);
const commit = voiced.event({type:'chat_intermediate',text:'Да. Сейчас узнаю',content:'Да. Сейчас узнаю',speech:whisper+' Сейчас узнаю'});
emit(commit); emit(commit);
assert.deepEqual(playback.get(liveId)!.phrases,['Да.','Сейчас узнаю'],'one public preface is spoken once');
voiced.event({type:'chat_agent_token',text:'\n\nВот ответ. Последняя часть',speech_delta:sigh+' Последняя часть'});
const missed = voiced.snapshot();
status=async()=>({active:true,stream:missed});
saved=state.messages.filter((message:any)=>message.id>0);
onConnect(); await tick();
assert.deepEqual(playback.get(liveId)!.phrases,['Да.','Сейчас узнаю','Вот ответ.'],'HTTP catch-up speaks only missed public text');
emit(voiced.event({type:'chat_agent_token',text:' без точки'}));
const done=voiced.event({type:'chat_agent_done',...origin,result:{message_id:92,reply_text:'Да. Сейчас узнаю\n\nВот ответ. Последняя часть без точки',final_reply_text:'Вот ответ. Последняя часть без точки',intermediate_messages:['Да. Сейчас узнаю'],
  speech_intermediates:[whisper+' Сейчас узнаю'],speech_text:sigh+' Последняя часть без точки'}});
emit(done); await tick(); emit(done); await tick();
assert.deepEqual(playback.get(liveId)!.phrases,['Да.','Сейчас узнаю','Вот ответ.','Последняя часть без точки']);
assert.deepEqual(directedPhrases,[whisper,sigh],'delivery cues survive reconnect without repeating a phrase or changing its text');
assert.deepEqual(playback.get(liveId)!.done,{id:92,text:'Вот ответ. Последняя часть без точки',parts:[2,3],content:done.result.reply_text},'only final text indices are attached');
assert.deepEqual(state.messages.find((message:any)=>message.id===92)?.audio,cachedAudio,'duplicate completion preserves the audio for this variant');
emit({type:'chat_queue_done'});
assert.equal(playback.get(liveId)!.stopped,false,'queue completion leaves final audio playing');
assert.equal(context.voiceRequests.current.has(1),false);
context.voiceRequests.current.set(1,{id:'local-request',completed:new Set()});
const waitingForNextAgent = new ChatStreamBuffer({...start,...origin});
emit(waitingForNextAgent.snapshot());
assert.equal(playback.get(liveId)!.stopped,false,'an idle next agent does not interrupt final audio');
context.cancelVoiceForTest(1);
assert.equal(playback.get(liveId)!.stopped,true,'cancellation still stops the prior audible reply while a new reply waits');

context.voiceRequests.current.set(1,{id:'old-server',completed:new Set()});
const legacy = {type:'chat_agent_done',is_voice:true,initiator_user_id:1,view_id:'main',result:{message_id:93,reply_text:'Legacy.',final_reply_text:'Legacy.'}};
emit(legacy); emit(legacy);
assert.deepEqual(legacySpoken,[93],'older compatible servers retain one-shot voice playback');

context.voiceRequests.current.set(1,{id:'local-request',completed:new Set()});
const aborted = new ChatStreamBuffer({...start,...origin});
emit(aborted.snapshot()); emit(aborted.event({type:'chat_agent_token',text:'Playing before abort.'}));
emit(aborted.event({type:'chat_agent_done',...origin,result:{aborted:true,message_id:94,reply_text:'Partial',final_reply_text:''}}));
assert.equal(playback.get(aborted.snapshot().stream_id)!.stopped,true);
assert.equal(playback.get(aborted.snapshot().stream_id)!.done,undefined);

context.voiceRequests.current.set(1,{id:'local-request',completed:new Set()});
const buffered = new ChatStreamBuffer({...start,...origin});
emit(buffered.event({type:'chat_agent_done',...origin,result:{message_id:97,reply_text:'Ответ без токенов',final_reply_text:'Ответ без токенов'}}));
await tick();
const bufferedWork = playback.get(buffered.snapshot().stream_id)!;
assert.deepEqual(bufferedWork.phrases,['Ответ без токенов'],'an authoritative done event recovers nonstreaming answers');
assert.deepEqual(bufferedWork.done!.parts,[0]);

context.voiceRequests.current.set(1,{id:'local-request',completed:new Set()});
const sseVoice = new ChatStreamBuffer({...start,...origin});
emit(sseVoice.snapshot());
emit(sseVoice.event({type:'chat_agent_token',text:'Первые слова.'}));
emit({type:'chat_agent_error',is_voice:true,view_id:'main',voice_request_id:'local-request',error:'connection_lost'});
assert.equal(playback.get(sseVoice.snapshot().stream_id)!.stopped,true,'the fallback transport can cancel only its own voice reply');

// Work arriving while the user is speaking stays private and can be consumed by their next turn.
const ready = {type:'chat_conversation_worker_ready',...origin, worker_id:'worker-1',owner_user_id:context.userId};
const beforeReady = state.messages.length;
emit(ready);
assert.equal(workerReady.length,0);
context.conversationRef.current = {chatId:1,epoch:1,speaking:true};
emit({...ready,view_id:'side'});
assert.equal(workerReady.length,0);
emit(ready); emit(ready);
assert.deepEqual([...workerReady],['worker-1']);
assert.equal(state.messages.length,beforeReady);
emit({...ready,type:'chat_conversation_worker_consumed'});
assert.equal(workerReady.length,0);

assert.ok(conversationDelivery,'extract actual conversation delivery effect');
const deliveryCode = ts.transpileModule(conversationDelivery, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
class ApiError extends Error {
  constructor(readonly code: string) { super(code); }
}
const followupRequests: any[] = [];
const directSends: any[][] = [];
let rejectInterrupt!: (error: Error) => void;
const delivery: any = {
  conversationActive:true, conversationRef:ref({chatId:1,epoch:1,speaking:false}),
  composerScopeRef:ref({epoch:1}), isRecording:false, isTranscribing:false, roomCreated:false, confirmationComposer:{},
  sending:true, conversationTurns:[{id:'utterance-1',text:'Reflect this',streamId:'previous-stream'}], workerReady:['worker-1'],
  ttsPlayback:{status:'idle'}, legacyVoiceMessage:ref(undefined), desktopView:{viewId:'main'}, preferredModel:null,
  getAvatarManifest:no, currentAvatarStateRef:ref(null), diceMode:'normal', voiceRequests:ref(new Map()),
  handleSend:async (...args:any[])=>{directSends.push(args);return true;}, cancelVoiceReply:no,
  t:(key:string)=>key, toast:{error:no}, useEffect:(effect:()=>void)=>effect(),
  api:{ApiError,getWebSocketConnectionState:()=>({status:'connected'}),createChatFollowup:(request:any)=>{
    followupRequests.push(request);
    assert.equal(delivery.voiceRequests.current.get(1)?.id,'utterance-1','voice routing is registered before acceptance');
    return new Promise((_resolve,reject)=>{rejectInterrupt=reject;});
  }},
  setConversationTurns:(update:any)=>{delivery.conversationTurns=update(delivery.conversationTurns);},
  ttsGetPlaybackState:()=>({status:'idle'}),
};
vm.runInNewContext(deliveryCode,delivery);
vm.runInNewContext(deliveryCode,delivery);
assert.equal(followupRequests.length,1,'an in-flight utterance cannot be sent twice');
assert.equal(followupRequests[0].streamId,'previous-stream');
assert.equal(followupRequests[0].mode,'interrupt');
assert.equal(followupRequests[0].conversation_mode,true);
rejectInterrupt(new ApiError('chat_run_finished'));
await tick();
assert.equal(delivery.conversationTurns[0].streamId,undefined,'an already-ended stream safely falls back to ordinary send');
vm.runInNewContext(deliveryCode,delivery);
assert.equal(directSends.length,0,'wait for a busy chat before the ordinary send');
delivery.sending=false;
const submittedHead = delivery.conversationTurns;
vm.runInNewContext(deliveryCode,delivery);
await tick();
assert.deepEqual(directSends,[['Reflect this','conversation',undefined]]);
assert.equal(delivery.conversationTurns.length,0);
delivery.conversationTurns = submittedHead;
vm.runInNewContext(deliveryCode,delivery);
assert.equal(directSends.length,1,'a render with the previous queue head cannot resend an accepted utterance');
delivery.conversationTurns = [];
const deliveries: any[] = [];
delivery.api.deliverConversationWorker = (...args: any[]) => { deliveries.push(args); return true; };
delivery.crypto = crypto;
delivery.conversationRef.current.speaking = true;
vm.runInNewContext(deliveryCode,delivery);
assert.equal(deliveries.length,0);
delivery.conversationRef.current.speaking = false;
delivery.ttsPlayback = {status:'playing'};
vm.runInNewContext(deliveryCode,delivery);
assert.equal(deliveries.length,0,'wait for the previous reply to finish speaking');
delivery.ttsPlayback = {status:'idle'};
vm.runInNewContext(deliveryCode,delivery);
vm.runInNewContext(deliveryCode,delivery);
assert.equal(deliveries.length,1,'request one speaker response after the user yields');

const paragraphs = new LiveVoiceReply('paragraphs',context.createLiveSpeechPlayback,cleanText);
paragraphs.update({sequence:1,speech_text:'Тепло.'});
paragraphs.update({sequence:2,speech_text:'Тепло.\n\nЯсно. Остаток'});
await paragraphs.finish(95,'Тепло.\n\nЯсно. Остаток');
const paragraphAudio = playback.get('paragraphs')!;
assert.deepEqual(paragraphAudio.phrases,['Тепло.','Ясно.','Остаток']);
assert.equal(paragraphAudio.done!.parts.map(index=>paragraphAudio.phrases[index]).join(' '),cleanText(paragraphAudio.done!.text));

const chinese = new LiveVoiceReply('chinese',context.createLiveSpeechPlayback,cleanText);
for (const dots of ['…', '...']) {
  const id = 'tomsk' + dots;
  const reply = new LiveVoiceReply(id, context.createLiveSpeechPlayback, cleanText);
  const forecast = 'Вот что выдаёт по Томску:\n\n- **Температура:** около −11' + dots + '−12 °C, по ощущениям примерно −16 °C\n'
    + '- **Небо:** облачно, временами небольшой снег\n- **Ветер:** слабый, 0–5 км/ч\n'
    + '- **Влажность:** высокая, 87–88%\n- **Световой день:** восход 09:42, закат 16:42.\n\nКоротко: морозно.';
  for (let i = 1; i <= forecast.length; i++) reply.update({ sequence: i, speech_text: forecast.slice(0, i) });
  await reply.finish(97, forecast);
  const {phrases, done} = playback.get(id)!;
  assert.ok(phrases.some(p => p.includes('−11' + dots + '−12 °C')), 'the whole numeric range goes into one phrase');
  assert.ok(phrases.includes('Небо: облачно, временами небольшой снег.'), 'each list item can play independently');
  assert.equal(done!.parts.map(i => phrases[i]).join(' '), cleanText(forecast));
}
chinese.update({sequence:1,speech_text:'你好。'});
assert.deepEqual(playback.get('chinese')!.phrases,['你好。'],'full-width punctuation flushes without waiting for whitespace');
chinese.update({sequence:2,speech_text:'你好。再见！'});
await chinese.finish(96,'你好。再见！');
assert.deepEqual(playback.get('chinese')!.phrases,['你好。','再见！']);
assert.deepEqual(playback.get('chinese')!.done!.parts,[0,1]);

for(const cleanup of cleanups)cleanup();
console.log('PASS: actual ChatPage switching, background text, racing status/tokens, completion during status/history, late join, reconnect, regeneration, interrupted responses, scoped live voice and final-only audio');
