import { SUPPORTED_LANGUAGES } from '../i18n/languages';
import { GIGA_MULTILINGUAL_LANGUAGES } from '../../main/speech-model-languages';

const STORAGE_KEY = 'chatter_speech_recognition_language';
const SOURCE_STORAGE_KEY = 'chatter_speech_recognition_source';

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
  const names = new Intl.DisplayNames(locale, { type: 'language' });
  return languages(source).map(value => ({ value, label: names.of(value) ?? value }))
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

export function setSpeechRecognitionSource(source: SpeechRecognitionSource): void {
  localStorage.setItem(SOURCE_STORAGE_KEY, source === 'local' ? 'whisper-small' : source);
  window.dispatchEvent(new Event('chatter-voice-settings-changed'));
}
