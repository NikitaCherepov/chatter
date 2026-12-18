import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const esbuild = require('../../desktop-app/node_modules/esbuild');
// Bundle the real runner, replacing only model/identity dependencies. No network or database.
const built = await esbuild.build({entryPoints:[new URL('../src/services/chat-runner.ts',import.meta.url).pathname.replace(/^\/(\w:)/,'$1')],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'model-stub',setup(build:any){
  build.onResolve({filter:/^\.\/(ai|chats|chat-rooms|prompts|chat-stream-recovery)\.js$/},(args:any)=>({path:args.path,namespace:'stub'}));
  build.onLoad({filter:/.*/,namespace:'stub'},(args:any)=>({contents:args.path==='./ai.js'?'export const sendMessageThroughAi=(...args)=>globalThis.sendAi(...args)':args.path==='./chats.js'?`
    export const getUserById = () => null;
    export const resolvePromptForChat = () => null;
    export const ownsPersonalChat = () => true;
    export const markConversationPlaybackInterrupted = (...args) => globalThis.markInterrupted(...args);
    export const appendChatMessage = () => 101;
    export const getMessageTokens = () => ({ token_count: 7 });
  `:args.path==='./chat-stream-recovery.js'?'export class ChatStreamCheckpoint { update() {} close() {} }'
    :args.path==='./chat-rooms.js'?'export const getChatAgentForResponse=()=>({source_prompt_id:1,name:"Bot"})':'export const getUserPromptImageBySelectedId=()=>null'}));
}}]});
const calls:any[] = [], events:any[] = [], logs:any[]=[];
const marked:any[] = [];
const context:any={module:{exports:{}},exports:{},require,AbortController,console:{log:()=>{},warn:()=>{},error:(...v:any[])=>logs.push(v)},
  setTimeout: () => ({ unref() {} }),
  markInterrupted:(userId:number, chatId:number, message:any, heardText:string) => {
    marked.push({userId, chatId, original:message, heardText});
    return {...message, usage:{...message.usage,conversation_interrupted:{heard_text:heardText}}};
  },
  sendAi:(_owner:any,prompt:any,_chat:any,options:any)=>new Promise((resolve,reject)=>{calls.push({prompt,options,resolve,reject});}),};
context.exports=context.module.exports;vm.createContext(context);vm.runInContext(built.outputFiles[0].text,context);
const {runChatSteps,getChatRunStatus,stopChatRun,enqueuePendingChatMessage}=context.module.exports;
const step={kind:'default',ownerUserId:1,initiatorUserId:1,prompt:'Test'};
const tick=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
const first=runChatSteps(12,[step],(e:any)=>events.push(e));
assert.equal(getChatRunStatus(12).active,true);assert.equal(getChatRunStatus(13).stream,null);
await calls[0].options.onStreamToken('Text');await calls[0].options.onReasoningStream('Reason');
const snapshot=getChatRunStatus(12).stream;assert.equal(snapshot.content,'Text');assert.equal(snapshot.reasoning_content,'Reason');assert.equal(snapshot.sequence,2);
const second=runChatSteps(12,[{...step,options:{regenerateMessageId:70}}],(e:any)=>events.push(e));
assert.equal(calls.length,1,'queued run must not replace current buffer');
calls[0].resolve({message_id:70});await first;await tick();
const replacement=getChatRunStatus(12).stream;
assert.notEqual(replacement.stream_id,snapshot.stream_id);assert.equal(replacement.content,'');assert.equal(replacement.regenerate_message_id,70);
await calls[1].options.onStreamToken('New');assert.equal(snapshot.content,'Text');
calls[1].resolve({message_id:70});await second;await tick();
assert.equal(getChatRunStatus(12).active,false);assert.equal(getChatRunStatus(12).stream,null);
const failed=runChatSteps(13,[step],(e:any)=>events.push(e));calls[2].reject(new Error('Test failure'));await failed;await tick();
assert.equal(getChatRunStatus(13).stream,null);assert.equal(getChatRunStatus(13).active,false);
const aborted=runChatSteps(14,[step],(e:any)=>events.push(e));await calls[3].options.onStreamToken('Partial');assert.equal(stopChatRun(14),true);
assert.equal(calls[3].options.externalAbortSignal.aborted,true);calls[3].resolve({aborted:true,message_id:90});await aborted;await tick();assert.equal(getChatRunStatus(14).stream,null);
assert.ok(events.some((e:any)=>e.type==='chat_agent_token'&&e.sequence===1&&e.stream_id));
const interrupted = runChatSteps(15, [step], (event:any) => events.push(event));
stopChatRun(15);
calls[4].resolve({aborted:true,message_id:91});
await interrupted;
const pendingReport = { worker_id:'worker', status:'completed', report:'Finished' };
const consumed:any[] = [];
const reportOptions = {
  conversationMode:true, isVoice:true, skipUserHistory:true, countAsUserMessage:false,
  getConversationReports:() => [pendingReport],
  onConversationReportsConsumed:(reports:any[]) => consumed.push(...reports),
};
const resultStep = { kind:'worker-result', ownerUserId:1, initiatorUserId:1, options:reportOptions };
const abortedReport = runChatSteps(15, [resultStep], (event:any) => events.push(event));
stopChatRun(15);
assert.equal(calls[5].options.conversationReports[0], pendingReport);
assert.ok(!calls[5].prompt.includes(pendingReport.report), 'report is private model context');
calls[5].resolve({aborted:true,message_id:92});
await abortedReport;
assert.deepEqual(consumed, [], 'an interrupted generation leaves the report pending');
const deliveredReport = runChatSteps(15, [resultStep], (event:any) => events.push(event));
assert.equal(calls[6].options.skipUserHistory,true);
calls[6].resolve({message_id:101,reply_text:'Speaker reply'});
await deliveredReport;
assert.deepEqual(consumed, [pendingReport]);
assert.equal(events.filter(e => e.type==='chat_agent_done' && e.conversation_worker_result && e.result.reply_text==='Speaker reply').length,1);
const followup = runChatSteps(15, [{...step,options:{...reportOptions,skipUserHistory:false}}], (event:any) => events.push(event));
assert.equal(calls[7].prompt,step.prompt);
assert.equal(calls[7].options.conversationReports[0],pendingReport);
calls[7].resolve({message_id:102});
await followup;

const emitPlayback=(event:any)=>events.push(event);
const voiceStep={...step,options:{conversationMode:true,isVoice:true,clientViewId:'speech-view'}};
const activeSpeech=runChatSteps(16,[voiceStep],emitPlayback);
const speaking=calls.at(-1);
await speaking.options.onStreamToken('**Heard this.** Unplayed text.');
const activeStream=getChatRunStatus(16).stream.stream_id;
enqueuePendingChatMessage(16,{
  ...voiceStep,
  options:{...voiceStep.options,conversationPlayback:{stream_id:activeStream,heard_text:'Heard this.'}},
},emitPlayback,'interrupt-request',activeStream,'now');
assert.equal(speaking.options.finishEarlySignal.reason.heard_text,'Heard this.');
speaking.resolve({aborted:true,message_id:105});
await activeSpeech;
await tick();
assert.equal(calls.at(-1).options.conversationPlayback.heard_text,'Heard this.');
calls.at(-1).resolve({message_id:106});
await tick();

const completedSpeech=runChatSteps(17,[voiceStep],emitPlayback);
const completedStream=getChatRunStatus(17).stream.stream_id;
const original={id:107,variant_index:2,content:'Heard. Still queued.'};
calls.at(-1).resolve({message_id:107,variant_index:2,final_reply_text:original.content,message_variants:[original]});
await completedSpeech;
for (const [viewId, heard] of [['other-view','Heard.'],['speech-view','Unrelated text.'],['speech-view','Heard.']]) {
  const replacement=runChatSteps(17,[{
    ...voiceStep,
    options:{...voiceStep.options,clientViewId:viewId,conversationPlayback:{stream_id:completedStream,heard_text:heard}},
  }],emitPlayback);
  assert.equal(calls.at(-1).options.conversationPlayback?.heard_text,viewId === 'speech-view' && heard === 'Heard.' ? heard : undefined);
  calls.at(-1).resolve({message_id:108});
  await replacement;
}
assert.deepEqual(marked,[{userId:1,chatId:17,original,heardText:'Heard.'}]);
const interruptedMessage=events.find(event=>event.type==='chat_conversation_playback_interrupted')?.message;
assert.equal(interruptedMessage.content,original.content);
assert.equal(interruptedMessage.usage.conversation_interrupted.heard_text,'Heard.');
const detachedParent = runChatSteps(18, [step], emitPlayback);
const traceCallback = calls.at(-1).options.onBackgroundSubagentTrace;
const traceBase = { tool_call_id:'same-task-first', subagent_id:'background-1', task:'Identical task' };
traceCallback({ trace:{ ...traceBase, background_status:'running' } });
traceCallback({ trace:{ ...traceBase, tool_call_id:'same-task-second', subagent_id:'background-2', background_status:'running' } });
assert.deepEqual(getChatRunStatus(18).stream.subagents.map((trace:any)=>trace.tool_call_id).join(','),
  'same-task-first,same-task-second');
calls.at(-1).resolve({message_id:109});
await detachedParent;
traceCallback({ message_id:109, variant_index:0, trace:{ ...traceBase, background_status:'completed' } });
const lateTrace = events.filter(event=>event.type==='chat_subagent_trace').at(-1);
assert.equal(lateTrace.message_id,109);
assert.equal(lateTrace.stream_id,undefined);
assert.equal(lateTrace.trace.tool_call_id,'same-task-first');
console.log('PASS: actual runner status, text/reasoning, queue isolation, regeneration, completion/error/abort cleanup');
