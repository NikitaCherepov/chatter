import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getModels, type ReasoningLevel } from '../lib/api';
import type { useFileTranscription } from '../lib/file-transcription';
import { getDictationLanguageOptions } from '../lib/speechRecognition';
import { AnimatedCollapse } from './AnimatedDisclosure';
import { Icon } from './Icon';
import { Select } from './Select';
import Slider from './Slider';
import { TranscriptElapsed } from './TranscriptElapsed';
import { useModelOptions } from './useModelOptions';
import s from './TranscriptionTool.module.scss';

export function TranscriptTranslation({ session }: { session: ReturnType<typeof useFileTranscription> }) {
  const { t, i18n } = useTranslation();
  const label = (name: string) => t('tools.transcription.' + name);
  const { state, scope, translate, stop } = session;
  const { target, version, translations, translating, translationError } = state;
  const total = state.cues.length;
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const languages = useMemo(() => getDictationLanguageOptions('local', locale).map(option => {
    const done = translations[option.value]?.length;
    return done ? { ...option, hint: done === total ? label('translationSaved') : done + ' / ' + total } : option;
  }), [locale, translations, total, t]);
  const [language, setLanguage] = useState(target || locale.split('-')[0]);
  const [model, setModel] = useState<string>();
  const [level, setLevel] = useState<ReasoningLevel | null>(null);
  const [open, setOpen] = useState(!!translationError);
  const done = translations[language]?.length ?? 0;
  const ready = done === total;
  const models = useQuery({
    queryKey: ['transcripts', scope, 'models'], queryFn: () => getModels(), enabled: open && !translating,
    refetchOnWindowFocus: false, retry: false, gcTime: 0,
  });
  const choices = useModelOptions(models.data?.models ?? [], models.data?.auto_supports_vision?.pro);
  const selected = model ?? models.data?.preferred_model ?? '';
  const supported = selected ? models.data?.models.find(item => item.id === selected)?.reasoning_levels
    : models.data?.auto_reasoning_levels;
  const reasoning = level && supported?.includes(level) ? level : null;
  const count = translating?.count ?? translations[target]?.length ?? 0;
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
    <div className={s.stats} role="status">
      <span>{label(translating.phase)} · {count + 1}{translating.end > count + 1 && '–' + translating.end}</span>
      <TranscriptElapsed started={translating.started} running />
    </div>
  </div>;

  return <div className={s.translation}>
    <button className={s.translationToggle} aria-expanded={open} aria-label={label('translate')}
      onClick={() => {
        if (!open && version && count === total) setLanguage(version);
        setOpen(!open);
      }}>
      <Icon name="globe" size={16}/>
      {label('translate')}
      {target && count < total && <small>{name} · {progress}</small>}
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
        <div className={s.field}><span>{label('translationModel')}</span>
          <Select floating searchable maxVisibleItems={4} ariaLabel={label('translationModel')}
            options={choices} value={selected} disabled={!models.data} onChange={setModel}/>
        </div>
        {!!supported?.length && <div className={s.reasoning}>
          <Slider mode="discrete" label={t('chat.reasoning.label')} values={[null, ...supported]}
            labels={{
              null: t('chat.reasoning.auto'), none: t('chat.reasoning.off'), minimal: t('chat.reasoning.minimalShort'),
              low: t('chat.reasoning.lowShort'), medium: t('chat.reasoning.mediumShort'),
              high: t('chat.reasoning.highShort'), xhigh: t('chat.reasoning.maxShort'),
            }}
            value={reasoning} onChange={value => setLevel(value as ReasoningLevel | null)}/>
        </div>}
        <small className={s.translationInfo}>{label(ready ? 'redoInfo' : 'translationInfo')}</small>
        {ready && <button className={s.secondary} onClick={() => {
          session.update({ version: language, translationError: undefined });
          setOpen(false);
        }}>{label('showTranslation')}</button>}
        {models.isError ? <div className={s.row}>
          <small role="alert">{label('translationModelsFailed')}</small>
          <button className={s.secondary} onClick={() => void models.refetch()}>{label('retry')}</button>
        </div> : <button className={s.primary} disabled={!models.data || models.isFetching}
          onClick={async () => {
            if (await translate(language, selected, reasoning, ready)) setOpen(false);
          }}>
          {ready && <Icon name="restart" size={15}/>}
          {label(ready ? 'redo' : done ? 'resume' : 'translate')}
          {!ready && done > 0 && ' · ' + done + ' / ' + total}
        </button>}
      </div>
    </AnimatedCollapse>
  </div>;
}
