import React from 'react';
import { useTranslation } from 'react-i18next';
import type { useUtilityGeneration } from '../lib/use-utility-generation';
import buttons from './SettingsModal.module.scss';
import s from './UtilityGeneration.module.scss';

export type GenerationKind = 'prompt' | 'questionnaire' | 'instructions';

export function UtilityGeneration({
  generation,
  kind = 'prompt',
}: {
  generation: ReturnType<typeof useUtilityGeneration>;
  kind?: GenerationKind;
}) {
  const { t } = useTranslation();
  if (!generation.running && !generation.stopped) return null;
  const structured = kind === 'questionnaire';
  return (
    <section className={s.progress} aria-label={t('utilityGeneration.title')}>
      <div className={s.header}>
        <div className={s.identity} role="status">
          {generation.running ? (
            <span className={s.dots} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          ) : (
            <span className={s.stoppedMark} aria-hidden="true">
              ■
            </span>
          )}
          <span>
            {t(generation.stopped ? 'utilityGeneration.stoppedShort' : `utilityGeneration.${kind}`)}
          </span>
        </div>
        {generation.running && (
          <button
            type="button"
            className={`${buttons.cancelBtn} ${s.stop}`}
            onClick={generation.stop}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <rect x="2" y="2" width="8" height="8" rx="2" fill="currentColor" />
            </svg>
            {t('utilityGeneration.stop')}
          </button>
        )}
      </div>
      {generation.status && generation.status !== 'running' && (
        <p className={s.activity}>{generation.status}</p>
      )}
      {generation.text && !structured && (
        <div className={s.output}>
          {generation.text}
          <span className={generation.running ? s.cursor : undefined} aria-hidden="true" />
        </div>
      )}
      {generation.running && !generation.text && (
        <p className={s.hint}>
          {t(structured ? 'utilityGeneration.questionsHint' : 'utilityGeneration.waitingHint')}
        </p>
      )}
      {generation.stopped && <p className={s.hint}>{t('utilityGeneration.stoppedHelp')}</p>}
      {(generation.reasoning || (structured && generation.text)) && (
        <div className={s.details}>
          {generation.reasoning && (
            <details>
              <summary>{t('utilityGeneration.reasoning')}</summary>
              <div className={s.detailText}>{generation.reasoning}</div>
            </details>
          )}
          {structured && generation.text && (
            <details>
              <summary>{t('utilityGeneration.technicalDetails')}</summary>
              <pre className={s.detailText}>{generation.text}</pre>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
