import { accountScope } from './storage-identity';
/**
 * Text-to-Speech service.
 *
 * Architecture:
 *   - TTS models: abstraction layer. Supports:
 *     1. Native engines — local streaming PCM via Electron IPC → Web Audio API
 *     2. "builtin"  — Chromium SpeechSynthesis (0 deps)
 *     3. Server engines — streaming PCM or saved audio via backend → Web Audio API
 *   - Each model has its own list of voices.
 *   - User selection (model + voice + volume) persisted in localStorage.
 *   - Piper + Cartesia playback use ChatterAudioManager for smooth fade-in/fade-out.
 *
 * Single global state — only one utterance plays at a time.
 */

import { DEFAULT_LOCAL_VOICE, LOCAL_SPEECH_MODELS, isLocalSpeechId, synthesisProcess, type LocalSpeechProcessId, type LocalSpeechId, type LocalSpeechModelInfo } from '../../main/local-speech-catalog';
import { voiceLanguageLabel } from './tts-voices';
import { audioManager } from './audioManager';
import i18n from '../i18n';
import { captureDesktopRequestScope, fetchAudioBuffer, finishServerTtsStream, streamServerTts } from './api';
import type { ServerTtsStreamRequest, MessageAudio } from './api';

export type TtsPlaybackState = { messageId: number | null; status: 'idle' | 'loading' | 'playing' | 'paused' };
type Listener = (playingId: number | null, state: TtsPlaybackState) => void;

// ── TTS Model / Voice types ────────────────────────────────────────────

export interface TtsVoice {
  id: string;
  name: string;
  lang: string;
  description?: string;
  tagline?: string;
  gender?: string;
  country?: string;
  accents?: Array<{ accent: string; locale: string; is_native: boolean }>;
}

export interface TtsModel {
  id: string;
  name: string;
  voices: TtsVoice[];
  streamedAudio?: boolean;
}

// ── Config ──────────────────────────────────────────────────────────────

const STORAGE_KEY = 'chatter_tts_settings';

export interface TtsSettings {
  modelId: string;
  voiceId: string;
  volume: number;
  sfxVolume: number;
  warmOnStartup: boolean;
  parallelPhrases: boolean;
}

type ServerVoiceSelection = { base: string; modelId: string; voiceId: string; lang: string };
type StoredTtsSettings = TtsSettings & { serverVoice?: ServerVoiceSelection };

const DEFAULT_TTS_SETTINGS: TtsSettings = {
  ...DEFAULT_LOCAL_VOICE, volume: 0.3, sfxVolume: 0.3, warmOnStartup: false, parallelPhrases: false,
};

function loadSettings(): StoredTtsSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_TTS_SETTINGS, ...parsed, warmOnStartup: parsed?.warmOnStartup === true,
        parallelPhrases: parsed?.parallelPhrases === true };
    }
  } catch {}
  return { ...DEFAULT_TTS_SETTINGS };
}

function selectedServerVoice(settings = loadSettings()): ServerVoiceSelection | undefined {
  const voice = settings.serverVoice;
  if (voice?.base === accountScope() && voice?.modelId === settings.modelId && voice?.voiceId === settings.voiceId
    && typeof voice.lang === 'string') return voice;
}

function saveSettings(s: TtsSettings): void {
  const model = remoteTtsModels().find(model => model.id === s.modelId);
  const voice = model?.voices.find(voice => voice.id === s.voiceId);
  const previous = selectedServerVoice();
  const serverVoice = voice && (model?.streamedAudio || s.modelId === 'cartesia')
    ? { base: accountScope(), modelId: s.modelId, voiceId: s.voiceId, lang: voice.lang }
    : previous?.modelId === s.modelId && previous.voiceId === s.voiceId ? previous : undefined;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...s, serverVoice }));
}

// ── Model registry ──────────────────────────────────────────────────────

let cachedBuiltinVoices: TtsVoice[] | null = null;

function getBuiltinVoices(): TtsVoice[] {
  if (cachedBuiltinVoices) return cachedBuiltinVoices;
  const sv = speechSynthesis.getVoices();
  cachedBuiltinVoices = sv.map((v) => ({
    id: v.voiceURI,
    name: v.name,
    lang: v.lang,
  }));
  return cachedBuiltinVoices!;
}

let cachedLocalSpeechModels: LocalSpeechModelInfo[] | null = null;
let localModelsFetchPromise: Promise<TtsModel[]> | null = null;

function getLocalTtsModels(models = cachedLocalSpeechModels): TtsModel[] {
  return LOCAL_SPEECH_MODELS.flatMap(descriptor => {
    const model = models?.find(info => info.id === descriptor.id);
    if (!model && descriptor.id !== DEFAULT_LOCAL_VOICE.modelId) return [];
    const voices = (model?.voices ?? []).map(({ nameKey, ...voice }) => ({
      ...voice,
      name: nameKey
        ? `${voiceLanguageLabel(voice.lang, i18n.resolvedLanguage || i18n.language)} · ${i18n.t(nameKey, { defaultValue: voice.name })}`
        : voice.name,
    }));
    return [{ id: descriptor.id, name: i18n.t(descriptor.labelKey, { defaultValue: descriptor.name }), voices }];
  });
}

export function fetchLocalTtsModels(): Promise<TtsModel[]> {
  if (localModelsFetchPromise) return localModelsFetchPromise;
  if (!window.electronAPI?.listLocalSpeechModels) return Promise.resolve(getLocalTtsModels());

  localModelsFetchPromise = Promise.resolve().then(() => window.electronAPI.listLocalSpeechModels())
    .then(models => {
      if (!Array.isArray(models)) throw new Error('Invalid local speech catalog');
      const catalog = getLocalTtsModels(models);
      cachedLocalSpeechModels = models;
      return catalog;
    })
    .catch(error => {
      console.error('[TTS] failed to list local models:', error);
      return getLocalTtsModels();
    })
    .finally(() => { localModelsFetchPromise = null; });

  return localModelsFetchPromise;
}

// ── Remote TTS providers (fetched dynamically from backend) ─────────────

let cachedRemoteTtsModels: TtsModel[] | null = null;
let remoteModelsScope: (() => boolean) | undefined;
let remoteProvidersFetch: { scope: () => boolean; done: Promise<TtsModel[]> } | undefined;

function remoteTtsModels(): TtsModel[] {
  return remoteModelsScope?.() ? cachedRemoteTtsModels ?? [] : [];
}

export async function fetchRemoteTtsProviders(forceRefresh = false): Promise<TtsModel[]> {
  if (!forceRefresh && cachedRemoteTtsModels && remoteModelsScope?.()) return cachedRemoteTtsModels;
  if (remoteProvidersFetch?.scope()) return remoteProvidersFetch.done;

  const scope = captureDesktopRequestScope();
  const done = (async () => {
    try {
      const { fetchTtsProviders } = await import('./api');
      if (!scope()) return [];
      const { providers } = await fetchTtsProviders(scope);
      if (!scope()) return [];
      remoteModelsScope = scope;
      cachedRemoteTtsModels = providers
        .filter(provider => provider.id && provider.name && !isLocalTtsModel(provider.id))
        .map(provider => ({
          id: provider.id,
          name: provider.name,
          streamedAudio: provider.streamedAudio,
          voices: provider.voices.map(voice => ({
            id: voice.id,
            name: voice.name,
            lang: voice.language || voice.accents?.find(accent => accent.is_native)?.locale || '',
            description: voice.description, tagline: voice.tagline, gender: voice.gender,
            country: voice.country, accents: voice.accents,
          })),
        }))
        .filter(provider => provider.voices.length > 0);
      return cachedRemoteTtsModels;
    } catch (err) {
      console.error('[TTS] failed to fetch remote providers:', err);
      throw err;
    } finally {
      if (remoteProvidersFetch?.scope === scope) remoteProvidersFetch = undefined;
    }
  })();

  remoteProvidersFetch = { scope, done };
  return done;
}

export function isLocalTtsModel(modelId: string): boolean {
  return modelId === 'builtin' || isLocalSpeechEngine(modelId);
}

export function isServerSpeechModel(id: string): boolean {
  return !isLocalTtsModel(id) && (id === 'cartesia' || selectedServerVoice()?.modelId === id
    || remoteTtsModels().some(model => model.id === id && model.streamedAudio === true));
}

export function getTtsModels(): TtsModel[] {
  const builtinVoices = getBuiltinVoices();
  const localModels = getLocalTtsModels();
  const builtin = {
    id: 'builtin',
    name: i18n.t('tts.builtin'),
    voices: builtinVoices.length > 0
      ? builtinVoices
      : [{ id: '__default', name: i18n.t('tts.defaultVoice'), lang: 'ru-RU' }],
  };
  return [...localModels.filter(model => model.id === DEFAULT_LOCAL_VOICE.modelId), builtin,
    ...localModels.filter(model => model.id !== DEFAULT_LOCAL_VOICE.modelId), ...remoteTtsModels()];
}

export function getVoicesForModel(modelId: string): TtsVoice[] {
  const model = getTtsModels().find((m) => m.id === modelId);
  return model?.voices ?? [];
}

// ── Playback state ──────────────────────────────────────────────────────

let playingId: number | null = null;
let playbackScopeCurrent = () => true;
let playbackStatus: TtsPlaybackState['status'] = 'idle';
let paused = false;
let ready = false;
let provider: 'builtin' | 'buffer' = 'builtin';
type LiveSpeechOwner = { silence: () => void; isHeld: () => boolean };
let livePlayback: LiveSpeechOwner | null = null;
let livePlaybackTail = Promise.resolve();
const livePlaybackQueue = new Set<LiveSpeechOwner>();

function silenceLivePlayback() {
  livePlayback = null;
  for (const owner of livePlaybackQueue) owner.silence();
}
/** Generation ticket — incremented on every stop, so stale generation results are discarded. */
let generationTicket = 0;
const listeners = new Set<Listener>();
const levelListeners = new Set<() => void>();
let levelTimer: ReturnType<typeof setInterval> | undefined;
let playbackLevel: number | null = null;

function publishPlaybackLevel(level: number | null) {
  if (level === playbackLevel) return;
  playbackLevel = level;
  for (const listener of [...levelListeners]) listener();
}

function syncPlaybackMeter() {
  const active = levelListeners.size > 0 && provider === 'buffer' && playbackStatus === 'playing';
  if (!active) {
    if (levelTimer !== undefined) clearInterval(levelTimer);
    levelTimer = undefined;
    publishPlaybackLevel(null);
    return;
  }
  if (levelTimer !== undefined) return;
  const sample = () => {
    const level = audioManager.readPlaybackLevel();
    publishPlaybackLevel(level === null ? null : Math.round(level * 100) / 100);
  };
  levelTimer = setInterval(sample, 80);
  sample();
}

export function ttsGetPlaybackLevel(messageId: number): number | null {
  return playbackStatus === 'playing' && playingId === messageId ? playbackLevel : null;
}

export function ttsSubscribePlaybackLevel(listener: () => void) {
  levelListeners.add(listener);
  syncPlaybackMeter();
  return () => {
    levelListeners.delete(listener);
    syncPlaybackMeter();
  };
}

function notify() {
  if (playingId === null && !livePlayback) { playbackStatus = 'idle'; paused = false; ready = false; }
  const state = ttsGetPlaybackState();
  listeners.forEach((fn) => fn(playingId, state));
  syncPlaybackMeter();
}
export function ttsGetPlaybackState(): TtsPlaybackState { return { messageId: playingId, status: playbackStatus }; }
const playbackPaused = () => paused || livePlayback?.isHeld() === true;
export async function ttsPause(): Promise<void> {
  if ((playingId === null && !livePlayback) || paused) return;
  paused = true; playbackStatus = 'paused'; notify();
  if (provider === 'builtin') speechSynthesis.pause();
  else if (ready || livePlayback) await audioManager.pause();
}
export async function ttsResume(): Promise<void> {
  if ((playingId === null && !livePlayback) || !paused) return;
  paused = false;
  if (livePlayback?.isHeld()) return;
  playbackStatus = ready ? 'playing' : 'loading'; notify();
  if (provider === 'builtin') speechSynthesis.resume();
  else await audioManager.resume();
}
function playbackStarted() { ready = true; playbackStatus = playbackPaused() ? 'paused' : 'playing'; notify(); }

export function ttsSubscribe(fn: Listener): () => void {
  listeners.add(fn);
  fn(playingId, ttsGetPlaybackState());
  return () => { listeners.delete(fn); };
}

export function ttsIsPlaying(): number | null {
  return playingId;
}

// ── Text cleaning ──────────────────────────────────────────────────────

export function cleanText(raw: string): string {
  let t = raw;
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  t = t.replace(/(\*{1,3}|_{1,3})(.*?)\1/g, '$2');
  t = t.replace(/```[\s\S]*?```/g, '');
  t = t.replace(/`([^`]+)`/g, '$1');
  t = t.replace(/^#{1,6}\s+/gm, '');
  // Give unpunctuated Markdown list items a spoken boundary before folding newlines.
  t = t.replace(/([^\s.!?…。！？:;])[ \t]*\r?\n(?=[ \t]*[-+*][ \t]+\S)/gu, '$1.\n')
    .replace(/^[ \t]*[-+*][ \t]+/gm, '');
  t = t.replace(/([.!?…。！？]["»”’)\]]*)[ \t]*\n(?:[ \t]*\n)+/gu, '$1 ')
    .replace(/\n{2,}/g, '. ').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

function normalizeVoiceLanguage(language: string | undefined): string {
  return `${language || ''}`.trim().replace(/_/g, '-') || 'en';
}

function getVoiceLanguage(modelId: string, voiceId: string): string {
  const voice = getVoicesForModel(modelId).find((item) => item.id === voiceId);
  if (voice?.lang) return normalizeVoiceLanguage(voice.lang);
  const persisted = selectedServerVoice();
  if (persisted?.modelId === modelId && persisted.voiceId === voiceId && persisted.lang) {
    return normalizeVoiceLanguage(persisted.lang);
  }
  return isServerSpeechModel(modelId)
    ? normalizeVoiceLanguage(i18n.resolvedLanguage || i18n.language).split('-')[0]
    : 'en';
}

function getPreviewText(language: string): string {
  const normalizedLanguage = normalizeVoiceLanguage(language).toLowerCase();
  const baseLanguage = normalizedLanguage.split('-')[0];
  const locale = baseLanguage === 'pt'
    ? 'pt-BR'
    : baseLanguage === 'zh'
      ? 'zh-CN'
      : baseLanguage;
  const samples = typeof __TTS_PREVIEW_TEXTS__ === 'undefined' ? undefined : __TTS_PREVIEW_TEXTS__;
  if (samples?.[locale]) return samples[locale];
  const fallbackText = i18n.getFixedT('en')('tts.previewText', {
    defaultValue: 'Hello, I am Chatter!',
  });
  return i18n.getFixedT(locale)('tts.previewText', { defaultValue: fallbackText });
}

// ── Stop all playback ──────────────────────────────────────────────────

export const isLocalSpeechEngine = isLocalSpeechId;
const localStreams = new Map<LocalSpeechProcessId, string>();

function cancelLocalSpeech() {
  for (const [engine, id] of localStreams) void window.electronAPI.localSpeechStop(engine, id).catch(() => {});
  localStreams.clear();
}

export async function unloadSpeechProcess(engine: string, pid: number): Promise<void> {
  const process = engine as LocalSpeechProcessId;
  const stream = localStreams.get(process);
  const result = await window.electronAPI.stopSpeechProcess(engine, pid);
  // The player can still have PCM queued after the worker finishes synthesizing.
  if (!result.stopped || !stream || stream !== localStreams.get(process)) return;
  if (previewPlaying) ttsStopPreview();
  else await ttsStop();
}

type SpeechPcm = { bytes: Uint8Array; sampleRate: number };

async function* localSpeechFrames(engine: LocalSpeechProcessId, text: string, voice: string): AsyncGenerator<SpeechPcm, void> {
  const id = crypto.randomUUID();
  localStreams.set(engine, id);
  let start: { voice: string; text: string } | undefined = { voice, text };
  try {
    // Keep an existing Piper preference across the move to on-demand downloads.
    if (engine === 'piper' && !(await window.electronAPI.localVoicePackageStatus(engine)).installed) {
      if (localStreams.get(engine) !== id) return;
      localStreams.delete(engine);
      const fallback = new Map([['irina', 'ru:olga'], ['hfc_male', 'en:otis'], ['hfc_female', 'en:eleanor']]);
      return yield* localSpeechFrames('kitten-nano', text, fallback.get(voice) ?? DEFAULT_LOCAL_VOICE.voiceId);
    }
    while (localStreams.get(engine) === id) {
      const block = await window.electronAPI.localSpeechPull(engine, id, start);
      if (!block || localStreams.get(engine) !== id) return;
      start = undefined;
      yield block;
    }
  } finally {
    if (localStreams.get(engine) === id) {
      localStreams.delete(engine);
      void window.electronAPI.localSpeechStop(engine, id).catch(() => {});
    }
  }
}

async function playLocalSpeech(engine: LocalSpeechId, text: string, voice: string, volume: number, onStart?: () => void, shouldPause?: () => boolean) {
  const frames = localSpeechFrames(engine, text, voice);
  try {
    await audioManager.playPcmStream(async () => {
      const frame = await frames.next();
      return frame.done ? null : frame.value;
    }, volume, onStart, shouldPause);
  } finally { await frames.return(); }
}

async function speakLocal(engine: LocalSpeechId, messageId: number, text: string, settings: TtsSettings, onError?: (error: Error) => void) {
  const ticket = ++generationTicket;
  playbackScopeCurrent = captureDesktopRequestScope();
  provider = 'buffer'; ready = false; paused = false; playbackStatus = 'loading';
  playingId = messageId;
  notify();
  try {
    await audioManager.stopWithFade(150);
    if (generationTicket !== ticket) return;
    await playLocalSpeech(engine, text, settings.voiceId, settings.volume, playbackStarted, () => paused);
  } catch (error) {
    if (generationTicket === ticket) {
      console.error('[TTS:' + engine + ']', error);
      onError?.(error instanceof Error ? error : Error(String(error)));
    }
  } finally {
    if (ticket === generationTicket) { playingId = null; notify(); }
  }
}

export function ttsStop(): Promise<void> {
  silenceLivePlayback();
  return stopCurrentAudio();
}

function cancelBuiltinSpeech() {
  speechSynthesis.cancel();
  if (speechSynthesis.paused) speechSynthesis.resume();
}

async function stopCurrentAudio() {
  cancelLocalSpeech();
  generationTicket++; // invalidate any in-flight generation
  playingId = null;
  notify();
  cancelBuiltinSpeech();
  await audioManager.stopWithFade(150);
}

// ── Cartesia: generate via backend API and play ────────────────────────

async function playSavedSpeech(url: string, volume: number, current: () => boolean) {
  const audio = await fetchAudioBuffer(url);
  if (!current()) return;
  await audioManager.playBuffer(audio, volume, false, () => { if (current()) playbackStarted(); }, () => paused, true);
}

export function supportsParallelSpeech(model: string) {
  return model.startsWith('openrouter:') || model.startsWith('elevenlabs:');
}

function phraseOptions(model: string, settings: TtsSettings) {
  return supportsParallelSpeech(model) && settings.parallelPhrases ? { parallel_phrases: true } : {};
}

async function playServerSpeechRequest(request: ServerTtsStreamRequest, volume: number, current: () => boolean,
  scopeCurrent: () => boolean, onAudio?: (audio: MessageAudio) => void) {
  const frames = streamServerTts(request, scopeCurrent);
  let receivedAudio = false;
  let ended = false;
  let saved: MessageAudio | undefined;
  const read = async () => {
    if (ended) return null;
    if (!scopeCurrent()) {
      ended = true;
      await frames.return(undefined);
      return null;
    }
    try {
      const frame = await frames.next();
      if (!scopeCurrent()) {
        ended = true;
        await frames.return(undefined);
        return null;
      }
      if (!frame.done) {
        receivedAudio = true;
        return frame.value;
      }
      ended = true;
      saved = frame.value;
      if (saved && scopeCurrent()) onAudio?.(saved);
      return null;
    } catch (error) {
      ended = true;
      throw error;
    }
  };
  try {
    if (current()) await audioManager.playPcmStream(read, volume, () => { if (current()) playbackStarted(); }, () => paused);
  } finally {
    // Playback and a requested take have separate lifetimes. Drain after mute or replacement
    // so the server can complete the take and report its saved audio without buffering it here.
    while (!ended && await read()) { /* discard PCM */ }
  }
  if (!receivedAudio && saved?.url && current()) await playSavedSpeech(saved.url, volume, current);
}

const latestServerSpeechRequest = new Map<number, number>();
const liveFinalizations = new Map<string, { scopeCurrent: () => boolean; done: Promise<MessageAudio | undefined> }>();
const finalizationKey = (messageId: number, text: string) => JSON.stringify([messageId, text]);

async function speakServer(
  messageId: number,
  text: string,
  settings: TtsSettings,
  existingAudio: MessageAudio | null | undefined,
  options: { regenerate?: boolean; messageContent?: string; onError?: (error: Error) => void },
  onAudioGenerated?: (messageId: number, audio: MessageAudio) => void,
): Promise<void> {
  const ticket = ++generationTicket;
  const scopeCurrent = captureDesktopRequestScope();
  playbackScopeCurrent = scopeCurrent;
  const current = () => scopeCurrent() && ticket === generationTicket;
  const finalization = liveFinalizations.get(finalizationKey(messageId, text));
  provider = 'buffer'; paused = false; ready = false; playbackStatus = 'loading';
  playingId = messageId;
  notify();
  latestServerSpeechRequest.set(messageId, ticket);
  try {
    await audioManager.stopWithFade(150);
    if (finalization?.scopeCurrent()) {
      const audio = await finalization.done;
      if (!current()) return;
      if (!options.regenerate && audio?.url) {
        await playSavedSpeech(audio.url, settings.volume, current);
        return;
      }
    }
    if (!scopeCurrent()) return;
    if (existingAudio?.url && !options.regenerate && (!existingAudio.source_text || existingAudio.source_text === text)) {
      if (current()) await playSavedSpeech(existingAudio.url, settings.volume, current);
    } else {
      await playServerSpeechRequest({ provider: settings.modelId, text, voice_id: settings.voiceId,
        ...phraseOptions(settings.modelId, settings),
        language: getVoiceLanguage(settings.modelId, settings.voiceId),
        message_id: messageId, message_content: options.messageContent, regenerate: options.regenerate }, settings.volume, current, scopeCurrent, audio => {
        if (latestServerSpeechRequest.get(messageId) === ticket) onAudioGenerated?.(messageId, audio);
      });
    }
  } catch (error) {
    if (current()) {
      console.error('[TTS:' + settings.modelId + ']', error);
      options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  } finally {
    if (latestServerSpeechRequest.get(messageId) === ticket) latestServerSpeechRequest.delete(messageId);
    if (ticket === generationTicket) { playingId = null; notify(); }
  }
}

export function createLiveSpeechPlayback(liveId: string, onError?: () => void) {
  const scopeCurrent = captureDesktopRequestScope();
  const settings = loadSettings();
  const model = settings.modelId;
  const server = isServerSpeechModel(model);
  const local = isLocalSpeechEngine(model);
  const language = server ? getVoiceLanguage(model, settings.voiceId) : '';
  let parallel: boolean | undefined = local && synthesisProcess(model, 1) !== model ? undefined : false;
  let stopped = false;
  let cancelled = false;
  let started = false;
  let sealed = false;
  let held = false;
  const playedPhrases: string[] = [];
  let partIndex = 0;
  let readyToPlay = Promise.resolve();
  let queued = Promise.resolve();
  let finishing: Promise<MessageAudio | undefined> | undefined;
  let finishBuiltin: (() => void) | undefined;
  let releasePlayback: (() => void) | undefined;
  let completedMessageId: number | null = null;
  let wakeReader: (() => void) | undefined;
  type QueuedPhrase = {
    part: number;
    text: string;
    speech?: string;
    reader?: ReadableStreamDefaultReader<SpeechPcm>;
    canFollow?: boolean;
    delivered?: boolean;
    complete?: boolean;
    playedBlock?: boolean;
    playingBlocks: number;
  };
  const pcmParts: QueuedPhrase[] = [];
  const transport = new AbortController();
  let pcmActive = false;
  let draining = false;
  const wake = () => { wakeReader?.(); wakeReader = undefined; };
  const submitted = new Set<number>();
  const release = () => {
    livePlaybackQueue.delete(owner);
    releasePlayback?.();
  };
  const owner: LiveSpeechOwner = { isHeld: () => held, silence: () => {
    stopped = true;
    if (cancelled || local) cancelPrepared();
    else preparePcm();
    wake();
    finishBuiltin?.();
    release();
  } };
  const current = () => scopeCurrent() && livePlayback === owner;
  const applyHold = async () => {
    if (!current() || stopped) return;
    const shouldPause = playbackPaused();
    playbackStatus = shouldPause ? 'paused' : ready ? 'playing' : 'loading';
    notify();
    if (provider === 'builtin') {
      if (shouldPause) speechSynthesis.pause();
      else speechSynthesis.resume();
    } else if (shouldPause) await audioManager.pause();
    else await audioManager.resume();
  };
  const setHeld = (value: boolean) => {
    if (held === value || stopped) return;
    held = value;
    if (!paused) void applyHold().catch(error => console.error('[TTS] live speech pause:', error));
    wake();
  };
  const start = () => {
    started = true;
    const predecessor = livePlaybackTail;
    const released = new Promise<void>(resolve => { releasePlayback = resolve; });
    livePlaybackQueue.add(owner);
    livePlaybackTail = predecessor.then(() => released);
    readyToPlay = predecessor.then(async () => {
      if (stopped || !scopeCurrent()) { owner.silence(); return; }
      if (previewPlaying) stopPreviewPlayback();
      const stopPrevious = stopCurrentAudio();
      livePlayback = owner;
      playbackScopeCurrent = scopeCurrent;
      playingId = completedMessageId;
      provider = local || server ? 'buffer' : 'builtin';
      ready = false;
      playbackStatus = held ? 'paused' : 'loading';
      notify();
      await stopPrevious;
      if (held) await applyHold();
    });
  };
  const playBuiltin = (text: string) => new Promise<void>(resolve => {
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = pickBuiltinVoice(settings.voiceId);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || i18n.resolvedLanguage || i18n.language || 'en';
    utterance.volume = settings.volume;
    const finish = () => { finishBuiltin = undefined; resolve(); };
    finishBuiltin = finish;
    utterance.onstart = () => { if (current()) playbackStarted(); };
    utterance.onend = () => {
      if (!stopped && current() && settings.volume > 0) playedPhrases.push(text);
      finish();
    };
    utterance.onerror = finish;
    speechSynthesis.speak(utterance);
  });

  let pcmStarted = false;
  async function* serverPhrase({ part, text, speech }: QueuedPhrase, onOpen: () => void) {
    const request = { provider: model, text, voice_id: settings.voiceId, language, live_id: liveId, part,
      ...(speech ? { speech_text: speech } : {}),
      ...phraseOptions(model, settings) };
    const options = { onOpen, signal: transport.signal };
    try {
      yield* streamServerTts(request, scopeCurrent, options);
    } catch (error) {
      const code = (error as { message?: string } | null)?.message;
      if (cancelled || transport.signal.aborted || !scopeCurrent() || !['tts_generation_error', 'tts_invalid_audio', 'tts_stream_incomplete'].includes(code ?? '')) throw error;
      // The failed part is missing from the server recording. Recover the whole
      // phrase under the same index before reading anything else from the queue.
      yield* streamServerTts({ ...request, recover_phrase: true }, scopeCurrent, options);
    }
  }
  function cancelPrepared() {
    pcmActive = false;
    transport.abort();
    for (const phrase of pcmParts) void phrase.reader?.cancel().catch(() => {});
    pcmParts.length = 0;
    wake();
  }

  function preparePcm() {
    if (!pcmActive || cancelled || !scopeCurrent() || (local && stopped)) return;
    while (pcmParts[0]?.delivered && (stopped || draining || pcmParts[0].playingBlocks === 0)) {
      const phrase = pcmParts.shift()!;
      if (!stopped && !draining && current() && phrase.complete && phrase.playedBlock && settings.volume > 0) {
        playedPhrases.push(phrase.text);
      }
    }
    // Keep only the audible phrase and its immediate successor in synthesis,
    // even while paused. Text farther ahead stays cheap and cancellable.
    for (const [index, phrase] of pcmParts.slice(0, 2).entries()) {
      if (phrase.reader) continue;
      if (phrase.part > 0 && parallel === undefined) break;
      if (index && !parallel && !pcmParts[index - 1].canFollow) break;
      const allowNext = () => {
        if (phrase.canFollow) return;
        phrase.canFollow = true;
        preparePcm();
      };
      const frames = local ? localSpeechFrames(parallel ? synthesisProcess(model, phrase.part) : model, phrase.text, settings.voiceId)
        : serverPhrase(phrase, allowNext);
      phrase.reader = new ReadableStream<SpeechPcm>({
        async pull(controller) {
          if (!scopeCurrent() || transport.signal.aborted) {
            controller.close();
            await frames.return(undefined);
            return;
          }
          const frame = await frames.next();
          if (transport.signal.aborted) return;
          if (frame.done) {
            submitted.add(phrase.part);
            controller.close();
            // A local worker has one synthesis stream. Reuse it as soon as it
            // finishes producing PCM, independently of physical playback.
            allowNext();
          } else controller.enqueue(frame.value);
        },
        async cancel() { await frames.return(undefined); },
      }, { highWaterMark: 3, size: block => block.bytes.byteLength / (2 * block.sampleRate) }).getReader();
    }
    wake();
  }
  const playPcm = async () => {
    await readyToPlay;
    pcmActive = true;
    if (parallel === undefined && local && current() && !stopped) {
      void window.electronAPI.allowParallelSpeech(model).catch(() => false).then(allowed => {
        parallel = allowed;
        preparePcm();
      });
    }
    preparePcm();
    const read = async (discard: boolean) => {
      while (!cancelled && scopeCurrent() && (discard || current())) {
        const phrase = pcmParts.find(item => !item.delivered);
        if (!phrase?.reader) {
          if (!phrase && sealed) return null;
          await new Promise<void>(resolve => { wakeReader = resolve; });
          continue;
        }
        try {
          const frame = await phrase.reader.read();
          if (!scopeCurrent()) return null;
          if (!frame.done) {
            if (discard || stopped) continue;
            phrase.playingBlocks++;
            return { ...frame.value, onEnded: () => {
              phrase.playingBlocks--;
              phrase.playedBlock = true;
              preparePcm();
            } };
          }
          phrase.complete = true;
        } catch (error) {
          if (!cancelled && scopeCurrent() && (server || current())) console.error('[TTS] live speech:', error);
          if (server) {
            if (!cancelled && !stopped && current()) onError?.();
            cancelled = true;
            return null;
          }
        }
        phrase.delivered = true;
        phrase.canFollow = true;
        preparePcm();
      }
      return null;
    };
    try {
      if (current()) await audioManager.playPcmStream(() => read(false), settings.volume,
        () => { if (current()) playbackStarted(); }, playbackPaused);
    } finally {
      try {
        if (server) {
          draining = true;
          preparePcm();
          await read(true); // Drain through the final phrase without playing it.
        }
      } finally { cancelPrepared(); }
    }
  };

  return {
    hold: () => setHeld(true),
    resume: () => setHeld(false),
    getPlayedText: () => playedPhrases.join(' '),
    playbackPhase: () => !stopped && current() && playbackStatus === 'playing' ? 'playing' as const
      : livePlaybackQueue.has(owner) && !stopped ? 'pending' as const : 'idle' as const,
    enqueue(rawPhrase: string, speech?: string): number {
      const text = cleanText(rawPhrase);
      if (cancelled || !scopeCurrent() || !text || sealed || (server && partIndex >= 128)) return -1;
      const part = partIndex++;
      if (!started && !stopped) start();
      if (local || server) {
        pcmParts.push({ part, text, speech, playingBlocks: 0 });
        preparePcm();
        wake();
        if (!pcmStarted) {
          pcmStarted = true;
          queued = playPcm().catch(error => { console.error('[TTS] live playback:', error); });
        }
      } else {
        queued = queued.then(async () => {
          await readyToPlay;
          while (held && current() && !stopped) await new Promise<void>(resolve => { wakeReader = resolve; });
          if (current()) await playBuiltin(text);
        });
      }
      return part;
    },
    finish(messageId: number, finalRawText: string, finalParts: number[], messageContent?: string): Promise<MessageAudio | undefined> {
      if (finishing) return finishing;
      sealed = true;
      wake();
      completedMessageId = messageId;
      if (current()) { playingId = messageId; notify(); }
      const text = cleanText(finalRawText);
      const parts = [...finalParts];
      const canSave = !cancelled && server && Boolean(text) && parts.length > 0 && scopeCurrent();
      const key = finalizationKey(messageId, text);
      finishing = queued.then(async () => {
        if (livePlayback === owner) { livePlayback = null; playingId = null; notify(); }
        release();
        if (!canSave || !scopeCurrent() || parts.some(part => !submitted.has(part))) return;
        const audio = await finishServerTtsStream(liveId, messageId, text, parts, messageContent, scopeCurrent);
        if (scopeCurrent()) return audio;
      }).catch(error => {
        if (scopeCurrent()) console.error('[TTS] could not save live speech:', error);
        return undefined;
      }).finally(() => {
        if (liveFinalizations.get(key)?.done === finishing) liveFinalizations.delete(key);
      });
      if (canSave) liveFinalizations.set(key, { scopeCurrent, done: finishing });
      return finishing;
    },
    stop() {
      if (!finishing) cancelled = true;
      if (livePlayback === owner) {
        livePlayback = null;
        owner.silence();
        void stopCurrentAudio();
      } else owner.silence();
    },
  };
}

// ── Core speak ─────────────────────────────────────────────────────────

export function ttsSpeak(
  messageId: number,
  rawText: string,
  audio?: MessageAudio | null,
  onAudioGenerated?: (messageId: number, audio: MessageAudio) => void,
  options?: { regenerate?: boolean; messageContent?: string; onError?: (error: Error) => void },
): void {
  if (playingId === messageId && playbackScopeCurrent() && !options?.regenerate) {
    ttsStop();
    return;
  }

  const text = cleanText(rawText);
  if (!text) return;

  const settings = loadSettings();

  if (previewPlaying) stopPreviewPlayback();
  silenceLivePlayback();
  cancelLocalSpeech();
  cancelBuiltinSpeech();
  if (isLocalSpeechEngine(settings.modelId)) {
    void speakLocal(settings.modelId, messageId, text, settings, options?.onError);
    return;
  }

  if (isServerSpeechModel(settings.modelId)) {
    void speakServer(messageId, text, settings, audio, options ?? {}, onAudioGenerated);
    return;
  }

  // Builtin (SpeechSynthesis) — synchronous API
  audioManager.abort();
  const ticket = ++generationTicket;
  playbackScopeCurrent = captureDesktopRequestScope();
  provider = 'builtin'; paused = false; ready = false; playbackStatus = 'loading';

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 1.0;
  utterance.pitch = 1.0;

  const voice = pickBuiltinVoice(settings.voiceId);
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  } else {
    utterance.lang = i18n.resolvedLanguage || i18n.language || 'en';
  }

  utterance.onstart = () => { if (ticket === generationTicket) playbackStarted(); };
  utterance.onend = () => {
    if (ticket === generationTicket && playingId === messageId) { playingId = null; notify(); }
  };
  utterance.onerror = (e) => {
    if (e.error !== 'interrupted' && e.error !== 'canceled') {
      console.error('[TTS] Speech error:', e.error);
    }
    if (ticket === generationTicket && playingId === messageId) { playingId = null; notify(); }
  };

  playingId = messageId;
  notify();
  speechSynthesis.speak(utterance);
}

function pickBuiltinVoice(voiceId: string): SpeechSynthesisVoice | null {
  const sv = speechSynthesis.getVoices();
  if (voiceId) {
    const found = sv.find((v) => v.voiceURI === voiceId);
    if (found) return found;
  }
  const interfaceLanguage = `${i18n.resolvedLanguage || i18n.language || 'en'}`.toLowerCase().split('-')[0];
  return sv.find((voice) => voice.lang.toLowerCase().startsWith(interfaceLanguage))
    ?? sv.find((voice) => voice.default)
    ?? sv[0]
    ?? null;
}

// ── Preview (for settings) ─────────────────────────────────────────────

let previewPlaying = false;
let previewTicket = 0;
let finishBuiltinPreview: (() => void) | null = null;
let serverPreview: AbortController | undefined;

function stopPreviewPlayback(): void {
  if (previewPlaying) cancelLocalSpeech();
  previewTicket++;
  serverPreview?.abort();
  serverPreview = undefined;
  finishBuiltinPreview?.(); finishBuiltinPreview = null;
  speechSynthesis.cancel();
  audioManager.abort();
  previewPlaying = false;
}

export async function ttsPreview(modelId: string, voiceId: string, options?: { volume?: number; signal?: AbortSignal; throwOnError?: boolean }): Promise<void> {
  if (playingId !== null || livePlayback) void ttsStop();
  stopPreviewPlayback();
  if (options?.signal?.aborted) return;
  const ticket = previewTicket;
  const current = () => ticket === previewTicket && !options?.signal?.aborted;
  const cancel = () => { if (ticket === previewTicket) stopPreviewPlayback(); };
  options?.signal?.addEventListener('abort', cancel, { once: true });
  previewPlaying = true;
  const volume = Math.max(0, Math.min(1, options?.volume ?? loadSettings().volume));
  try {
    if (isLocalSpeechEngine(modelId)) {
      if (!cachedLocalSpeechModels) {
        await fetchLocalTtsModels();
        if (!current()) return;
      }
      await playLocalSpeech(modelId, getPreviewText(getVoiceLanguage(modelId, voiceId)), voiceId, volume);
      return;
    }
    if (modelId === 'cartesia') {
      const { fetchTtsVoicePreview } = await import('./api');
      const language = getVoiceLanguage(modelId, voiceId);
      const text = getPreviewText(language);
      const result = await fetchTtsVoicePreview(voiceId, language, text);
      if (!current()) return;
      const audioBuffer = await fetchAudioBuffer(result.audio_url);
      if (!current()) return;
      await audioManager.playBuffer(audioBuffer, volume);
      return;
    }
    if (isServerSpeechModel(modelId)) {
      const transport = new AbortController();
      serverPreview = transport;
      const scopeCurrent = captureDesktopRequestScope();
      const language = getVoiceLanguage(modelId, voiceId);
      const frames = streamServerTts({ provider: modelId, voice_id: voiceId, language, text: getPreviewText(language),
        ...phraseOptions(modelId, loadSettings()) },
        scopeCurrent, { signal: transport.signal });
      try {
        await audioManager.playPcmStream(async () => {
          if (!current() || !scopeCurrent()) return null;
          const frame = await frames.next();
          return frame.done || !current() || !scopeCurrent() ? null : frame.value;
        }, volume);
      } finally {
        transport.abort();
        if (serverPreview === transport) serverPreview = undefined;
        await frames.return(undefined);
      }
      return;
    }
    if (modelId !== 'builtin') throw new Error('tts_preview_unsupported');
    const voice = pickBuiltinVoice(voiceId);
    const language = normalizeVoiceLanguage(voice?.lang || i18n.resolvedLanguage || i18n.language);
    const utterance = new SpeechSynthesisUtterance(getPreviewText(language));
    utterance.lang = voice?.lang || language;
    utterance.rate = 1.0; utterance.pitch = 1.0; utterance.volume = volume;
    if (voice) utterance.voice = voice;
    await new Promise<void>((resolve, reject) => {
      finishBuiltinPreview = resolve;
      utterance.onend = () => resolve();
      utterance.onerror = event => event.error === 'interrupted' || event.error === 'canceled' ? resolve() : reject(new Error(event.error));
      speechSynthesis.speak(utterance);
    });
  } catch (error) {
    if (current()) {
      console.error('[TTS] preview error:', error);
      if (options?.throwOnError) throw error;
    }
  } finally {
    options?.signal?.removeEventListener('abort', cancel);
    if (ticket === previewTicket) { previewPlaying = false; finishBuiltinPreview = null; }
  }
}

export function ttsStopPreview(): void {
  stopPreviewPlayback();
}

export function ttsIsPreviewPlaying(): boolean {
  return previewPlaying;
}

// ── Sound effects (notification beeps etc.) ──────────────────────────────

function getAudioMimeType(filename: string): string {
  if (/\.wav$/i.test(filename)) return 'audio/wav';
  if (/\.ogg$/i.test(filename)) return 'audio/ogg';
  return 'audio/mpeg';
}

export async function playSfx(filename: string): Promise<void> {
  try {
    const buffer = await window.electronAPI.readSoundFile(filename);
    if (!buffer) {
      console.error('[SFX] sound file not found:', filename);
      return;
    }

    const raw = buffer instanceof ArrayBuffer
      ? buffer
      : new Uint8Array(buffer as unknown as Iterable<number>).buffer as ArrayBuffer;
    const blob = new Blob([raw], { type: getAudioMimeType(filename) });
    const url = URL.createObjectURL(blob);
    const { sfxVolume } = loadSettings();
    const audio = new Audio(url);
    audio.volume = sfxVolume;

    const revoke = () => URL.revokeObjectURL(url);
    audio.addEventListener('ended', revoke, { once: true });
    audio.addEventListener('error', revoke, { once: true });

    await audio.play();
  } catch (err) {
    console.error('[SFX] play error:', err);
  }
}

// ── Settings helpers ───────────────────────────────────────────────────

export function getTtsSettings(): TtsSettings {
  const { serverVoice: _serverVoice, ...settings } = loadSettings();
  return settings;
}

let warmupSyncStarted = false;

/** The primary renderer owns the shared engine configuration. */
export function initializeSpeechWarmupSync(): void {
  if (warmupSyncStarted || typeof window.electronAPI?.configureSpeechWarmup !== 'function') return;
  warmupSyncStarted = true;
  let previous: Parameters<Window['electronAPI']['configureSpeechWarmup']>[0] | undefined;
  const sync = () => {
    const { modelId: engine, voiceId: voice, warmOnStartup } = loadSettings();
    if (previous?.engine === engine && previous.voice === voice && previous.warmOnStartup === warmOnStartup) return;
    previous = { engine, voice, warmOnStartup };
    void window.electronAPI.configureSpeechWarmup(previous).catch(error => console.warn('[TTS] warmup configuration failed:', error));
  };
  window.addEventListener('chatter-voice-settings-changed', sync);
  window.addEventListener('storage', (event) => {
    if (event.storageArea === localStorage && (event.key === STORAGE_KEY || event.key === null)) sync();
  });
  sync();
}

export function setTtsSettings(s: TtsSettings): void {
  const previous = loadSettings();
  saveSettings(s);
  const onlyPreferenceChanged = (previous.warmOnStartup !== s.warmOnStartup || previous.parallelPhrases !== s.parallelPhrases)
    && previous.modelId === s.modelId && previous.voiceId === s.voiceId
    && previous.volume === s.volume && previous.sfxVolume === s.sfxVolume;
  if (!onlyPreferenceChanged) {
    if (previewPlaying) ttsStopPreview();
    void ttsStop();
  }
  window.dispatchEvent(new Event('chatter-voice-settings-changed'));
}

// ── Init: listen for voiceschanged ─────────────────────────────────────

if (typeof speechSynthesis !== 'undefined' && speechSynthesis.addEventListener) {
  speechSynthesis.addEventListener('voiceschanged', () => {
    cachedBuiltinVoices = null;
  });
}
