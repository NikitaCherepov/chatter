import type { SupportedLanguage } from '../i18n';

const STORAGE_KEY = 'chatter_speech_recognition_language';
const SOURCE_STORAGE_KEY = 'chatter_speech_recognition_source';

export type SpeechRecognitionLanguage = 'auto' | SupportedLanguage;
export type SpeechRecognitionSource = 'local' | 'gigaam' | 'server';

export function getSpeechRecognitionLanguage(): SpeechRecognitionLanguage {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'auto' || /^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(value || '')) {
      return value as SpeechRecognitionLanguage;
    }
  } catch {
    // Use automatic detection when storage is unavailable.
  }
  return 'auto';
}

export function setSpeechRecognitionLanguage(language: SpeechRecognitionLanguage): void {
  localStorage.setItem(STORAGE_KEY, language);
  window.dispatchEvent(new Event('chatter-voice-settings-changed'));
}

export function getSpeechRecognitionSource(): SpeechRecognitionSource {
  try {
    const saved = localStorage.getItem(SOURCE_STORAGE_KEY);
    return saved === 'server' || saved === 'gigaam' ? saved : 'local';
  } catch {
    return 'local';
  }
}

export function setSpeechRecognitionSource(source: SpeechRecognitionSource): void {
  localStorage.setItem(SOURCE_STORAGE_KEY, source);
  window.dispatchEvent(new Event('chatter-voice-settings-changed'));
}
