import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), ts = require('typescript');
const deferred = () => { let resolve: any; const promise = new Promise<any>(done => { resolve = done; }); return { promise, resolve }; };
const flush = async () => { await new Promise(resolve => setImmediate(resolve)); };
const sources: any[] = [], contexts: any[] = [];
let amplitude = 0.25;
const intervals = new Map<number, () => void>();
let intervalId = 0;
let decoding: ReturnType<typeof deferred> | undefined;
class TestAudioContext {
  state = 'running'; currentTime = 0; destination = {};
  constructor() { contexts.push(this); }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  decodeAudioData() { return decoding?.promise ?? Promise.resolve({ duration: 1 }); }
  createBuffer(_channels: number, length: number, rate: number) { return { duration: length / rate, getChannelData: () => new Float32Array(length) }; }
  createBufferSource() {
    const node: any = { disconnect() {}, connect() {}, start() { node.started = true; }, stop() { queueMicrotask(() => node.onended?.()); } };
    sources.push(node); return node;
  }
  createAnalyser() { return { disconnect() {}, fftSize: 0, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(amplitude) }; }
  createGain() { return { disconnect() {}, connect() {}, gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} } }; }
}
const timers = {
  setTimeout: (fn: any) => { queueMicrotask(fn); return 1; },
  setInterval: (fn: () => void) => { intervals.set(++intervalId, fn); return intervalId; },
  clearInterval: (id: number) => intervals.delete(id),
};
const audioExports: any = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/renderer/lib/audioManager.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText,
  { exports: audioExports, window: { AudioContext: TestAudioContext }, ...timers });
const generated: any[] = [], remote: any[] = [], nativeEngines: string[] = [], liveSaves: any[] = [], fetchedAudio: string[] = [];
const localRemainder: {bytes: Uint8Array; sampleRate: number}[] = [];
let parallelCapacity = Promise.resolve(true);
let requestScope = 'server-a/account-a';
let apiBase = 'https://server-a.invalid';
const rendererLocale = { t: (key: string) => key, language: 'en' };
let finishResponse: Promise<unknown> | undefined;
let settings = { modelId: 'piper', voiceId: 'test', volume: 1 };
const speech: any = { getVoices: () => [], addEventListener() {}, cancel() { speech.cancels = (speech.cancels ?? 0) + 1; },
  pause() { speech.paused = true; }, resume() { speech.paused = false; }, speak(utterance: any) { speech.utterance = utterance; utterance.onstart?.(); } };
const exports: any = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/renderer/lib/tts.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, {
  exports, console, crypto, ArrayBuffer, ReadableStream, AbortController, ...timers, speechSynthesis: speech, SpeechSynthesisUtterance: class { constructor(public text: string) {} },
  localStorage: { getItem: () => JSON.stringify(settings), setItem: (_key: string, value: string) => { settings = JSON.parse(value); } }, Event,
  window: { dispatchEvent() {}, electronAPI: { localVoicePackageStatus: async () => ({ installed: true }), allowParallelSpeech: () => parallelCapacity, localSpeechStop: async () => {}, localSpeechPull: (engine: string, _id: string, start?: object) => { if (!start) return Promise.resolve(localRemainder.shift() ?? null); nativeEngines.push(engine); const request = deferred(); generated.push(request); return request.promise; } } },
  require: (name: string) => name === './storage-identity' ? { accountScope: () => apiBase } : name.endsWith('/local-speech-catalog') ? require('../src/main/local-speech-catalog.ts') : name.includes('audioManager') ? audioExports : name.includes('i18n') ? { __esModule: true, default: rendererLocale }
    : { get API_BASE() { return apiBase; }, captureDesktopRequestScope: () => { const captured = requestScope; const base = apiBase; return () => requestScope === captured && apiBase === base; }, fetchTtsProviders: async () => ({ providers: [
      { id:'future', name:'Future', streamedAudio:true, voices:[{id:'alt',name:'Alt',language:'de'}] },
      { id:'legacy', name:'Legacy', voices:[{id:'alt',name:'Alt',language:'de'}] },
    ] }), streamServerTts: async function* (body: object, _scope?: unknown, options?: {onOpen?: () => void; signal?: AbortSignal}) {
      const request = deferred(); remote.push({ ...request, body, options });
      const result = await request.promise;
      options?.onOpen?.();
      if (result.block) yield result.block;
      return result.done ? await result.done : result.audio;
    }, finishServerTtsStream: async (id: string, messageId: number, text: string, parts: number[], messageContent?: string) => {
      liveSaves.push({ id, messageId, text, parts: Array.from(parts), ...(messageContent === undefined ? {} : {messageContent}) });
      if (finishResponse) return finishResponse;
      return {url:'/live.mp3', source_text:text, tts_type:'cartesia', voice_id:'test'};
    }, fetchAudioBuffer: async (url: string) => { fetchedAudio.push(url); return new ArrayBuffer(1); } },
});
const state = () => JSON.parse(JSON.stringify(exports.ttsGetPlaybackState()));
const measured: (number | null)[] = [];
const unsubscribeLevel = exports.ttsSubscribePlaybackLevel(() => measured.push(exports.ttsGetPlaybackLevel(1)));
exports.ttsSpeak(1, 'First'); await flush();
assert.deepEqual(state(), { messageId: 1, status: 'loading' });
assert.equal(exports.ttsGetPlaybackLevel(1), null);
assert.equal(intervals.size, 0);
await exports.ttsPause();
assert.equal(state().status, 'paused');
generated[0].resolve({bytes: new Uint8Array(2), sampleRate: 22050}); await flush();
assert.equal(contexts[0].state, 'suspended', 'pause during generation is retained when audio becomes ready');
assert.equal(state().status, 'paused');
const firstSource = sources.at(-1);
await exports.ttsResume();
assert.equal(contexts[0].state, 'running'); assert.equal(state().status, 'playing');
assert.equal(intervals.size, 1);
intervals.forEach(sample => sample());
assert.equal(exports.ttsGetPlaybackLevel(1), 0.25);
assert.equal(exports.ttsGetPlaybackLevel(2), null);
amplitude = 0.5;
intervals.forEach(sample => sample());
assert.deepEqual(measured.slice(-2), [0.25, 0.5]);
await exports.ttsPause();
assert.equal(exports.ttsGetPlaybackLevel(1), null);
assert.equal(intervals.size, 0);
await exports.ttsResume();
assert.equal(sources.at(-1), firstSource, 'resume keeps the same audio source and playback position');
assert.equal(generated.length, 1, 'resume does not regenerate audio');
firstSource.onended(); await flush(); assert.equal(state().status, 'idle');
assert.equal(exports.ttsGetPlaybackLevel(1), null);
assert.equal(intervals.size, 0);

settings = { ...settings, modelId: 'kitten-nano' };
exports.ttsSpeak(2, 'Cancelled'); await flush(); await exports.ttsStop();
const count = sources.length;
generated[1].resolve({bytes: new Uint8Array(2), sampleRate: 22050}); await flush();
assert.equal(sources.length, count, 'a cancelled generation cannot start later');
assert.deepEqual(nativeEngines, ['piper', 'kitten-nano']);
assert.equal(state().status, 'idle');
decoding = deferred();
settings = { ...settings, modelId: 'cartesia' };
exports.ttsSpeak(3, 'Decode', {url:'/decode.mp3'}); await flush();
await exports.ttsStop(); decoding.resolve({ duration: 1 }); await flush(); decoding = undefined;
assert.equal(sources.length, count, 'stop during audio decoding also invalidates playback');

settings = { ...settings, modelId: 'builtin' };
exports.ttsSpeak(4, 'Builtin'); assert.equal(state().status, 'playing');
assert.equal(exports.ttsGetPlaybackLevel(4), null, 'system voice has no accessible PCM');
assert.equal(intervals.size, 0);
unsubscribeLevel();
await exports.ttsPause(); assert.equal(speech.paused, true);
await exports.ttsResume(); assert.equal(speech.paused, false);
const oldUtterance = speech.utterance;
await exports.ttsStop(); exports.ttsSpeak(4, 'Replacement');
oldUtterance.onend(); assert.equal(state().status, 'playing', 'old completion cannot clear replacement speech');
await exports.ttsStop();

settings = { ...settings, modelId: 'cartesia' };
exports.ttsSpeak(5, 'Remote'); await flush();
await exports.ttsPause(); remote[0].resolve({ audio: {url:'/test.mp3',tts_type:'cartesia',voice_id:'test'} }); await flush();
assert.equal(state().status, 'paused'); assert.equal(contexts[0].state, 'suspended');
await exports.ttsResume(); assert.equal(remote.length, 1); assert.equal(state().status, 'playing');
await exports.ttsStop(); assert.equal(state().status, 'idle');
const savedAudio = {url:'/saved.mp3',tts_type:'cartesia',voice_id:'old',source_text:'Saved'};
exports.ttsSpeak(6, 'Saved', savedAudio); await flush();
assert.equal(remote.length,1,'ordinary playback reuses a saved take');
await exports.ttsStop();
let replacement:any;
exports.ttsSpeak(6, 'Saved', savedAudio, (_id:number,audio:any)=>{replacement=audio;},{regenerate:true});await flush();
assert.equal(remote.length,2,'regeneration explicitly bypasses the saved audio');
assert.equal(replacement,undefined,'the saved take is retained while generating');
assert.equal(remote[1].body.provider, 'cartesia');
assert.equal(remote[1].body.regenerate, true);
assert.equal(remote[1].body.message_id, 6);
const completed = deferred();
const sourceCount = sources.length;
remote[1].resolve({block:{bytes:new Uint8Array(2),sampleRate:24000}, done:completed.promise});await flush();
assert.equal(sources.length,sourceCount+1,'streamed audio starts before the saved take is available');
assert.equal(state().status,'playing');
assert.equal(replacement,undefined);
completed.resolve({url:'/replacement.mp3',tts_type:'cartesia',voice_id:'new',source_text:'Saved'});await flush();
assert.equal(replacement.url,'/replacement.mp3');assert.equal(replacement.source_text,'Saved');
assert.equal(savedAudio.url,'/saved.mp3','regeneration does not mutate the existing record');
await exports.ttsStop();
let failed=false;
exports.ttsSpeak(6, 'Saved', savedAudio, ()=>{throw Error('must not replace on failure')},{regenerate:true,onError:()=>{failed=true;}});await flush();
remote[2].resolve(Promise.reject(new Error('provider unavailable')));await flush();
assert.equal(failed,true);assert.equal(savedAudio.url,'/saved.mp3');assert.equal(state().status,'idle');
const manualDone = deferred();
let savedWhileStopped:any;
exports.ttsSpeak(7,'Keep this take.',null,(_id:number,audio:any) => { savedWhileStopped=audio; });
await flush();
remote[3].resolve({block:{bytes:new Uint8Array(2),sampleRate:24000},done:manualDone.promise});
await flush();
await exports.ttsStop();
manualDone.resolve({url:'/stopped.mp3',tts_type:'cartesia',voice_id:'test'});
await flush();
assert.equal(savedWhileStopped.url,'/stopped.mp3');
assert.equal(state().status,'idle');

const live = exports.createLiveSpeechPlayback('live-fixture');
assert.equal(live.enqueue('  '),-1);
assert.equal(live.enqueue('First.'),0);
assert.equal(live.enqueue('Hidden draft.'),1);
assert.equal(live.enqueue('Second.'),2);
await flush();
assert.equal(remote[4].body.live_id,'live-fixture');
assert.equal(remote[4].body.part,0);
const liveDone = deferred();
remote[4].resolve({block:{bytes:new Uint8Array(2),sampleRate:24000}, done:liveDone.promise});
await flush();
const audioSaved = live.finish(8,'**First.** Second.',[0,2]);
assert.equal(state().messageId,8);
// A manual click while live playback owns this message stops it without another request.
exports.ttsSpeak(8,'First. Second.');
assert.equal(state().status,'idle');
liveDone.resolve(undefined);
await flush();
assert.equal(remote[5].body.part,1);
remote[5].resolve({});
await flush();
assert.equal(remote[6].body.part,2);
remote[6].resolve({});
assert.equal((await audioSaved).url,'/live.mp3');
assert.deepEqual(liveSaves,[{id:'live-fixture',messageId:8,text:'First. Second.',parts:[0,2]}]);
assert.equal(remote.length,7,'manual toggle and mute cannot start duplicate Cartesia synthesis');

settings={ ...settings, modelId:'builtin' };
const builtinLive=exports.createLiveSpeechPlayback('builtin-live');
builtinLive.enqueue('First.'); builtinLive.enqueue('Second.');
await flush();
assert.equal(speech.utterance.text,'First.');
speech.utterance.onend(); await flush();
assert.equal(builtinLive.getPlayedText(), 'First.');
assert.equal(speech.utterance.text,'Second.');
const builtinDone=builtinLive.finish(9,'First. Second.',[0,1]);
speech.utterance.onend();
assert.equal(await builtinDone,undefined);
assert.equal(state().status,'idle');

const heldBuiltin = exports.createLiveSpeechPlayback('hold-builtin');
const previousUtterance = speech.utterance;
heldBuiltin.hold();
heldBuiltin.enqueue('Held before starting.');
const heldBuiltinDone = heldBuiltin.finish(25, 'Held before starting.', [0]);
await flush();
assert.equal(speech.utterance, previousUtterance);
heldBuiltin.resume();
await flush();
assert.equal(speech.utterance.text, 'Held before starting.');
heldBuiltin.hold();
assert.equal(speech.paused, true);
assert.equal(heldBuiltin.getPlayedText(), '');
heldBuiltin.stop();
await heldBuiltinDone;
assert.equal(speech.paused, false, 'a stop releases the browser synthesizer pause');
assert.equal(heldBuiltin.getPlayedText(), '');

settings={ ...settings, modelId:'piper' };
const localLive=exports.createLiveSpeechPlayback('native-live');
localLive.enqueue('First.'); localLive.enqueue('Second.');
await flush();
const liveIndex=generated.length-1;
generated[liveIndex].resolve({bytes:new Uint8Array(2),sampleRate:22050});
await flush();
assert.equal(generated.length,liveIndex+2,'next native phrase is requested before previous PCM finishes playing');
const firstLiveSource=sources.at(-1);
firstLiveSource.onended(); await flush();
const localDone=localLive.finish(10,'First. Second.',[0,1]);
generated[liveIndex+1].resolve({bytes:new Uint8Array(2),sampleRate:22050});
await flush(); sources.at(-1).onended();
assert.equal(await localDone,undefined);
assert.equal(state().status,'idle');

assert.equal(exports.isServerSpeechModel('cartesia'),true);
assert.equal(exports.isServerSpeechModel('future'),false);
await exports.fetchRemoteTtsProviders();
assert.equal(exports.isServerSpeechModel('future'),true);
assert.equal(exports.isServerSpeechModel('legacy'),false);
settings={ ...settings, modelId:'future',voiceId:'alt' };
exports.ttsSpeak(11,'Hallo.');
await flush();
assert.equal(remote[7].body.provider,'future');
assert.equal(remote[7].body.language,'de');
remote[7].resolve({});
await flush();
assert.equal(state().status,'idle');

const binding=deferred();
finishResponse=binding.promise;
const joining=exports.createLiveSpeechPlayback('joining');
joining.enqueue('Hallo.');
const joinIndex=remote.length;
await flush();
remote[joinIndex].resolve({});
const joined=joining.finish(12,'Hallo.',[0],'Unedited original.');
await flush();
assert.equal(liveSaves.at(-1).messageContent,'Unedited original.');
const beforeJoin=remote.length;
exports.ttsSpeak(12,'Hallo.');
await flush();
assert.equal(remote.length,beforeJoin,'manual play joins the exact pending take before it has a URL');
assert.equal(state().status,'loading');
binding.resolve({url:'/joined.mp3',source_text:'Hallo.',tts_type:'future',voice_id:'alt'});
assert.equal((await joined).url,'/joined.mp3');
await flush();
assert.equal(fetchedAudio.filter(url=>url==='/joined.mp3').length,1);
assert.equal(state().status,'playing');
await exports.ttsStop();
finishResponse=undefined;

settings={ ...settings, modelId:'cartesia' };
const oldOwner=exports.createLiveSpeechPlayback('stale-owner');
const oldOwnerIndex=remote.length;
oldOwner.enqueue('Hallo.');
oldOwner.enqueue('Old queued phrase.');
const staleFinal=oldOwner.finish(13,'Hallo. Old queued phrase.',[0,1]);
await flush();
const savesBeforeSwitch=liveSaves.length;
requestScope='server-b/account-b';
exports.ttsSpeak(13,'Hallo. Old queued phrase.');
await flush();
assert.equal(remote[oldOwnerIndex+1].body.message_id,13,'same numeric ID in the new scope does not join the old take');
remote[oldOwnerIndex].resolve({});
remote[oldOwnerIndex+1].resolve({});
assert.equal(await staleFinal,undefined);
await flush();
assert.equal(liveSaves.length,savesBeforeSwitch);
assert.equal(remote.length,oldOwnerIndex+2,'a queued phrase from the old scope cannot send to the new account');

const abandoned=exports.createLiveSpeechPlayback('abandoned');
const abandonedIndex=remote.length;
abandoned.enqueue('First uncommitted part.');
abandoned.enqueue('Second uncommitted part.');
await flush();
abandoned.stop();
remote[abandonedIndex].resolve({});
await flush();
assert.equal(remote.length,abandonedIndex+1,'an explicitly cancelled reply submits no remaining phrases');

settings={ ...settings, modelId:'builtin' };
const firstAgent=exports.createLiveSpeechPlayback('first-agent');
firstAgent.enqueue('First agent.');
const firstAgentDone=firstAgent.finish(14,'First agent.',[0]);
await flush();
const firstAgentUtterance=speech.utterance;
const nextAgent=exports.createLiveSpeechPlayback('next-agent');
nextAgent.enqueue('Next agent.');
const nextAgentDone=nextAgent.finish(15,'Next agent.',[0]);
await flush();
assert.equal(speech.utterance,firstAgentUtterance,'the next automatic reply waits for its predecessor');
assert.equal(state().messageId,14);
firstAgentUtterance.onend();
await firstAgentDone;
await flush();
assert.equal(speech.utterance.text,'Next agent.');
assert.equal(state().messageId,15);
const waiting=exports.createLiveSpeechPlayback('waiting-agent');
waiting.enqueue('Waiting agent.');
const waitingDone=waiting.finish(16,'Waiting agent.',[0]);
exports.ttsSpeak(17,'Manual choice.');
await Promise.all([nextAgentDone,waitingDone]);
await flush();
assert.equal(speech.utterance.text,'Manual choice.');
assert.equal(state().messageId,17);
await exports.ttsStop();

rendererLocale.language='ru-RU';
settings={ ...settings, modelId:'cartesia',voiceId:'ru-legacy' };
const coldRequest=remote.length;
exports.ttsSpeak(18,'Привет.');
await flush();
assert.equal(remote[coldRequest].body.language,'ru','legacy Cartesia uses the UI language before discovery');
remote[coldRequest].resolve({});
await flush();
await exports.fetchRemoteTtsProviders(true);
exports.setTtsSettings({ ...settings, modelId:'future', voiceId:'alt' });
requestScope='server-b/cold-start';
assert.equal(exports.isServerSpeechModel('future'),true,'saved capability survives a cold catalog on the same server');
const persistedRequest=remote.length;
exports.ttsSpeak(19,'Hallo.');
await flush();
assert.equal(remote[persistedRequest].body.language,'de');
remote[persistedRequest].resolve({});
await flush();
apiBase='https://server-c.invalid';
assert.equal(exports.isServerSpeechModel('future'),false,'a capability saved for another server is not reused');
settings={ ...settings, modelId:'cartesia' };
const gapless=exports.createLiveSpeechPlayback('gapless-server');
const gaplessIndex=remote.length;
gapless.enqueue('First.'); gapless.enqueue('Second.');
const gaplessDone=gapless.finish(20,'First. Second.',[0,1]);
await flush();
remote[gaplessIndex].resolve({block:{bytes:new Uint8Array(2),sampleRate:24000}});
await flush();
const precedingSource=sources.at(-1);
assert.equal(remote[gaplessIndex+1].body.part,1,'next server phrase is submitted before the first sound source ends');
remote[gaplessIndex+1].resolve({block:{bytes:new Uint8Array(2),sampleRate:24000}});
await flush();
assert.notEqual(sources.at(-1),precedingSource,'the next audio block is scheduled on the same PCM timeline');
precedingSource.onended();
sources.at(-1).onended();
assert.equal((await gaplessDone).url,'/live.mp3');

for (const recover of [true, false]) {
  let errors = 0;
  const turn = exports.createLiveSpeechPlayback('interrupted-' + recover, () => { errors++; });
  const first = remote.length;
  turn.enqueue('Небо.');
  turn.enqueue('Ветер.');
  const saved = turn.finish(21, 'Небо. Ветер.', [0, 1]);
  await flush();
  remote[first].resolve(Promise.reject(new Error('tts_generation_error')));
  await flush();
  assert.deepEqual({ ...remote[first + 1].body }, { ...remote[first].body, recover_phrase: true });
  if (recover) {
    remote[first + 1].resolve({});
    await flush();
    assert.equal(remote[first + 2].body.text, 'Ветер.');
    remote[first + 2].resolve({});
    assert.equal((await saved).url, '/live.mp3');
    assert.equal(errors, 0);
  } else {
    remote[first + 1].resolve(Promise.reject(new Error('tts_generation_error')));
    assert.equal(await saved, undefined);
    assert.equal(errors, 1);
    assert.equal(remote.length, first + 2, 'permanent errors cannot silently skip into the next phrase');
  }
}

const apiSource=fs.readFileSync(new URL('../src/renderer/lib/api.ts',import.meta.url),'utf8');
// An acknowledged first request allows early submission, even before its first PCM block.
const early = exports.createLiveSpeechPlayback('lookahead');
const remoteStart = remote.length;
const sourceStart = sources.length;
early.enqueue('One.');
await flush();
remote[remoteStart].options.onOpen();
early.enqueue('Two.');
early.enqueue('Three.');
const earlyDone = early.finish(22, 'One. Two. Three.', [0, 1, 2]);
await flush();
assert.deepEqual(remote.slice(remoteStart).map(r => r.body.part), [0, 1]);
const pcm = { bytes: new Uint8Array(4800), sampleRate: 24000 };
remote[remoteStart + 1].resolve({block: pcm});
await flush();
assert.equal(sources.length, sourceStart, 'a ready second phrase cannot overtake the first');
remote[remoteStart].resolve({block: pcm});
await flush();
await exports.ttsPause();
assert.equal(remote.length, remoteStart + 2, 'only one future phrase can synthesize while paused');
assert.equal(state().status, 'paused');
await exports.ttsResume();
sources[sourceStart].onended();
await flush();
assert.equal(remote[remoteStart + 2].body.part, 2);
remote[remoteStart + 2].resolve({block: pcm});
await flush();
sources[sourceStart + 1].onended();
sources[sourceStart + 2].onended();
assert.equal((await earlyDone).url, '/live.mp3');

for (const modelId of ['piper', 'cartesia']) {
  settings = { ...settings, modelId };
  const turn = exports.createLiveSpeechPlayback('hold-' + modelId);
  const requests = modelId === 'piper' ? generated : remote;
  const first = requests.length;
  const firstSound = sources.length;
  turn.hold();
  turn.enqueue('Heard first.');
  turn.enqueue('Queued second.');
  const complete = turn.finish(24, 'Heard first. Queued second.', [0, 1]);
  const frame = modelId === 'piper' ? pcm : { block: pcm };
  await flush();
  requests[first].resolve(frame);
  await flush();
  requests[first + 1].resolve(frame);
  await flush();
  assert.equal(contexts[0].state, 'suspended');
  assert.equal(state().status, 'paused');
  assert.equal(turn.getPlayedText(), '', 'synthesized and scheduled speech is excluded');
  turn.resume();
  await flush();
  assert.equal(contexts[0].state, 'running');
  assert.equal(sources.length, firstSound + 2, 'resume keeps the original audio sources');
  sources[firstSound].onended();
  await flush();
  turn.hold();
  assert.equal(turn.getPlayedText(), 'Heard first.');
  turn.stop();
  await complete;
  assert.equal(turn.getPlayedText(), 'Heard first.', 'stopping a source does not mark its text heard');
  assert.equal(requests.length, first + 2, 'resume does not synthesize the reply again');
}
settings = { ...settings, modelId: 'cartesia' };

const stopAhead = exports.createLiveSpeechPlayback('cancel-lookahead');
const stopStart = remote.length;
stopAhead.enqueue('First.'); stopAhead.enqueue('Next.'); stopAhead.enqueue('Last.');
await flush();
remote[stopStart].options.onOpen();
await flush();
assert.equal(remote.length, stopStart + 2);
stopAhead.stop();
for (const request of remote.slice(stopStart)) {
  assert.equal(request.options.signal.aborted, true);
  request.resolve({});
}
await flush();
assert.equal(remote.length, stopStart + 2, 'cancelling an active lookahead cannot launch the third request');

// Fill all three player slots, so a player-driven IPC loop could not reach the end of phrase one.
settings = { ...settings, modelId: 'kitten' };
{
  const turn = exports.createLiveSpeechPlayback('interrupt-parallel-synthesis');
  const first = generated.length;
  const sounds = sources.length;
  for (const phrase of ['First.', 'Second.', 'Third.']) turn.enqueue(phrase);
  await flush();
  assert.equal(generated.length, first + 2);
  generated[first + 1].resolve(pcm);
  await flush();
  assert.equal(sources.length, sounds, 'second phrase cannot overtake the first');
  turn.stop();
  generated[first].resolve(pcm);
  await flush();
  assert.equal(sources.length, sounds, 'interrupted phrases must not play');
  assert.equal(generated.length, first + 2, 'third phrase must not start after interruption');
}

// Each engine can prepare the next phrase even with a full playback buffer.
{
  const probe = deferred();
  parallelCapacity = probe.promise;
  const turn = exports.createLiveSpeechPlayback('low-headroom');
  const first = generated.length;
  turn.enqueue('First.'); turn.enqueue('Second.');
  await flush();
  assert.equal(generated.length, first + 1, 'first phrase starts during capacity measurement');
  probe.resolve(false);
  await flush();
  assert.equal(generated.length, first + 1);
  generated[first].resolve(pcm);
  await flush();
  assert.deepEqual(nativeEngines.slice(-2), ['kitten', 'kitten']);
  turn.stop();
  generated[first + 1].resolve(pcm);
  await flush();
  parallelCapacity = Promise.resolve(true);
}
for (const engine of ['piper', 'chimera', 'kitten', 'kitten-nano', 'kitten-pico']) {
  settings = { ...settings, modelId: engine };
  const first = generated.length;
  const sounds = sources.length;
  const turn = exports.createLiveSpeechPlayback(engine + '-ahead');
  turn.enqueue('One.'); turn.enqueue('Two.'); turn.enqueue('Three.');
  const complete = turn.finish(23, 'One. Two. Three.', [0, 1, 2]);
  await flush();
  assert.equal(generated.length, first + (engine === 'kitten' ? 2 : 1));
  if (engine === 'kitten') assert.deepEqual(nativeEngines.slice(-2), ['kitten', 'kitten:2']);
  localRemainder.push(pcm, pcm, pcm, pcm);
  generated[first].resolve(pcm);
  await flush();
  assert.equal(sources.length, sounds + 3);
  assert.equal(generated.length, first + 2, engine + ' prepares the successor before any queued sound ends');
  generated[first + 1].resolve(pcm);
  await flush();
  assert.equal(generated.length, first + 2);
  for (let i = 0; i < 5; i++) { sources[sounds + i].onended(); await flush(); }
  assert.equal(generated.length, first + 3);
  generated[first + 2].resolve(pcm);
  await flush();
  sources[sounds + 5].onended(); sources[sounds + 6].onended();
  await complete;
}
settings = { ...settings, modelId: 'cartesia' };
const apiAudio=apiSource.slice(apiSource.indexOf('export interface ServerTtsStreamRequest'),apiSource.indexOf('/**\n * Download audio file'));
const apiExports:any={};
const httpCalls:any[]=[];
let responseParts=[
  '{"type":"au',
  'dio","data":"AAE=","sample_rate":24000}\r\n',
  '{"type":"done","audio":{"url":"/cached.mp3","source_text":"Тест","tts_type":"cartesia","voice_id":"voice"}}',
];
vm.runInNewContext(ts.transpileModule(apiAudio,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports:apiExports,TextDecoder,Uint8Array,atob,
  apiFetchResponse:async (url:string,options:RequestInit)=>{
    httpCalls.push({url,method:options.method,body:JSON.parse(String(options.body))});
    const encoded=new TextEncoder().encode(responseParts.join(''));
    return new Response(new ReadableStream({start(controller){
      for(let index=0;index<encoded.length;index+=7) controller.enqueue(encoded.slice(index,index+7));
      controller.close();
    }}));
  },
  apiFetch:async (url:string,options:RequestInit)=>{
    httpCalls.push({url,method:options.method,body:JSON.parse(String(options.body))});
    return {audio:{url:'/saved-live.mp3'}};
  },
});
const streamed=apiExports.streamServerTts({provider:'cartesia',text:'Тест',voice_id:'voice',language:'ru',message_id:11,regenerate:true});
const firstFrame=await streamed.next();
assert.deepEqual(Array.from(firstFrame.value.bytes),[0,1]);
assert.equal(firstFrame.value.sampleRate,24000);
const trailer=await streamed.next();
assert.equal(trailer.done,true);
assert.equal(trailer.value.source_text,'Тест');
assert.equal((await apiExports.finishServerTtsStream('draft',11,'Тест',[0,2])).url,'/saved-live.mp3');
assert.deepEqual(httpCalls,[
  {url:'/api/v1/tts/stream',method:'POST',body:{provider:'cartesia',text:'Тест',voice_id:'voice',language:'ru',message_id:11,regenerate:true}},
  {url:'/api/v1/tts/stream/finish',method:'POST',body:{live_id:'draft',message_id:11,text:'Тест',parts:[0,2]}},
]);
responseParts=['{"type":"error","error":"provider_failure"}\n'];
await assert.rejects(apiExports.streamServerTts({provider:'cartesia',text:'Тест',voice_id:'voice',language:'ru'}).next(),/provider_failure/);
responseParts=[];
await assert.rejects(apiExports.streamServerTts({provider:'cartesia',text:'Тест',voice_id:'voice',language:'ru'}).next(),/tts_stream_incomplete/);
const authApiSource=apiSource.slice(apiSource.indexOf('export async function apiFetchResponse('),apiSource.indexOf('export async function apiFetch<T>'));
const authApi:any={};
let authCalls=0,refreshCalls=0,saveCalls=0;
const unauthorized=deferred();
const refresh=deferred();
vm.runInNewContext(ts.transpileModule(authApiSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports:authApi,API_BASE:'https://fixture.invalid',
  loadTokens:()=>({access_token:'fixture-access',refresh_token:'fixture-refresh'}),loadServerConnection:()=>null,
  fetchWithRecovery:async ()=>{authCalls++; return unauthorized.promise;},
  refreshToken:async()=>{refreshCalls++;return refresh.promise;},
  saveTokens:()=>{saveCalls++;},reconnectAuthenticatedWebSocket:()=>{},
});
let authScope=true;
const authRequest=authApi.apiFetchResponse('/api/v1/tts/stream/finish',{method:'POST'},()=>authScope);
const staleAuth=assert.rejects(authRequest,/api_scope_changed/);
unauthorized.resolve(new Response(null,{status:401}));
await flush();
assert.equal(refreshCalls,1);
authScope=false;
refresh.resolve({access_token:'expired-scope-replacement'});
await staleAuth;
assert.equal(authCalls,1,'an expired account never retries the POST against the new scope');
assert.equal(saveCalls,0,'a late refresh cannot overwrite the new account credentials');
console.log('PASS: NDJSON PCM parsing, manual playback before persistence and a muted live queue that still saves');
console.log('PASS: cached speech, explicit regeneration, successful replacement and failure preservation');
console.log('PASS: normalized per-message playback level, hidden silence on pause/stop, no system-voice simulation');
console.log('PASS: Piper, remote and built-in TTS pause/resume, same-source continuation, loading/decode cancellation and stale completion guards');
