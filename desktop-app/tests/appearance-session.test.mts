import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), ts = require('typescript');
const { appearanceMessageInfo } = require('../src/renderer/lib/appearance-message-info.ts');
const { parseAppearanceShellAction: parse, canRunAppearanceAction: allowed } = require('../src/main/appearance-shell-types.ts');
const compile = (text: string) => ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
let api: any, activated = false;
const events = new Map(), sent: any[] = [];
vm.runInNewContext(compile(fs.readFileSync(new URL('../src/main/appearance-shell-preload.ts', import.meta.url), 'utf8')), {
  exports: {}, URL, URLSearchParams, setTimeout, clearTimeout,
  require: () => ({ contextBridge: { exposeInMainWorld: (_: string, value: any) => { api = value; } },
    ipcRenderer: { on: (name: string, handler: any) => events.set(name, handler), send: (...args: any[]) => sent.push(args) } }),
  navigator: { userActivation: { get isActive() { return activated; } } }, window: { addEventListener() {} }, console,
});
const state = { activeChatId: 2, messages: [], canSend: true,
  models: { items: [{ id: 'model-a' }], loading: false, busy: false,
    reasoning:{selectedLevel:null,options:[{value:null,label:'Automatic'},{value:'low',label:'Low'},{value:'high',label:'High'},{value:'none',label:'Off',disabled:true}]} },
  voice: { status: 'idle', canStart: true } };
const update = (next = state) => events.get('appearance-shell:state')({}, next);
update(); assert.equal(api.selectModel('model-a'), false); assert.equal(api.startVoiceRecording(), false);
assert.equal(api.selectReasoning('high'),false);
const callable = { ...state, voice: { ...state.voice, call: { status: 'idle', canStart: true, muted: false } } };
update(callable);
assert.equal(api.startVoiceCall(), false, 'calls require a user gesture');
activated = true;
assert.equal(api.selectReasoning('unsupported'),false);assert.equal(api.selectReasoning('none'),false);
assert.equal(api.selectReasoning('high'),true);assert.equal(allowed(state,parse(sent.at(-1)[1])),true);
assert.equal(api.selectReasoning(null),true);assert.equal(parse(sent.at(-1)[1]).level,null);
assert.equal(parse({type:'selectReasoning',level:'auto'}),null);
assert.equal(parse({type:'selectReasoning',level:['high']}),null);
assert.equal(allowed({...state,models:{...state.models,busy:true}},{type:'selectReasoning',level:'high'}),false);
assert.equal(allowed(state,{type:'selectReasoning',level:'none'}),false);
assert.equal(api.selectModel('unknown'), false); assert.equal(api.selectModel('model-a'), true);
assert.equal(allowed(state, parse(sent.at(-1)[1])), true);
assert.equal(api.selectModel(null), true); assert.equal(parse(sent.at(-1)[1]).id, null);
const scoped = {...state,models:{...state.models,inherited:false,reasoning:{...state.models.reasoning,inherited:false}}};
update(scoped);
assert.equal(api.resetModel(),true);
assert.equal(allowed(scoped,parse(sent.at(-1)[1])),true);
assert.equal(allowed({...scoped,activeChatId:3},parse(sent.at(-1)[1])),false);
assert.equal(api.resetReasoning(),true);
assert.equal(parse(sent.at(-1)[1]).inherit,true);
update(callable);
assert.equal(parse({ type: 'selectModel', id: 123 }), null);
assert.equal(parse({ type: 'voiceAction', chatId: 2, action: 'execute' }), null);
assert.equal(parse({ type: 'voiceAction', chatId: 2, action: ['startCall'] }), null);
assert.equal(api.startVoiceCall(), true);
const start = parse(sent.at(-1)[1]);
assert.equal(allowed(callable, start), true);
assert.equal(allowed({ ...callable, activeChatId: 3 }, start), false);
assert.equal(allowed(state, start), false);
const active = { ...state, voice: { status: 'idle', canStart: false, call: { status: 'listening', muted: false, canStart: false } } };
update(active);
assert.equal(api.startVoiceCall(), false);
assert.equal(api.startVoiceRecording(), false);
assert.equal(api.cancelVoiceRecording(), false);
assert.equal(api.setVoiceCallMuted(false), false);
assert.equal(api.setVoiceCallMuted(true), true);
assert.equal(allowed(active, parse(sent.at(-1)[1])), true);
assert.equal(api.endVoiceCall(), true);
assert.equal(allowed(active, parse(sent.at(-1)[1])), true);
update();
assert.equal(api.startVoiceRecording(), true); assert.equal(allowed(state, parse(sent.at(-1)[1])), true);
assert.equal(allowed({ ...state, activeChatId: 3 }, parse(sent.at(-1)[1])), false);
assert.equal(api.stopVoiceRecording(), false); assert.equal(api.cancelVoiceRecording(), false);
update({ ...state, voice: { status: 'requesting', canStart: false } });
assert.equal(api.cancelVoiceRecording(), true); assert.equal(api.startVoiceRecording(), false);
update({ ...state, voice: { status: 'recording', canStart: false } });
assert.equal(api.stopVoiceRecording(), true); assert.equal(allowed({ ...state, voice: { status: 'recording' } }, parse(sent.at(-1)[1])), true);
update({ ...state, voice: { status: 'transcribing', canStart: false }, models: { ...state.models, busy: true } });
assert.equal(api.cancelVoiceRecording(), true); assert.equal(api.stopVoiceRecording(), false); assert.equal(api.selectModel(null), false);
assert.equal(allowed({ ...state, models: { ...state.models, busy: true } }, { type: 'selectModel', id: 'model-a' }), false);
assert.equal(allowed({ ...state, models: undefined }, { type: 'selectModel', id: null }), false);

const message: any = { role: 'assistant', token_count: 71, model_name: 'Model A', provider_name: 'Provider A',
  usage: { aggregate: { prompt_tokens: 100, completion_tokens: 35, total_tokens: 135, cache_hit_tokens: 90, cache_miss_tokens: 10, reasoning_tokens: 4 },
    perf: { first_token_latency_ms: 180, generation_ms: 700, total_ms: 1700, tokens_per_second: 50 } }, secret: 'do not expose' };
const info = appearanceMessageInfo(message);
assert.equal(info.tokenCount, 35); assert.equal(info.tokenCountSource, 'provider'); assert.equal(info.usage?.cacheHitTokens, 90);
assert.equal(info.performance?.totalMs, 1700); assert.equal(info.performance?.generationMs, 700); assert.equal('secret' in info, false);
assert.equal(appearanceMessageInfo({ ...message, usage: null }).tokenCount, 71);
assert.equal(appearanceMessageInfo({ ...message, usage: null }).tokenCountSource, 'estimate');
assert.equal(appearanceMessageInfo({ role: 'user' } as any).tokenCount, null);
console.log('PASS: model/voice genuine gestures, allowlists and states, stale-chat rejection, public message metadata and provider-vs-estimate token semantics');

const page = ['useChatVoice.ts', 'use-chat-models.ts']
  .map(file => fs.readFileSync(new URL('../src/renderer/lib/' + file, import.meta.url), 'utf8')).join('\n');
const between = (start: string, end: string) => page.slice(page.indexOf(start), page.indexOf(end, page.indexOf(start)));
const voiceSource = between('  const cancelVoiceStream =', '  const toggleRecording =');
function voiceFixture({ permission, recognition = async () => 'recognized words' }: { permission?: () => Promise<any>; recognition?: () => Promise<string> } = {}) {
  const result: any = { input: 'existing', transcript: null, recording: false, transcribing: false, requesting: false, error: null, tracksStopped: 0, instances: [] };
  const manualVoiceRef = { current: { id: 0, pending: false } }, composerScopeRef = { current: { epoch: 1 } };
  const busy = { current: { isRecording: false, isTranscribing: false, voiceRequesting: false, sending: false } };
  const stream = { getTracks: () => [{ stop: () => { result.tracksStopped++; } }] };
  class Recorder {
    state = 'inactive'; mimeType = 'audio/webm'; onstop: any; ondataavailable: any; onerror: any; completion: Promise<void> = Promise.resolve();
    constructor() { result.instances.push(this); }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['audio']) }); this.completion = Promise.resolve(this.onstop?.()); }
  }
  const context: any = { voiceStreamRef: { current: undefined },
    conversationRef: { current: undefined }, cancelVoiceReply() {}, prewarmSpeechRecognition() {}, desktopView: { viewId: 'main' },
    setVoicePartial: (text: string) => { result.partial = text; },
    startStreamingDictation(_language: string, show: (text: string) => void) {
      result.showPartial = show;
      return { push() {}, cancel() { result.previewStopped = true; },
        async finish() { result.previewStopped = true; return result.streamResult ?? null; } };
    },
    Blob, MediaRecorder: Recorder, console,
    navigator: { mediaDevices: { getUserMedia: permission ?? (async () => stream) } },
    useCallback: (fn: any) => fn, useEffect() {}, composerScope: 'scope', manualVoiceRef, composerScopeRef,
    composerMountedRef: { current: true }, recordingStreamRef: { current: null }, mediaRecorderRef: { current: null },
    speechRecorderRef: { current: null }, wakeVoiceSessionRef: { current: 0 }, isVoiceInputRef: { current: false }, voiceBusyRef: busy,
    setVoiceRequesting: (value: boolean) => { result.requesting = value; busy.current.voiceRequesting = value; },
    setIsRecording: (value: boolean) => { result.recording = value; busy.current.isRecording = value; },
    setIsTranscribing: (value: boolean) => { result.transcribing = value; busy.current.isTranscribing = value; },
    setVoiceError: (value: any) => { result.error = value; }, setVoiceTranscript: (value: any) => { result.transcript = value; },
    setInput: (update: any) => { result.input = update(result.input); },
    transcribeRecordedAudio: recognition, getSpeechRecognitionLanguage: () => 'en',
    toast: { error() {} }, t: (key: string) => key,
  };
  vm.runInNewContext(compile(voiceSource + '\nglobalThis.controls={start:startRecording,stop:stopRecording,cancel:cancelRecording};'), context);
  return { ...context.controls, result, scope: composerScopeRef, session: manualVoiceRef, stream };
}
const native = voiceFixture(); await native.start(); assert.equal(native.result.recording, true);
await native.start(); assert.equal(native.result.instances.length, 1, 'double start cannot open a second stream');
native.result.showPartial('provisional');
assert.equal(native.result.partial, 'provisional'); assert.equal(native.result.input, 'existing');
native.stop(); await native.result.instances[0].completion;
assert.equal(native.result.partial, ''); assert.equal(native.result.previewStopped, true);
assert.equal(native.result.input, 'existing recognized words'); assert.equal(native.result.transcript, null); assert.equal(native.result.tracksStopped, 1);
const theme = voiceFixture(); await theme.start('theme'); theme.stop(); await theme.result.instances[0].completion;
assert.equal(theme.result.input, 'existing'); assert.equal(theme.result.transcript.text, 'recognized words'); assert.equal(theme.result.transcribing, false);
const streamed = voiceFixture({ recognition: async () => { throw new Error('unexpected complete recording pass'); } });
await streamed.start(); streamed.result.streamResult = 'settled prefix and final words';
streamed.stop(); await streamed.result.instances[0].completion;
assert.equal(streamed.result.input, 'existing settled prefix and final words');
assert.equal(streamed.result.error, null);
const canceled = voiceFixture(); await canceled.start('theme'); canceled.cancel();
canceled.result.showPartial('late preview'); assert.equal(canceled.result.partial, '');
assert.equal(canceled.result.tracksStopped, 1); assert.equal(canceled.result.transcript, null); assert.equal(canceled.result.recording, false);
let finishPermission!: (stream: any) => void;
const pending = voiceFixture({ permission: () => new Promise(resolve => { finishPermission = resolve; }) });
const opening = pending.start('theme'); assert.equal(pending.result.requesting, true); pending.cancel(); finishPermission(pending.stream); await opening;
assert.equal(pending.result.instances.length, 0); assert.equal(pending.result.tracksStopped, 1); assert.equal(pending.result.requesting, false);
let finishText!: (text: string) => void;
const late = voiceFixture({ recognition: () => new Promise(resolve => { finishText = resolve; }) });
await late.start('theme'); late.stop();
while (!finishText) await new Promise(resolve => setTimeout(resolve, 0));
late.scope.current.epoch++; late.cancel(); finishText('stale transcript'); await late.result.instances[0].completion;
assert.equal(late.result.transcript, null); assert.equal(late.result.input, 'existing');
const denied = voiceFixture({ permission: async () => { throw new Error('denied fixture'); } }); await denied.start('theme');
assert.equal(denied.result.error, 'chat.toasts.microphoneDenied'); assert.equal(denied.result.requesting, false);
console.log('PASS: shared native/theme recording lifecycle, one microphone stream, existing transcription service, no automatic send, cancellation, late permission/result isolation and permission errors');

// Exercise the actual catalogue and per-pane handlers with an isolated account.
const account = { current: true }, changes: any[] = [], notices: string[] = [];
const data = { preferred_model: 'model-a', reasoning_level: 'high', chat_preferences: {},
  models: [{ id: 'model-a', context_length: 16000, reasoning_levels: ['low','high'] }] };
let snapshot: any = data, failure = false;
const modelEnv: any = {
  exports: {}, useCallback: (fn: any) => fn, useMemo: (fn: any) => fn(), useEffect() {},
  useRef: (current: any) => ({current}), useState: (initial: any) => [initial, (value: any) => {
    if (typeof value === 'function') snapshot = value(snapshot);
  }],
  useTranslation: () => ({t: (key:string) => key}),
  toast: {info:(key:string) => notices.push(key), error:(key:string) => notices.push(key)},
  api: {
    setChatModel: async (id:number, field:string, value:any) => {
      changes.push([id, field, value]);
      if (failure) throw Error('rejected');
      const preferences = {...snapshot.chat_preferences[id]};
      if (value === undefined) delete preferences[field]; else preferences[field] = value;
      return {chat_id:id, preferences};
    },
    setPreferredModel: async (id:any) => ({preferred_model:id}),
  },
};
vm.runInNewContext(compile(between('type Catalog =', '/** Both atoms')), modelEnv);
const catalog = modelEnv.exports.useModelCatalog('server', true, account);
const pane = (id:number|'account') => modelEnv.exports.useChatModels({...catalog, data:snapshot, loading:false, limit:64000},id).controls;
assert.equal(pane(2).inherited,true);
await pane(2).selectPreferredModel('unknown'); await pane(2).selectReasoningLevel('none');
assert.equal(changes.length,0);
const write = pane(2).selectPreferredModel(null);
await pane(2).selectReasoningLevel('high');
await write; assert.equal(changes.length,1,'model and reasoning writes are serialized per chat');
assert.equal(pane(2).preferredModel,null); assert.equal(pane(2).inherited,false);
assert.equal(pane(3).preferredModel,'model-a');
await pane(2).selectReasoningLevel(null);
assert.equal(pane(2).reasoningLevel,null); assert.equal(pane(3).reasoningLevel,'high');
await pane(2).selectPreferredModel(); assert.equal(pane(2).preferredModel,'model-a');
await pane(2).selectReasoningLevel(); assert.equal(pane(2).reasoningLevel,'high');
await pane(3).selectPreferredModel('model-a'); assert.equal(notices.at(-1),'chat.toasts.modelContextLimited');
await pane('account').selectPreferredModel(null);
assert.equal(pane(2).preferredModel,null); assert.equal(pane(3).preferredModel,'model-a');
failure=true; await pane(3).selectReasoningLevel('low');
assert.equal(pane(3).reasoningLevel,'high');assert.equal(notices.at(-1),'chat.toasts.reasoningChangeFailed');
await pane(3).selectPreferredModel(null);assert.equal(pane(3).preferredModel,'model-a');
failure=false; const stale=pane(3).selectPreferredModel(null);account.current=false;await stale;
assert.equal(pane(3).preferredModel,'model-a','late response after account teardown');
console.log('PASS: independent panes, explicit Auto, reset, scope, capability checks and failure recovery');
