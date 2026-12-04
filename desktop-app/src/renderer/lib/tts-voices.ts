import type { TtsVoice } from './tts';

// Cartesia supplies free-text descriptors, not a structured tone taxonomy.
// These optional discovery filters match those descriptors; they never alter synthesis.
export const VOICE_TONES = [
  { id: 'warm', pattern: /\b(warm|friendly|welcoming|comforting)\b|т[её]пл|дружелюб/iu },
  { id: 'calm', pattern: /\b(calm|relaxing|soothing|peaceful|gentle)\b|спокойн|успокаива/iu },
  { id: 'energetic', pattern: /\b(energetic|upbeat|lively|dynamic|excited)\b|энергич|бодр/iu },
  { id: 'deep', pattern: /\b(deep|low|baritone|bass|resonant)\b|низк|баритон|басов/iu },
  { id: 'soft', pattern: /\b(soft|airy|breathy|delicate|tender)\b|мягк|нежн/iu },
  { id: 'expressive', pattern: /\b(expressive|dramatic|animated|emotive|theatrical)\b|выразительн|театральн/iu },
] as const;
export type VoiceFilters = { language: string; gender: string; tone: string };
export const EMPTY_VOICE_FILTERS: VoiceFilters = { language: '', gender: '', tone: '' };

export function voiceLanguage(voice: TtsVoice): string {
  return (voice.lang || voice.accents?.find(item => item.is_native)?.locale || '').replace(/_/g, '-').toLowerCase().split('-')[0];
}
export function voiceLanguageLabel(language: string, locale: string): string {
  if (!language) return '';
  try { return new Intl.DisplayNames([locale], { type: 'language' }).of(language) || language; }
  catch { return language; }
}
export function voiceGender(voice: TtsVoice): string {
  const gender = voice.gender?.toLowerCase();
  return gender === 'male' || gender === 'masculine' ? 'masculine'
    : gender === 'female' || gender === 'feminine' ? 'feminine'
    : gender === 'gender_neutral' || gender === 'neutral' ? 'gender_neutral' : '';
}
export function voiceTones(voice: TtsVoice): string[] {
  const description = [voice.tagline, voice.description].filter(Boolean).join(' ');
  return VOICE_TONES.filter(tone => tone.pattern.test(description)).map(tone => tone.id);
}
export function filterTtsVoices(voices: TtsVoice[], filters: VoiceFilters): TtsVoice[] {
  return voices.filter(voice => (!filters.language || voiceLanguage(voice) === filters.language)
    && (!filters.gender || voiceGender(voice) === filters.gender)
    && (!filters.tone || voiceTones(voice).includes(filters.tone)));
}
