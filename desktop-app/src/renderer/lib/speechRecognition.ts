import { SUPPORTED_LANGUAGES } from '../i18n/languages';
import { GIGA_MULTILINGUAL_LANGUAGES } from '../../main/speech-model-languages';
import type { IncomingVoicePreference } from '../../main/incoming-voice';
import { captureDesktopRequestScope, getUiSettings, loadTokens, setUiSettings } from './api';

const STORAGE_KEY = 'chatter_speech_recognition_language';
const SOURCE_STORAGE_KEY = 'chatter_speech_recognition_source';
const LAST_LOCAL_SOURCE_KEY = 'chatter_speech_recognition_last_local_source';
const localSources = ['gigaam', 'gigaam-multi', 'local'] as const;
const WARMUP_STORAGE_KEY = 'chatter_speech_recognition_warm_on_startup';

export type SpeechRecognitionLanguage = string;
export type SpeechRecognitionSource = 'local' | 'gigaam' | 'gigaam-multi' | 'server';

// Whisper Small's 99 language tokens, in tokenizer order. UI locales cover only a subset.
const whisperLanguages = ('en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su').split(' ');
function languages(source: SpeechRecognitionSource): readonly string[] {
  if (source === 'gigaam') return [];
  if (source === 'gigaam-multi') return GIGA_MULTILINGUAL_LANGUAGES;
  return source === 'local' ? whisperLanguages : SUPPORTED_LANGUAGES;
}

export function getDictationLanguageOptions(source: SpeechRecognitionSource, locale?: string) {
  return getLanguageOptions(languages(source), locale);
}

export function getLanguageOptions(codes: readonly string[], locale?: string) {
  const names = new Intl.DisplayNames(locale, { type: 'language' });
  return codes.map(value => ({ value, label: names.of(value) ?? value }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
}

export function getSpeechRecognitionLanguage(source = getSpeechRecognitionSource()): SpeechRecognitionLanguage {
  try {
    const saved = localStorage.getItem(STORAGE_KEY + '_' + source)
      ?? (source === 'local' || source === 'server' ? localStorage.getItem(STORAGE_KEY) : null);
    const value = source === 'local' ? saved?.toLowerCase().split('-')[0] : saved;
    if (value && languages(source).includes(value)) return value;
  } catch {
    // Use automatic detection when storage is unavailable.
  }
  return 'auto';
}

export function setSpeechRecognitionLanguage(language: SpeechRecognitionLanguage, source = getSpeechRecognitionSource()): void {
  if (language !== 'auto' && !languages(source).includes(language)) return;
  localStorage.setItem(STORAGE_KEY + '_' + source, language);
  if (source === getSpeechRecognitionSource()) syncExplicitPreference();
  window.dispatchEvent(new Event('chatter-voice-settings-changed'));
}

export function getSpeechRecognitionSource(): SpeechRecognitionSource {
  try {
    const saved = localStorage.getItem(SOURCE_STORAGE_KEY);
    // Older versions saved "local" for the bundled engine. Whisper is now an explicit download.
    if (saved === 'whisper-small') return 'local';
    return saved === 'server' || saved === 'gigaam-multi' ? saved : 'gigaam';
  } catch {
    return 'gigaam';
  }
}

export function getDictationWarmOnStartup(): boolean {
  try { return localStorage.getItem(WARMUP_STORAGE_KEY) === 'true'; }
  catch { return false; }
}

export function setDictationWarmOnStartup(enabled: boolean): void {
  localStorage.setItem(WARMUP_STORAGE_KEY, String(enabled));
  window.dispatchEvent(new Event('chatter-voice-settings-changed'));
}

let warmupStarted = false;

export function initializeDictationWarmupSync(): void {
  if (warmupStarted || typeof window.electronAPI?.configureDictationWarmup !== 'function') return;
  warmupStarted = true;
  let previous: Parameters<Window['electronAPI']['configureDictationWarmup']>[0] | undefined;
  const sync = () => {
    const engine = getSpeechRecognitionSource();
    const warmOnStartup = getDictationWarmOnStartup();
    if (previous?.engine === engine && previous.warmOnStartup === warmOnStartup) return;
    previous = { engine, warmOnStartup };
    void window.electronAPI.configureDictationWarmup(previous).catch(error => console.warn('[ASR] warmup configuration failed:', error));
  };
  window.addEventListener('chatter-voice-settings-changed', sync);
  window.addEventListener('storage', event => {
    if (event.storageArea === localStorage
      && (event.key === SOURCE_STORAGE_KEY || event.key === WARMUP_STORAGE_KEY || event.key === null)) sync();
  });
  sync();
}

export function prewarmSpeechRecognition(): void {
  const engine = getSpeechRecognitionSource();
  if (engine !== 'server') void window.electronAPI?.prewarmSpeechRecognition?.(engine)
    .catch(error => console.warn('[ASR] could not prepare recognizer:', error));
}

export function setSpeechRecognitionSource(source: SpeechRecognitionSource): void {
  const local = source === 'server' ? getSpeechRecognitionSource() : source;
  if (local !== 'server') localStorage.setItem(LAST_LOCAL_SOURCE_KEY, local);
  localStorage.setItem(SOURCE_STORAGE_KEY, source === 'local' ? 'whisper-small' : source);
  syncExplicitPreference();
  window.dispatchEvent(new Event('chatter-voice-settings-changed'));
}

/** The backend already chose the desktop route. Never re-send this job to the server. */
export function getIncomingVoicePreferences(): IncomingVoicePreference[] {
  const selected = getSpeechRecognitionSource();
  let previous: string | null = null;
  try { previous = localStorage.getItem(LAST_LOCAL_SOURCE_KEY); } catch { /* use bundled preference */ }
  const preferred = selected === 'server' ? localSources.find(source => source === previous) : selected;
  return [...new Set([preferred ?? 'gigaam', ...localSources])].map(engine => ({ engine, language: getSpeechRecognitionLanguage(engine) }));
}

const currentPreference = () => {
  const source = getSpeechRecognitionSource();
  return { voice_recognition_source: source, voice_recognition_language: getSpeechRecognitionLanguage(source) };
};

let preferenceQueue = Promise.resolve();
let pendingPreference: { current: () => boolean; value: ReturnType<typeof currentPreference> } | undefined;
let syncedScope: (() => boolean) | undefined;

function queuePreferences(work: () => Promise<void>) {
  preferenceQueue = preferenceQueue.then(work).catch(error => console.warn('[speech] could not sync recognition preference:', error?.message));
}

function syncExplicitPreference() {
  if (!loadTokens()?.access_token) return;
  pendingPreference = { current: captureDesktopRequestScope(), value: currentPreference() };
  syncIncomingVoicePreference();
}

// On connection, retry a failed write or migrate a previously selected local preference.
// A different desktop's saved server preference is left alone until this user changes it here.
export function syncIncomingVoicePreference() {
  if (!loadTokens()?.access_token) return;
  const current = captureDesktopRequestScope();
  queuePreferences(async () => {
    if (!current()) return;
    const pending = pendingPreference;
    if (pending?.current()) {
      await setUiSettings(pending.value, pending.current);
      if (pendingPreference === pending) pendingPreference = undefined;
      if (current()) syncedScope = current;
      return;
    }
    if (syncedScope?.() || !localStorage.getItem(SOURCE_STORAGE_KEY)) return;
    const { settings } = await getUiSettings(current);
    if (!current()) return;
    if (!settings.voice_recognition_source && !pendingPreference?.current()) await setUiSettings(currentPreference(), current);
    if (current()) syncedScope = current;
  });
}
