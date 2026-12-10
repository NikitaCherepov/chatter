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
const generated: any[] = [], remote: any[] = [], nativeEngines: string[] = [];
let settings = { modelId: 'piper', voiceId: 'test', volume: 1 };
const speech: any = { getVoices: () => [], addEventListener() {}, cancel() { speech.cancels = (speech.cancels ?? 0) + 1; },
  pause() { speech.paused = true; }, resume() { speech.paused = false; }, speak(utterance: any) { speech.utterance = utterance; utterance.onstart?.(); } };
const exports: any = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/renderer/lib/tts.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, {
  exports, console, crypto, ArrayBuffer, ...timers, speechSynthesis: speech, SpeechSynthesisUtterance: class { constructor(public text: string) {} },
  localStorage: { getItem: () => JSON.stringify(settings) },
  window: { electronAPI: { localSpeechStop: async () => {}, localSpeechPull: (engine: string, _id: string, start?: object) => { if (!start) return Promise.resolve(null); nativeEngines.push(engine); const request = deferred(); generated.push(request); return request.promise; } } },
  require: (name: string) => name.endsWith('/local-speech-catalog') ? require('../src/main/local-speech-catalog.ts') : name.includes('audioManager') ? audioExports : name.includes('i18n') ? { default: { t: (key: string) => key, language: 'en' } }
    : { generateTts: () => { const request = deferred(); remote.push(request); return request.promise; }, fetchAudioBuffer: async () => new ArrayBuffer(1) },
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
await exports.ttsPause(); remote[0].resolve({ audio_url: '/test.mp3' }); await flush();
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
remote[1].resolve({audio_url:'/replacement.mp3',tts_type:'cartesia',voice_id:'new'});await flush();
assert.equal(replacement.url,'/replacement.mp3');assert.equal(replacement.source_text,'Saved');
assert.equal(savedAudio.url,'/saved.mp3','regeneration does not mutate the existing record');
await exports.ttsStop();
let failed=false;
exports.ttsSpeak(6, 'Saved', savedAudio, ()=>{throw Error('must not replace on failure')},{regenerate:true,onError:()=>{failed=true;}});await flush();
remote[2].resolve(Promise.reject(new Error('provider unavailable')));await flush();
assert.equal(failed,true);assert.equal(savedAudio.url,'/saved.mp3');assert.equal(state().status,'idle');
console.log('PASS: cached speech, explicit regeneration, successful replacement and failure preservation');
console.log('PASS: normalized per-message playback level, hidden silence on pause/stop, no system-voice simulation');
console.log('PASS: Piper, remote and built-in TTS pause/resume, same-source continuation, loading/decode cancellation and stale completion guards');
