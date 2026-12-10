/**
 * Text-to-Speech service.
 *
 * Architecture:
 *   - TTS models: abstraction layer. Supports:
 *     1. Native engines — local streaming PCM via Electron IPC → Web Audio API
 *     2. "builtin"  — Chromium SpeechSynthesis (0 deps)
 *     3. "cartesia" — Cartesia.ai cloud TTS via backend proxy → MP3 → Web Audio API
 *   - Each model has its own list of voices.
 *   - User selection (model + voice + volume) persisted in localStorage.
 *   - Piper + Cartesia playback use ChatterAudioManager for smooth fade-in/fade-out.
 *
 * Single global state — only one utterance plays at a time.
 */

import { DEFAULT_LOCAL_VOICE, LOCAL_SPEECH_MODELS, isLocalSpeechId, type LocalSpeechId, type LocalSpeechModelInfo } from '../../main/local-speech-catalog';
import { voiceLanguageLabel } from './tts-voices';
import { audioManager } from './audioManager';
import i18n from '../i18n';
import { generateTts, fetchAudioBuffer } from './api';
import type { MessageAudio } from './api';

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
}

// ── Config ──────────────────────────────────────────────────────────────

const STORAGE_KEY = 'chatter_tts_settings';

export interface TtsSettings {
  modelId: string;
  voiceId: string;
  volume: number;
  sfxVolume: number;
  warmOnStartup: boolean;
}

const DEFAULT_TTS_SETTINGS: TtsSettings = {
  ...DEFAULT_LOCAL_VOICE, volume: 0.3, sfxVolume: 0.3, warmOnStartup: false,
};

function loadSettings(): TtsSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_TTS_SETTINGS, ...parsed, warmOnStartup: parsed?.warmOnStartup === true };
    }
  } catch {}
  return { ...DEFAULT_TTS_SETTINGS };
}

function saveSettings(s: TtsSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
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
let remoteProvidersFetchPromise: Promise<TtsModel[]> | null = null;

export async function fetchRemoteTtsProviders(forceRefresh = false): Promise<TtsModel[]> {
  if (!forceRefresh && cachedRemoteTtsModels) return cachedRemoteTtsModels;
  if (remoteProvidersFetchPromise) return remoteProvidersFetchPromise;

  remoteProvidersFetchPromise = (async () => {
    try {
      const { fetchTtsProviders } = await import('./api');
      const { providers } = await fetchTtsProviders();
      cachedRemoteTtsModels = providers
        .filter(provider => provider.id && provider.name && !isLocalTtsModel(provider.id))
        .map(provider => ({
          id: provider.id,
          name: provider.name,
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
      remoteProvidersFetchPromise = null;
    }
  })();

  return remoteProvidersFetchPromise;
}

export function isLocalTtsModel(modelId: string): boolean {
  return modelId === 'builtin' || isLocalSpeechEngine(modelId);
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
    ...localModels.filter(model => model.id !== DEFAULT_LOCAL_VOICE.modelId), ...(cachedRemoteTtsModels || [])];
}

export function getVoicesForModel(modelId: string): TtsVoice[] {
  const model = getTtsModels().find((m) => m.id === modelId);
  return model?.voices ?? [];
}

// ── Playback state ──────────────────────────────────────────────────────

let playingId: number | null = null;
let playbackStatus: TtsPlaybackState['status'] = 'idle';
let paused = false;
let ready = false;
let provider: 'builtin' | 'buffer' = 'builtin';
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
  if (playingId === null) { playbackStatus = 'idle'; paused = false; ready = false; }
  const state = ttsGetPlaybackState();
  listeners.forEach((fn) => fn(playingId, state));
  syncPlaybackMeter();
}
export function ttsGetPlaybackState(): TtsPlaybackState { return { messageId: playingId, status: playbackStatus }; }
export async function ttsPause(): Promise<void> {
  if (playingId === null || paused) return;
  paused = true; playbackStatus = 'paused'; notify();
  if (provider === 'builtin') speechSynthesis.pause();
  else if (ready) await audioManager.pause();
}
export async function ttsResume(): Promise<void> {
  if (playingId === null || !paused) return;
  paused = false; playbackStatus = ready ? 'playing' : 'loading'; notify();
  if (provider === 'builtin') speechSynthesis.resume();
  else await audioManager.resume();
}
function playbackStarted() { ready = true; playbackStatus = paused ? 'paused' : 'playing'; notify(); }

export function ttsSubscribe(fn: Listener): () => void {
  listeners.add(fn);
  fn(playingId, ttsGetPlaybackState());
  return () => { listeners.delete(fn); };
}

export function ttsIsPlaying(): number | null {
  return playingId;
}

// ── Text cleaning ──────────────────────────────────────────────────────

function cleanText(raw: string): string {
  let t = raw;
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  t = t.replace(/(\*{1,3}|_{1,3})(.*?)\1/g, '$2');
  t = t.replace(/```[\s\S]*?```/g, '');
  t = t.replace(/`([^`]+)`/g, '$1');
  t = t.replace(/^#{1,6}\s+/gm, '');
  t = t.replace(/\n{2,}/g, '. ').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

function normalizeVoiceLanguage(language: string | undefined): string {
  return `${language || ''}`.trim().replace(/_/g, '-') || 'en';
}

function getVoiceLanguage(modelId: string, voiceId: string): string {
  const voice = getVoicesForModel(modelId).find((item) => item.id === voiceId);
  return normalizeVoiceLanguage(voice?.lang);
}

function getPreviewText(language: string): string {
  const normalizedLanguage = normalizeVoiceLanguage(language).toLowerCase();
  const baseLanguage = normalizedLanguage.split('-')[0];
  const locale = baseLanguage === 'pt'
    ? 'pt-BR'
    : baseLanguage === 'zh'
      ? 'zh-CN'
      : baseLanguage;
  const fallbackText = i18n.getFixedT('en')('tts.previewText', {
    defaultValue: 'Hello, I am Chatter!',
  });
  return i18n.getFixedT(locale)('tts.previewText', { defaultValue: fallbackText });
}

// ── Stop all playback ──────────────────────────────────────────────────

export const isLocalSpeechEngine = isLocalSpeechId;
let localStream: { id: string; engine: LocalSpeechId } | null = null;

function cancelLocalSpeech() {
  const stream = localStream;
  localStream = null;
  if (stream) void window.electronAPI.localSpeechStop(stream.engine, stream.id).catch(() => {});
}

export async function unloadSpeechProcess(engine: string, pid: number): Promise<void> {
  const stream = localStream;
  const result = await window.electronAPI.stopSpeechProcess(engine, pid);
  // The player can still have PCM queued after the worker finishes synthesizing.
  if (!result.stopped || !stream || stream !== localStream || stream.engine !== engine) return;
  if (previewPlaying) ttsStopPreview();
  else await ttsStop();
}

async function playLocalSpeech(engine: LocalSpeechId, text: string, voice: string, volume: number, onStart?: () => void, shouldPause?: () => boolean) {
  const id = crypto.randomUUID();
  localStream = { engine, id };
  let start: { voice: string; text: string } | undefined = { voice, text };
  try {
    await audioManager.playPcmStream(() => {
      if (localStream?.id !== id) return Promise.resolve(null);
      const block = window.electronAPI.localSpeechPull(engine, id, start);
      start = undefined;
      return block;
    }, volume, onStart, shouldPause);
  } finally {
    if (localStream?.id === id) cancelLocalSpeech();
  }
}

async function speakLocal(engine: LocalSpeechId, messageId: number, text: string, settings: TtsSettings, onError?: (error: Error) => void) {
  const ticket = ++generationTicket;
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

export async function ttsStop(): Promise<void> {
  cancelLocalSpeech();
  generationTicket++; // invalidate any in-flight generation
  playingId = null;
  notify();
  speechSynthesis.cancel();
  await audioManager.stopWithFade(150);
}

// ── Cartesia: generate via backend API and play ────────────────────────

async function cartesiaSpeak(
  messageId: number,
  text: string,
  existingAudio: MessageAudio | null | undefined,
  onAudioGenerated?: (messageId: number, audio: MessageAudio) => void,
  onError?: (error: Error) => void,
): Promise<void> {
  const ticket = ++generationTicket;
  provider = 'buffer'; paused = false; ready = false; playbackStatus = 'loading';
  playingId = messageId;
  notify();
  await audioManager.stopWithFade(150);
  if (ticket !== generationTicket) return;

  const settings = loadSettings();

  try {
    let audioBuffer: ArrayBuffer;
    let generatedAudio: MessageAudio | null = null;

    if (existingAudio?.url && (!existingAudio.source_text || existingAudio.source_text === text)) {
      // Audio already generated — just download and play
      audioBuffer = await fetchAudioBuffer(existingAudio.url);
    } else {
      // Generate new audio via backend
      const language = getVoiceLanguage('cartesia', settings.voiceId);
      const result = await generateTts(text, settings.voiceId, language, messageId);
      if (ticket !== generationTicket) return;

      generatedAudio = { url: result.audio_url, tts_type: result.tts_type, voice_id: result.voice_id, source_text: text };
      onAudioGenerated?.(messageId, generatedAudio);

      audioBuffer = await fetchAudioBuffer(result.audio_url);
    }

    if (ticket !== generationTicket) return;

    if (paused) await audioManager.pause();
    if (ticket !== generationTicket) return;
    await audioManager.playBuffer(audioBuffer, settings.volume, false, () => { if (ticket === generationTicket) playbackStarted(); }, () => paused, true);

    if (ticket === generationTicket && playingId === messageId) {
      playingId = null;
      notify();
    }
  } catch (err) {
    console.error('[TTS:cartesia] error:', err);
    if (ticket === generationTicket) onError?.(err instanceof Error ? err : new Error(String(err)));
    if (ticket === generationTicket && playingId === messageId) {
      playingId = null;
      notify();
    }
  }
}

// ── Core speak ─────────────────────────────────────────────────────────

export function ttsSpeak(
  messageId: number,
  rawText: string,
  audio?: MessageAudio | null,
  onAudioGenerated?: (messageId: number, audio: MessageAudio) => void,
  options?: { regenerate?: boolean; onError?: (error: Error) => void },
): void {
  if (playingId === messageId && !options?.regenerate) {
    ttsStop();
    return;
  }

  const text = cleanText(rawText);
  if (!text) return;

  const settings = loadSettings();

  if (previewPlaying) stopPreviewPlayback();
  cancelLocalSpeech();
  speechSynthesis.cancel();
  if (isLocalSpeechEngine(settings.modelId)) {
    void speakLocal(settings.modelId, messageId, text, settings, options?.onError);
    return;
  }

  if (settings.modelId === 'cartesia') {
    // Cartesia is async — fire and forget
    cartesiaSpeak(messageId, text, options?.regenerate ? null : audio, onAudioGenerated, options?.onError);
    return;
  }

  // Builtin (SpeechSynthesis) — synchronous API
  audioManager.abort();
  const ticket = ++generationTicket;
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

function stopPreviewPlayback(): void {
  if (previewPlaying) cancelLocalSpeech();
  previewTicket++;
  finishBuiltinPreview?.(); finishBuiltinPreview = null;
  speechSynthesis.cancel();
  audioManager.abort();
  previewPlaying = false;
}

export async function ttsPreview(modelId: string, voiceId: string, options?: { volume?: number; signal?: AbortSignal; throwOnError?: boolean }): Promise<void> {
  if (playingId !== null) void ttsStop();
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
  return loadSettings();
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
  const onlyWarmupChanged = previous.warmOnStartup !== s.warmOnStartup
    && previous.modelId === s.modelId && previous.voiceId === s.voiceId
    && previous.volume === s.volume && previous.sfxVolume === s.sfxVolume;
  if (!onlyWarmupChanged) {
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
