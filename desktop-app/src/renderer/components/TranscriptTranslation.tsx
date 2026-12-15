import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getModels } from '../lib/api';
import type { useFileTranscription } from '../lib/file-transcription';
import { getDictationLanguageOptions } from '../lib/speechRecognition';
import { AnimatedCollapse } from './AnimatedDisclosure';
import { Icon } from './Icon';
import { Select } from './Select';
import { useModelOptions } from './useModelOptions';
import s from './TranscriptionTool.module.scss';

export function TranscriptTranslation({ session }: { session: ReturnType<typeof useFileTranscription> }) {
  const { t, i18n } = useTranslation();
  const label = (name: string) => t('tools.transcription.' + name);
  const { state, scope, translate, stop } = session;
  const { target, translations, translating, translationError } = state;
  const total = state.cues.length;
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const languages = useMemo(() => getDictationLanguageOptions('local', locale).map(option => {
    const done = translations[option.value]?.length;
    return done ? { ...option, hint: done === total ? label('translationSaved') : done + ' / ' + total } : option;
  }), [locale, translations, total, t]);
  const [language, setLanguage] = useState(target || locale.split('-')[0]);
  const [model, setModel] = useState<string>();
  const [open, setOpen] = useState(!!translationError);
  const done = translations[language]?.length ?? 0;
  const ready = done === total;
  const models = useQuery({
    queryKey: ['transcripts', scope, 'models'], queryFn: getModels, enabled: open && !ready && !translating,
    refetchOnWindowFocus: false, retry: false, gcTime: 0,
  });
  const choices = useModelOptions(models.data?.models ?? [], models.data?.auto_supports_vision?.pro);
  const selected = model ?? models.data?.preferred_model ?? '';
  const count = translations[target]?.length ?? 0;
  const progress = count + ' / ' + total;
  const name = languages.find(option => option.value === target)?.label;

  if (!window.electronAPI.transcripts?.saveTranslation) return <small>{label('translationRestart')}</small>;
  if (translating) return <div className={s.summary}>
    <div className={s.row}>
      <strong>{t('tools.transcription.translating', { language: name })}</strong>
      <small role="status">{progress}</small>
      <button className={s.stop} onClick={stop}><Icon name="stop" size={14}/>{label('stop')}</button>
    </div>
    <progress max={total} value={count} aria-label={label('translation')}/>
  </div>;

  return <div className={s.translation}>
    <button className={s.translationToggle} aria-expanded={open} aria-label={label('translate')}
      onClick={() => setOpen(!open)}>
      <Icon name="globe" size={16}/>
      {label('translate')}
      {target && <small>{name}{count < total && ' · ' + progress}</small>}
      <Icon name="next" size={15}/>
    </button>
    {translationError && <small role="alert" className={s.error}>{label(translationError)}</small>}
    <AnimatedCollapse open={open}>
      <div className={s.translationFields}>
        <div className={s.field}><span>{label('translationLanguage')}</span>
          <Select floating searchable maxVisibleItems={5} ariaLabel={label('translationLanguage')}
            options={languages} value={language} onChange={value => {
              setLanguage(value);
              session.update({ translationError: undefined });
            }}/>
        </div>
        {!ready && <div className={s.field}><span>{label('translationModel')}</span>
          <Select floating searchable maxVisibleItems={4} ariaLabel={label('translationModel')}
            options={choices} value={selected} disabled={!models.data} onChange={setModel}/>
        </div>}
        {!ready && <small>{label('translationInfo')}</small>}
        {!ready && models.isError ? <div className={s.row}>
          <small role="alert">{label('translationModelsFailed')}</small>
          <button className={s.secondary} onClick={() => void models.refetch()}>{label('retry')}</button>
        </div> : <button className={s.primary} disabled={!ready && (!models.data || models.isFetching)}
          onClick={async () => {
            await translate(language, selected);
            if (session.snapshot().translated) setOpen(false);
          }}>
          {label(ready ? 'showTranslation' : done ? 'resume' : 'translate')}
          {!ready && done > 0 && ' · ' + done + ' / ' + total}
        </button>}
      </div>
    </AnimatedCollapse>
  </div>;
}
