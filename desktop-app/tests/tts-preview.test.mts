import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), ts = require('typescript');
const module: any = { exports: {} }, stored = new Map<string, string>(), audio: any[] = [];
const utterances: any[] = [];
const kittenVoices = require('../src/main/kitten-voices.ts');
const speechCatalog = require('../src/main/local-speech-catalog.ts');
const models = [
  { id: 'piper', voices: [{ id: 'ru', name: 'Ru', lang: 'ru' }] },
  { id: 'chimera', voices: [{ id: 'ru-male', name: 'Male', nameKey: 'tts.chimeraVoice.male', lang: 'ru', gender: 'male' }] },
  ...kittenVoices.KITTEN_MODEL_IDS.map((id: string) => ({ id, voices: kittenVoices.KITTEN_MODEL_VOICES[id] })),
];
let catalogLoads = 0;
let listModels = async () => models;
const i18n = {
  language: 'en', resolvedLanguage: 'en',
  t: (key: string, options?: { defaultValue?: string }) => key.startsWith('tts.chimeraVoice.') ? i18n.language + ' male' : options?.defaultValue ?? key,
  getFixedT: (locale: string) => () => 'Preview ' + locale,
};
const remoteProviders = ['builtin', ...speechCatalog.LOCAL_SPEECH_MODELS.map((item: { id: string }) => item.id), 'cartesia']
  .map(id => ({ id, name: id, streamedAudio: id === 'cartesia', voices: [{ id: id + '-remote', name: id, language: 'en' }] }));
const openRouterModel = 'openrouter:example/voice-model';
remoteProviders.push({ id: openRouterModel, name: 'OpenRouter', streamedAudio: true,
  voices: [{ id: '__default__', name: 'Default', language: 'ru' }] });
const previewRequests: Array<{ request: Record<string, unknown>; signal: AbortSignal }> = [];
let streamPreview = async (signal: AbortSignal) => new Uint8Array(8);
const localStarts: Array<{ engine: string; voice: string; text: string }> = [];
const localStops: string[] = [];
let streamTicket = 0;
let generate = async () => new ArrayBuffer(8), remote = async () => ({ audio_url: '/fixture' });
stored.set('chatter_tts_settings', JSON.stringify({ modelId: 'piper', voiceId: 'ru', volume: .3, sfxVolume: .3 }));
const initial = stored.get('chatter_tts_settings');
const warmupCalls: Array<{ engine: string; voice: string; warmOnStartup: boolean }> = [];
const testStorage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) };
const windowEvents = new EventTarget();
vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/renderer/lib/tts.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: module.exports, crypto, ArrayBuffer, Uint8Array, Event, AbortController, console: { error() {} },
  localStorage: testStorage,
  __TTS_PREVIEW_TEXTS__: { ru: 'Russian voice sample' },
  window: Object.assign(windowEvents, { electronAPI: { localVoicePackageStatus: async () => ({ installed: true }),
    configureSpeechWarmup: async (config: typeof warmupCalls[number]) => { warmupCalls.push({ ...config }); },
    stopSpeechProcess: async (_engine: string, pid: number) => ({ stopped: pid === 44 }),
    localSpeechStop: async (engine: string) => { localStops.push(engine); },
    localSpeechPull: async (engine: string, _id: string, first: { voice: string; text: string }) => {
      if (first) localStarts.push({ engine, ...first });
      return { bytes: new Uint8Array(await generate()), sampleRate: 22050 };
    }, listLocalSpeechModels: async () => { catalogLoads++; return listModels(); } } }),
  speechSynthesis: { cancel() {}, getVoices: () => [], addEventListener() {}, speak: (utterance: any) => utterances.push(utterance) },
  SpeechSynthesisUtterance: class { constructor(public text: string) {} },
  require: (name: string) => name === './storage-identity' ? { accountScope: () => 'preview' } : name === './audioManager' ? { audioManager: { abort() { streamTicket++; }, playPcmStream: async (read: Function, volume: number) => { const ticket = streamTicket; await read(); if (ticket === streamTicket) audio.push(volume); }, stopWithFade: async () => {}, playBuffer: async (_buffer: unknown, volume: number) => { audio.push(volume); } } }
    : name.endsWith('/i18n') ? { __esModule: true, default: i18n }
    : name.endsWith('/local-speech-catalog') ? speechCatalog
    : name === './tts-voices' ? require('../src/renderer/lib/tts-voices.ts')
    : { captureDesktopRequestScope: () => () => true, fetchTtsProviders: async () => ({ providers: remoteProviders }), fetchTtsVoicePreview: () => remote(), fetchAudioBuffer: async () => new ArrayBuffer(8),
      async *streamServerTts(request: Record<string, unknown>, _scope: () => boolean, { signal }: { signal: AbortSignal }) {
        previewRequests.push({ request, signal });
        yield { bytes: await streamPreview(signal), sampleRate: 22050 };
      } },
});
const { ttsPreview, ttsStopPreview, ttsIsPreviewPlaying, setTtsSettings } = module.exports;
const { fetchLocalTtsModels, fetchRemoteTtsProviders, getTtsModels } = module.exports;
assert.equal(getTtsModels().map((model: { id: string }) => model.id).join(','), speechCatalog.DEFAULT_LOCAL_VOICE.modelId + ',builtin');
assert.equal(getTtsModels()[0].voices.length, 0);
const preCatalogPreview = new AbortController();
const pendingLocalPreview = ttsPreview('chimera', 'ru-male', { signal: preCatalogPreview.signal });
const firstCatalogLoad = fetchLocalTtsModels();
assert.equal(fetchLocalTtsModels(), firstCatalogLoad, 'simultaneous catalog requests share the same IPC call');
preCatalogPreview.abort();
await pendingLocalPreview;
await firstCatalogLoad;
assert.equal(catalogLoads, 1);
assert.equal(localStarts.length, 0, 'canceling during catalog hydration prevents speech IPC');
assert.equal(getTtsModels().find((model: { id: string }) => model.id === 'chimera').voices[0].name, 'Russian · en male');
i18n.language = i18n.resolvedLanguage = 'ru';
assert.equal(getTtsModels().find((model: { id: string }) => model.id === 'chimera').voices[0].name, 'русский · ru male');
i18n.language = i18n.resolvedLanguage = 'en';
listModels = async () => { throw Error('catalog unavailable'); };
assert.equal((await fetchLocalTtsModels()).find((model: { id: string }) => model.id === 'piper').voices[0].id, 'ru');
assert.equal(catalogLoads, 2);
listModels = async () => models;
assert.equal((await fetchRemoteTtsProviders()).map((model: { id: string }) => model.id).join(','), `cartesia,${openRouterModel}`);
assert.equal(getTtsModels().find((model: { id: string }) => model.id === 'piper').voices[0].id, 'ru');
assert.equal(getTtsModels().find((model: { id: string }) => model.id === 'piper').name,
  speechCatalog.LOCAL_SPEECH_MODELS.find((descriptor: { id: string }) => descriptor.id === 'piper').name);
listModels = async () => models.filter((model: { id: string }) => model.id !== 'chimera');
await fetchLocalTtsModels();
assert.equal(getTtsModels().some((model: { id: string }) => model.id === 'chimera'), false);
listModels = async () => models;
await fetchLocalTtsModels();
// Piper checks its installed package asynchronously before synthesis starts.
const waitForPiper = () => new Promise<void>(resolve => setImmediate(resolve));
let complete!: (buffer: ArrayBuffer) => void;
generate = () => new Promise(resolve => { complete = resolve; });
const canceled = new AbortController(); const pending = ttsPreview('piper', 'ru', { signal: canceled.signal, throwOnError: true }); await waitForPiper();
assert.equal(ttsIsPreviewPlaying(), true); canceled.abort(); assert.equal(ttsIsPreviewPlaying(), false);
complete(new ArrayBuffer(8)); await pending; assert.equal(audio.length, 0, 'canceled late generation never plays');

const stale = ttsPreview('piper', 'ru'); await waitForPiper();
const builtin = ttsPreview('builtin', '__default', { volume: .65 }); assert.equal(utterances.at(-1).volume, .65);
complete(new ArrayBuffer(8)); await stale; assert.equal(ttsIsPreviewPlaying(), true, 'an old result cannot clear the new preview state');
ttsStopPreview(); await builtin; assert.equal(ttsIsPreviewPlaying(), false);
assert.equal(stored.get('chatter_tts_settings'), initial, 'preview volume never changes the saved preference');

generate = async () => new ArrayBuffer(8); await ttsPreview('piper', 'ru', { volume: .75, throwOnError: true });
assert.equal(audio.at(-1), .75); assert.equal(ttsIsPreviewPlaying(), false);
const failed = ttsPreview('builtin', '__default', { throwOnError: true }); utterances.at(-1).onerror({ error: 'synthesis-failed' });
await assert.rejects(failed, /synthesis-failed/); assert.equal(ttsIsPreviewPlaying(), false);
await assert.rejects(ttsPreview('unsupported', 'voice', { throwOnError: true }), /unsupported/);

generate = () => new Promise(resolve => { complete = resolve; }); const beforeChange = audio.length;
const changed = ttsPreview('piper', 'ru'); await waitForPiper(); setTtsSettings({ modelId: 'builtin', voiceId: '__default', volume: .3, sfxVolume: .3 });
complete(new ArrayBuffer(8)); await changed; assert.equal(audio.length, beforeChange, 'applying voice settings cancels a previous pending preview');
let completeRemote!: (value: any) => void;
remote = () => new Promise(resolve => { completeRemote = resolve; });
const remoteAbort = new AbortController(), remotePreview = ttsPreview('cartesia', 'remote', { signal: remoteAbort.signal });
await Promise.resolve(); await Promise.resolve(); remoteAbort.abort(); completeRemote({ audio_url: '/fixture' }); await remotePreview;
assert.equal(audio.length, beforeChange);
await ttsPreview(openRouterModel, '__default__', { volume: .57, throwOnError: true });
assert.deepEqual({ ...previewRequests.at(-1)!.request }, { provider: openRouterModel, voice_id: '__default__', language: 'ru', text: 'Russian voice sample' });
assert.equal(audio.at(-1), .57);
module.exports.setTtsSettings({ ...module.exports.getTtsSettings(), parallelPhrases: true });
assert.equal(module.exports.getTtsSettings().parallelPhrases, true);
await ttsPreview(openRouterModel, '__default__', { throwOnError: true });
assert.equal(previewRequests.at(-1)!.request.parallel_phrases, true);
module.exports.setTtsSettings({ ...module.exports.getTtsSettings(), parallelPhrases: false });
assert.equal(module.exports.getTtsSettings().modelId, 'builtin');
const beforeStreamingCancellation = audio.length;
streamPreview = signal => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
const pendingOpenRouterPreview = ttsPreview(openRouterModel, '__default__', { throwOnError: true });
ttsStopPreview();
await pendingOpenRouterPreview;
assert.equal(previewRequests.at(-1)!.signal.aborted, true);
assert.equal(audio.length, beforeStreamingCancellation);
const { KITTEN_MODEL_IDS, KITTEN_MODEL_VOICES } = kittenVoices;
generate = () => new Promise(resolve => { complete = resolve; });
const monitored = ttsPreview('piper', 'ru'); await waitForPiper();
await module.exports.unloadSpeechProcess('piper', 43);
assert.equal(ttsIsPreviewPlaying(), true, 'a stale task manager row cannot silence the replacement');
await module.exports.unloadSpeechProcess('piper', 44);
assert.equal(ttsIsPreviewPlaying(), false, 'unloading a live voice drops its queued preview audio');
complete(new ArrayBuffer(8));
await monitored;
generate = async () => new ArrayBuffer(8);
for (const id of KITTEN_MODEL_IDS) {
  const russianVoice = KITTEN_MODEL_VOICES[id][0].id;
  await ttsPreview(id, russianVoice, { throwOnError: true });
  assert.deepEqual({ ...localStarts.at(-1)! }, { engine: id, voice: russianVoice, text: 'Russian voice sample' });
}
const pico = KITTEN_MODEL_VOICES['kitten-pico'].find((voice: { lang: string }) => voice.lang === 'en').id;
generate = () => new Promise(resolve => { complete = resolve; });
const beforeSwitch = audio.length;
const pendingNano = ttsPreview('kitten-nano', KITTEN_MODEL_VOICES['kitten-nano'][0].id);
const releaseNano = complete;
generate = async () => new ArrayBuffer(8);
await ttsPreview('kitten-pico', pico, { volume: .52, throwOnError: true });
releaseNano(new ArrayBuffer(8)); await pendingNano;
assert.deepEqual(audio.slice(beforeSwitch), [.52], 'a late Nano result cannot play after a Pico preview');
assert.deepEqual(localStops.slice(-2), ['kitten-nano', 'kitten-pico']);
assert.deepEqual({ ...localStarts.at(-1)! }, { engine: 'kitten-pico', voice: pico, text: 'Preview en' });
setTtsSettings({ ...module.exports.getTtsSettings(), modelId: 'kitten-nano', voiceId: 'ru:olga' });
generate = () => new Promise(resolve => { complete = resolve; });
module.exports.ttsSpeak(21, 'Speech already playing');
await new Promise<void>(resolve => setImmediate(resolve));
assert.equal(module.exports.ttsGetPlaybackState().messageId, 21);
setTtsSettings({ ...module.exports.getTtsSettings(), warmOnStartup: true });
assert.equal(module.exports.ttsGetPlaybackState().messageId, 21, 'changing only startup warmup preserves playback');
complete(new ArrayBuffer(8));
await new Promise<void>(resolve => setImmediate(resolve));

assert.deepEqual(warmupCalls, [], 'loading the speech service cannot configure a secondary window');
stored.set('chatter_tts_settings', initial!);
const { getTtsSettings, initializeSpeechWarmupSync } = module.exports;
assert.equal(getTtsSettings().warmOnStartup, false, 'older settings opt out by default');
initializeSpeechWarmupSync();
initializeSpeechWarmupSync();
setTtsSettings({ ...getTtsSettings(), volume: .72 });
setTtsSettings({ ...getTtsSettings(), sfxVolume: .2 });
windowEvents.dispatchEvent(new Event('chatter-voice-settings-changed'));
setTtsSettings({ ...getTtsSettings(), warmOnStartup: true });
setTtsSettings({ ...getTtsSettings(), voiceId: 'other' });
setTtsSettings({ ...getTtsSettings(), modelId: 'kitten-nano', voiceId: 'ru:olga' });
setTtsSettings({ ...getTtsSettings(), modelId: 'builtin', voiceId: '__default' });
stored.set('chatter_tts_settings', JSON.stringify({ ...getTtsSettings(), modelId: 'cartesia', voiceId: 'remote' }));
windowEvents.dispatchEvent(Object.assign(new Event('storage'), { storageArea: testStorage, key: 'chatter_tts_settings' }));
assert.deepEqual(warmupCalls, [
  { engine: 'piper', voice: 'ru', warmOnStartup: false },
  { engine: 'piper', voice: 'ru', warmOnStartup: true },
  { engine: 'piper', voice: 'other', warmOnStartup: true },
  { engine: 'kitten-nano', voice: 'ru:olga', warmOnStartup: true },
  { engine: 'builtin', voice: '__default', warmOnStartup: true },
  { engine: 'cartesia', voice: 'remote', warmOnStartup: true },
]);
const rendererEntry = ts.transpileModule(fs.readFileSync(new URL('../src/renderer/main.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
for (const [search, expected] of [['', 1], ['?toolWindow=1', 0], ['?nativeWidget=1', 0], ['?widgetCapture=1', 0]] as const) {
  let starts = 0, dictationStarts = 0;
  const imports = new Set<string>();
  vm.runInNewContext(rendererEntry, {
    exports: {}, URLSearchParams, window: { location: { search } },
    document: { getElementById: () => ({}) },
    require: (name: string) => {
      imports.add(name);
      if (name === './lib/tts') return { initializeSpeechWarmupSync: () => { starts++; } };
      if (name === './lib/speechRecognition') return { initializeDictationWarmupSync: () => { dictationStarts++; } };
      if (name === './i18n') return { initializeI18n: async () => {} };
      if (name === './lib/theme') return { initializeTheme: () => {} };
      if (name === 'react-dom/client') return { createRoot: () => ({ render() {} }) };
      if (name === 'react/jsx-runtime') return { jsx() {}, jsxs() {} };
      return {};
    },
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(imports.has('./App'), search === '', 'main app import: ' + search);
  assert.equal(imports.has('./ToolWindowApp'), search === '?toolWindow=1', 'tool window import: ' + search);
  assert.equal(starts, expected, 'main renderer startup warmup ownership: ' + search);
  assert.equal(dictationStarts, expected, 'main renderer dictation warmup ownership: ' + search);
}
console.log('PASS: shared TTS preview draft volume, explicit stop/abort, no saved writes, builtin completion/errors, stale local/remote generation suppression, independent preview tickets and cancellation on setting changes');
