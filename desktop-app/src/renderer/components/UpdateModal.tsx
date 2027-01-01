import { backdropVariants, modalVariants } from '../lib/dialog-motion';
import React, { useEffect, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import s from './UpdateModal.module.scss';

interface UpdateInfo {
  version: string;
  releaseNotes: string;
  size: number;
  estimatedSize?: number;
}

type UpdateStatus = 'available' | 'downloading' | 'downloaded' | 'installing' | 'error';

interface Props {
  info: UpdateInfo;
  onClose: () => void;
}

const electronAPI = window.electronAPI;

function formatBytes(bytes: number): string {
  if (bytes === 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function localizeReleaseNotes(rawNotes: string, language: string): string {
  try {
    const parsed = JSON.parse(rawNotes);
    const changes = parsed?.changes;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return rawNotes;

    const normalizedLanguage = language.replace('_', '-').toLowerCase();
    const availableLocales = Object.keys(changes);
    const exactLocale = availableLocales.find((locale) => locale.toLowerCase() === normalizedLanguage);
    const baseLanguage = normalizedLanguage.split('-')[0];
    const baseLocale = availableLocales.find((locale) => {
      const normalizedLocale = locale.toLowerCase();
      return normalizedLocale === baseLanguage || normalizedLocale.startsWith(`${baseLanguage}-`);
    });
    const selectedChanges = changes[exactLocale || baseLocale || 'en'];

    if (!Array.isArray(selectedChanges) || selectedChanges.some((entry) => typeof entry !== 'string')) {
      return rawNotes;
    }

    return selectedChanges.map((entry) => entry.startsWith('### ') ? `\n${entry}\n` : `- ${entry}`).join('\n').trim();
  } catch {
    return rawNotes;
  }
}

export function UpdateModal({ info, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<UpdateStatus>('available');
  const [progress, setProgress] = useState<{ percent: number; transferred: number; total: number }>();
  const [errorMsg, setErrorMsg] = useState('');

  // Listen for download progress
  useEffect(() => {
    if (!electronAPI) return;
    return electronAPI.onUpdateProgress(setProgress);
  }, []);

  const handleDownload = useCallback(async () => {
    if (!electronAPI) return;
    setStatus('downloading');
    setProgress(undefined);
    setErrorMsg('');

    const result = await electronAPI.updateDownload().catch(error => ({ error: String(error) }));

    if (result.error) {
      setStatus('error');
      setErrorMsg(result.error);
      return;
    }

    setStatus('downloaded');
  }, []);

  const handleInstall = useCallback(async () => {
    if (!electronAPI) return;

    setStatus('installing');
    setErrorMsg('');

    const result = await electronAPI.updateInstall().catch(error => ({ error: String(error) }));

    if (result?.error) {
      setStatus('error');
      setErrorMsg(result.error);
    }
  }, []);

  const sizeLabel = info.size > 0 ? formatBytes(info.size) : '';
  const quick = (progress?.total || info.estimatedSize || info.size) < info.size;
  const language = i18n.language || i18n.resolvedLanguage || 'en';
  const releaseNotes = React.useMemo(() => {
    const notes = localizeReleaseNotes(info.releaseNotes, language);
    // Release text is read-only. Do not fetch images or navigate the app from a release.
    return notes ? (
      <div className={s.releaseNotes} tabIndex={0}>
        <ReactMarkdown skipHtml disallowedElements={['img', 'a']} unwrapDisallowed>{notes}</ReactMarkdown>
      </div>
    ) : null;
  }, [info.releaseNotes, language]);
  // The updater rounds the percentage before IPC. Only the byte counts mark the end of the transfer.
  const preparing = status === 'downloading' && progress && progress.total > 0 && progress.transferred >= progress.total;
  const percent = status !== 'downloading' ? 100
    : !preparing && progress && Number.isFinite(progress.percent) && progress.percent > 0
      ? Math.min(99, progress.percent) : undefined;
  const total = progress?.total || info.size;
  const downloaded = progress?.transferred ? formatBytes(progress.transferred) : '';
  const progressLabel = [
    percent !== undefined && `${percent}%`,
    downloaded && total > 0 ? `${downloaded} / ${formatBytes(total)}` : downloaded,
  ].filter(Boolean).join(' • ');

  return (
    <AnimatePresence>
      <motion.div
        className={s.overlay}
        variants={backdropVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
      >
        <motion.div
          className={s.modal}
          variants={modalVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
        >
          {/* Header */}
          <div className={s.header}>
            <div className={s.titleSection}>
              <div className={s.title}>
                {t('update.available', { version: info.version })}
              </div>
              {quick && status !== 'error' && (
                <div className={`${s.badge} ${s.minor}`}>{t('update.quick')}</div>
              )}
            </div>
            <button className={s.closeBtn} onClick={onClose} aria-label={t('common.close')}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M1 1L13 13M13 1L1 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {/* Release notes */}
          {releaseNotes}

          {/* Size info */}
          {sizeLabel && status === 'available' && (
            <div className={s.sizeInfo}>
              {info.estimatedSize && <div>{t('update.downloadSize', { size: formatBytes(info.estimatedSize) })}</div>}
              <span>{t('update.installerSize', { size: sizeLabel })}</span>
            </div>
          )}

          {/* Progress */}
          {(status === 'downloading' || status === 'downloaded' || status === 'installing') && (
            <div className={s.progressSection}>
              <div className={s.progressBar}>
                <div
                  className={s.progressFill}
                  data-pending={percent === undefined}
                  style={percent === undefined ? undefined : { width: `${percent}%` }}
                />
              </div>
              <span className={s.progressText}>
                {status === 'downloaded'
                  ? [t('update.downloadComplete'), downloaded].filter(Boolean).join(' · ')
                  : status === 'installing' ? t('update.restarting')
                  : preparing ? t('update.preparing') : progressLabel}
              </span>
            </div>
          )}

          {/* Error */}
          {status === 'error' && (
            <div className={s.errorText}>
              {t('update.downloadError', { error: errorMsg })}
            </div>
          )}

          {/* Actions */}
          <div className={s.actions}>
            {status === 'available' && (
              <>
                <button className={`${s.btn} ${s.btnSecondary}`} onClick={onClose}>
                  {t('common.later')}
                </button>
                <button className={`${s.btn} ${s.btnPrimary}`} onClick={handleDownload}>
                  {t('common.download')}
                </button>
              </>
            )}

            {status === 'downloading' && (
              <button className={`${s.btn} ${s.btnSecondary}`} disabled>
                {preparing ? t('common.pleaseWait') : t('common.downloading')}
              </button>
            )}

            {status === 'installing' && (
              <button className={`${s.btn} ${s.btnSecondary}`} disabled>
                {t('update.restarting')}
              </button>
            )}

            {status === 'downloaded' && (
              <>
                <button className={`${s.btn} ${s.btnSecondary}`} onClick={onClose}>
                  {t('common.later')}
                </button>
                <button className={`${s.btn} ${s.btnDanger}`} onClick={handleInstall}>
                  {t('update.restartAndUpdate')}
                </button>
              </>
            )}

            {status === 'error' && (
              <>
                <button className={`${s.btn} ${s.btnSecondary}`} onClick={onClose}>
                  {t('common.close')}
                </button>
                <button className={`${s.btn} ${s.btnPrimary}`} onClick={handleDownload}>
                  {t('common.tryAgain')}
                </button>
              </>
            )}
          </div>

          {/* Current version */}
          <div className={s.versionInfo}>
            {t('update.currentVersion', { version: electronAPI?.appVersion || '—' })}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
