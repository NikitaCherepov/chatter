import React from 'react';
import { useTranslation } from 'react-i18next';
import type { useUtilityGeneration } from '../lib/use-utility-generation';
import s from './SettingsModal.module.scss';
import styles from './UtilityGeneration.module.scss';

export function UtilityGeneration({
  generation,
}: {
  generation: ReturnType<typeof useUtilityGeneration>;
}) {
  const { t } = useTranslation();
  if (!generation.running && !generation.stopped) return null;
  return (
    <section className={styles.progress} aria-label={t('utilityGeneration.title')}>
      <div className={styles.header}>
        <span role="status">
          {t(generation.stopped ? 'utilityGeneration.stopped' : 'utilityGeneration.running')}
        </span>
        {generation.running && (
          <button type="button" className={s.cancelBtn} onClick={generation.stop}>
            {t('utilityGeneration.stop')}
          </button>
        )}
      </div>
      {generation.status && generation.status !== 'running' && <p>{generation.status}</p>}
      {generation.reasoning && (
        <details>
          <summary>{t('utilityGeneration.reasoning')}</summary>
          <pre>{generation.reasoning}</pre>
        </details>
      )}
      {generation.text && (
        <details open>
          <summary>{t('utilityGeneration.output')}</summary>
          <pre>{generation.text}</pre>
        </details>
      )}
    </section>
  );
}
