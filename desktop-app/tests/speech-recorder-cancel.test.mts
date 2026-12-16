import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
const require = createRequire(import.meta.url);
const listeners: Record<string, (...args:any[])=>void> = {};
const harkMockKey = Symbol.for('chatter.test.hark');
Object.assign(globalThis, { [harkMockKey]: () => ({ on: (name: string, fn: () => void) => { listeners[name] = fn; }, stop: () => {} }) });
const hook = registerHooks({ resolve: (name, context, next) => name === 'hark'
  ? { shortCircuit: true, url: 'data:text/javascript,export default globalThis[Symbol.for("chatter.test.hark")]' }
  : next(name, context) });
const { createSpeechRecorder } = require('../src/renderer/lib/speechRecorder.ts');
hook.deregister();
Reflect.deleteProperty(globalThis, harkMockKey);
const devices = { getUserMedia: async () => stream };
Object.defineProperty(globalThis,'navigator',{value:{mediaDevices:devices},configurable:true});
let stoppedTracks=0;
const stream = {getTracks:()=>[{stop:()=>{stoppedTracks++;}}]};
let created=0;
let current:any;
class FakeRecorder {
  static isTypeSupported(){return true;}
  state='inactive';onstop:any;ondataavailable:any;
  payload='audio';
  constructor(){created++;current=this;}
  start(){this.state='recording';}
  stop(){this.state='inactive';queueMicrotask(()=>{this.ondataavailable?.({data:new Blob([this.payload])});void this.onstop?.();});}
}
Object.defineProperty(globalThis,'MediaRecorder',{value:FakeRecorder,configurable:true});
let ended=0,noSpeech=0;
const recorder=createSpeechRecorder({onSpeechEnd:()=>{ended++;},onNoSpeech:()=>{noSpeech++;}});
await recorder.start();
listeners.speaking();
recorder.stop();
await new Promise(resolve=>setImmediate(resolve));
assert.equal(ended,0,'cancellation must not transcribe recorded speech');
assert.equal(noSpeech,0,'cancellation must not invoke no-speech callbacks');
assert.equal(recorder.isActive(),false);
assert.equal(stoppedTracks,1);
const normal=createSpeechRecorder({onSpeechEnd:()=>{ended++;}});
await normal.start();listeners.speaking();current.stop();
await new Promise(resolve=>setImmediate(resolve));
assert.equal(ended,1,'normal completed speech must still be delivered');
normal.stop();
let resolvePermission:any;
devices.getUserMedia=()=>new Promise(resolve=>{resolvePermission=resolve;});
const beforeCreated=created;
const pending=createSpeechRecorder({onSpeechEnd:()=>{ended++;}});
const starting=pending.start();pending.stop();resolvePermission(stream);await starting;
assert.equal(created,beforeCreated,'late permission must not start a cancelled recorder');
assert.equal(pending.isActive(),false);
assert.equal(stoppedTracks,3,'late microphone stream must be released');
devices.getUserMedia = async () => stream;
let turnsStarted = 0;
let turnsCompleted = 0;
let finishFirstTurn!: () => void;
const firstTurn = new Promise<void>(resolve => { finishFirstTurn = resolve; });
const conversation = createSpeechRecorder({
  waitForSpeech: true,
  silenceDelayMs: 0,
  onSpeechStart: () => { turnsStarted++; },
  onSpeechEnd: async () => {
    turnsCompleted++;
    if (turnsCompleted === 1) await firstTurn;
  },
});
await conversation.start();
assert.equal(turnsStarted, 0, 'conversation waits for speech before recording');
listeners.speaking();
assert.equal(turnsStarted, 1, 'speech starts a conversation turn');
listeners.stopped_speaking();
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(turnsCompleted, 1, 'a pause delivers the recorded turn');
listeners.speaking();
assert.equal(turnsStarted, 1, 'transcription owns the current turn');
finishFirstTurn();
await new Promise(resolve => setImmediate(resolve));
listeners.speaking();
assert.equal(turnsStarted, 2, 'the same microphone stream accepts another turn');
conversation.stop();
await new Promise(resolve => setImmediate(resolve));
assert.equal(turnsCompleted, 1, 'leaving the conversation discards the unfinished turn');
assert.equal(stoppedTracks, 4);
console.log('Speech recorder: cancellation, late permission, and continuous conversation turns passed.');

const { startWakeWordAudioStream, stopWakeWordAudioStream } = require('../src/renderer/lib/wakeWordAudio.ts');
devices.getUserMedia = () => new Promise(resolve => { resolvePermission = resolve; });
const startingWakeWord = startWakeWordAudioStream();
await stopWakeWordAudioStream();
resolvePermission(stream);
await startingWakeWord;
assert.equal(stoppedTracks, 5, 'disabling wake word during permission must release the late microphone stream');

let eventCallback: (event: unknown) => void = () => {};
let sessionId: string;
let generation = 0;
let nativeStopped = false;
const track = { enabled: true, stop: () => {} };
devices.getUserMedia = async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) as unknown as typeof stream;
const graphNode = { connect: () => graphNode, delayTime: { value: 0 } };
Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: {
  startConversationTurnAudio: async (id: string) => { sessionId = id; generation = 0; },
  stopConversationTurnAudio: () => { nativeStopped = true; },
  resetConversationTurnAudio: (_: string, next: number) => { generation = next; },
  onConversationTurnAudio: (listener: typeof eventCallback) => { eventCallback = listener; return () => {}; },
} } });
Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class {
  createMediaStreamSource() { return graphNode; }
  createMediaStreamDestination() { return { stream }; }
  createDelay() { return graphNode; }
  audioWorklet = { addModule: async () => {} };
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
} });
const muteChanges: unknown[] = [];
Object.defineProperty(globalThis, 'AudioWorkletNode', { configurable: true, value: class {
  port = { postMessage: (change: unknown) => muteChanges.push(change), close: () => {} };
} });
let nativeTurns = 0;
let nativeDropped = 0;
let nativeChunks = 0;
const nativeConversation = createSpeechRecorder({
  waitForSpeech: true, conversationTurn: true,
  onSpeechEnd: (blob: Blob) => { assert.equal(blob.type, 'audio/webm'); nativeTurns++; },
  onNoSpeech: () => { nativeDropped++; },
  onAudioChunk: () => { nativeChunks++; },
});
await nativeConversation.start();
assert.equal(graphNode.delayTime.value, 0.32);
eventCallback({ id: sessionId, generation, phase: 'speech' });
assert.equal(current.state, 'recording');
nativeConversation.setMuted(true);
await new Promise(resolve => setImmediate(resolve));
assert.equal(track.enabled, false);
assert.equal(nativeDropped, 1);
assert.equal(nativeTurns, 0);
assert.equal(nativeChunks, 0, 'discarded WebM does not enter streaming transcription');
nativeConversation.setMuted(false);
assert.equal(track.enabled, true);
assert.deepEqual(muteChanges, [{ muted: true, generation: 1 }, { muted: false, generation: 2 }]);
eventCallback({ id: sessionId, generation: generation - 1, phase: 'speech' });
assert.equal(current.state, 'inactive', 'late pre-mute onset is ignored');
eventCallback({ id: sessionId, generation, phase: 'speech' });
eventCallback({ id: sessionId, generation, phase: 'endpoint', silenceMs: 350 });
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(nativeTurns, 1);
assert.equal(nativeChunks, 1);
nativeConversation.stop();
assert.ok(nativeStopped);
console.log('Conversation endpointing: pre-roll, WebM streaming, mute cancellation and stale events passed.');

let releaseAsr!: () => void;
const asrPending = new Promise<void>(resolve => { releaseAsr = resolve; });
const activity: string[] = [];
const dispatched: string[] = [];
const completed: string[] = [];
let nextSpoken = '';
let delivery = 0;
const continuous = createSpeechRecorder({
  conversationTurn: true,
  onVoiceActivity: () => { activity.push(nextSpoken); },
  onSpeechStart: () => { delivery++; },
  onAudioChunk: (blob: Blob) => {
    const slot = delivery;
    void blob.text().then(text => { dispatched.push(slot + ':' + text); });
  },
  onSpeechEnd: async (blob: Blob) => {
    completed.push(await blob.text());
    if (completed.length === 1) await asrPending;
  },
});
await continuous.start();
const speak = async (text: string) => {
  nextSpoken = text;
  eventCallback({ id: sessionId, generation, phase: 'speech' });
  assert.equal(current.state, 'recording');
  current.payload = text;
  eventCallback({ id: sessionId, generation, phase: 'endpoint', silenceMs: 350 });
  await new Promise(resolve => setTimeout(resolve, 10));
};
await speak('first');
await speak('second');
await speak('third');
assert.deepEqual(activity, ['first', 'second', 'third']);
assert.equal(delivery, 1, 'capture does not overlap ASR sessions');
assert.deepEqual(completed, ['first']);
releaseAsr();
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(dispatched, ['1:first', '2:second', '3:third']);
assert.deepEqual(completed, ['first', 'second', 'third']);
continuous.stop();
console.log('Conversation endpointing: buffered turns dispatch all WebM chunks in capture order.');

const afterMute: string[] = [];
let releaseCanceledAsr!: () => void;
const canceledAsr = new Promise<void>(resolve => { releaseCanceledAsr = resolve; });
const muteWithQueue = createSpeechRecorder({
  conversationTurn: true,
  onSpeechEnd: async (blob: Blob) => {
    afterMute.push(await blob.text());
    if (afterMute.length === 1) await canceledAsr;
  },
});
await muteWithQueue.start();
await speak('already transcribing');
await speak('discard this queued turn');
muteWithQueue.setMuted(true);
muteWithQueue.setMuted(false);
releaseCanceledAsr();
await new Promise(resolve => setImmediate(resolve));
await speak('fresh turn after unmute');
assert.deepEqual(afterMute, ['already transcribing', 'fresh turn after unmute']);
muteWithQueue.stop();
