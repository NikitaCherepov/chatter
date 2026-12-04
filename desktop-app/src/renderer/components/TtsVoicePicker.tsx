import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TtsVoice } from '../lib/tts';
import { EMPTY_VOICE_FILTERS, VOICE_TONES, filterTtsVoices, voiceGender, voiceLanguage, voiceLanguageLabel, voiceTones } from '../lib/tts-voices';
import { Select } from './Select';
import s from './TtsVoicePicker.module.scss';

export function TtsVoicePicker({ voices, value, onChange, children }: {
  voices: TtsVoice[]; value: string; onChange: (id: string) => void; children?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState(EMPTY_VOICE_FILTERS);
  const locale = i18n.resolvedLanguage || i18n.language || 'en';
  const languageLabel = (language: string) => voiceLanguageLabel(language, locale);
  const genderLabel = (gender: string) => gender ? t('settings.voice.catalog.genders.' + gender) : '';
  const facets = useMemo(() => ({
    languages: [...new Set(voices.map(voiceLanguage).filter(Boolean))].sort(),
    genders: [...new Set(voices.map(voiceGender).filter(Boolean))],
    tones: new Set(voices.flatMap(voiceTones)),
  }), [voices]);
  const filtered = filterTtsVoices(voices, filters);
  const selected = voices.find(voice => voice.id === value);
  const active = Object.values(filters).some(Boolean);
  const option = (voice: TtsVoice) => ({ value: voice.id, label: voice.name,
    hint: [languageLabel(voiceLanguage(voice)), genderLabel(voiceGender(voice)), voice.tagline].filter(Boolean).join(' · '),
    searchText: [voice.id, voice.lang, voice.country, ...(voice.accents ?? []).flatMap(accent => [accent.accent,accent.locale]), voice.description, voice.tagline, ...voiceTones(voice).map(tone => t('settings.voice.catalog.tones.' + tone))].filter(Boolean).join(' '),
  });
  const set = (key: keyof typeof filters, next: string) => setFilters(current => ({ ...current, [key]: next }));
  return <div className={s.picker}>
    <div className={s.filters}>
      <Select ariaLabel={t('settings.voice.catalog.language')} value={filters.language} onChange={v => set('language', v)} searchable
        options={[{ value: '', label: t('settings.voice.catalog.allLanguages') }, ...facets.languages.map(language => ({ value: language, label: languageLabel(language), hint: language }))]}/>
      {facets.genders.length > 0 && <Select ariaLabel={t('settings.voice.catalog.gender')} value={filters.gender} onChange={v => set('gender', v)}
        options={[{ value: '', label: t('settings.voice.catalog.allGenders') }, ...facets.genders.map(gender => ({ value: gender, label: genderLabel(gender) }))]}/>}
      {facets.tones.size > 0 && <Select ariaLabel={t('settings.voice.catalog.tone')} value={filters.tone} onChange={v => set('tone', v)}
        options={[{ value: '', label: t('settings.voice.catalog.allTones') }, ...VOICE_TONES.filter(tone => facets.tones.has(tone.id)).map(tone => ({ value: tone.id, label: t('settings.voice.catalog.tones.' + tone.id) }))]}/>}
    </div>
    <div className={s.summary}>
      <span>{t('settings.voice.catalog.count', { shown: filtered.length, total: voices.length })}</span>
      {active && <button type="button" onClick={() => setFilters(EMPTY_VOICE_FILTERS)}>{t('settings.voice.catalog.clear')}</button>}
    </div>
    <div className={s.selection}>
      <Select ariaLabel={t('settings.sections.voice')} options={filtered.map(option)} value={value}
        displayLabel={selected?.name} onChange={onChange} placeholder={t('settings.voice.voicePlaceholder')} searchable maxVisibleItems={7}/>
      {children}
    </div>
    {selected?.description && <p className={s.description}>{selected.description}</p>}
    {filters.tone && <p className={s.description}>{t('settings.voice.catalog.toneHint')}</p>}
  </div>;
}
