import { backdropVariants, modalVariants } from '../lib/dialog-motion';
import React, { useEffect, useRef, useState } from 'react';
import { motion, useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import {
  prepareAttachmentFiles,
  ALLOWED_IMAGE_FORMATS,
  IMAGE_FORMAT_LABELS,
  formatSize,
  type ImageItem,
  type DocumentItem,
} from '../lib/attachment-files';
export { prepareAttachmentFiles } from '../lib/attachment-files';
export type { ImageItem, DocumentItem, AttachmentProcessingError } from '../lib/attachment-files';
import s from './AttachModal.module.scss';
import { apiFetch } from '../lib/api';
import { toast } from 'sonner';

type Props = {
  onClose: () => void;
  onAttach: (items: { images: ImageItem[]; documents: DocumentItem[] }) => void;
  initialFiles?: File[];
  onBusyChange?: (busy: boolean) => void;
  currentImageCount: number;
  maxImageCount: number;
  currentImageBytes: number;
  maxTotalImageBytes: number;
};

export function AttachModal({
  onClose,
  onAttach,
  currentImageCount,
  maxImageCount,
  currentImageBytes,
  maxTotalImageBytes,
  initialFiles,
  onBusyChange,
}: Props) {
  const { t } = useTranslation();
  const present = useIsPresent();
  const [files, setFiles] = useState<File[]>(initialFiles ?? []);
  // AnimatePresence can reuse the exiting dialog when another selection opens immediately.
  useEffect(() => {
    if (!present) return;
    setFiles(initialFiles ?? []);
    setTtlDays(0);
    setError('');
  }, [initialFiles, present]);
  const [imagePreviews, setImagePreviews] = useState<{ file: File; url: string }[]>([]);
  useEffect(() => {
    const previews = files
      .filter((file) => ALLOWED_IMAGE_FORMATS.includes(file.type))
      .map((file) => ({ file, url: URL.createObjectURL(file) }));
    setImagePreviews(previews);
    return () => previews.forEach((preview) => URL.revokeObjectURL(preview.url));
  }, [files]);
  const [ttlDays, setTtlDays] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ file: string; percent: number } | null>(null);
  const [onDemand, setOnDemand] = useState<string[]>([]);
  const [analysisMiB, setAnalysisMiB] = useState(25);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const busyListener = useRef(onBusyChange);
  busyListener.current = onBusyChange;
  useEffect(() => {
    busyListener.current?.(busy);
  }, [busy]);
  useEffect(() => () => busyListener.current?.(false), []);
  useEffect(() => {
    let alive = true;
    apiFetch<{ config: { analysisMiB: number; onDemandExtensions?: string[] } }>('/api/v1/storage/limits')
      .then((value) => {
        if (alive) {
          setAnalysisMiB(value.config.analysisMiB);
          setOnDemand(value.config.onDemandExtensions ?? []);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
      controller.current?.abort();
    };
  }, []);
  const addFiles = (selected: FileList | File[]) => {
    if (!busy) {
      setFiles((prev) => [...prev, ...Array.from(selected)]);
      setError('');
    }
  };
  const handleAttach = async () => {
    if (busy || !files.length) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    try {
      const result = await prepareAttachmentFiles(files, {
        currentImageCount,
        maxImageCount,
        currentImageBytes,
        maxTotalImageBytes,
        ttlDays,
        signal: abort.signal,
        onProgress: (file, percent) => setProgress({ file: file.name, percent }),
      });
      if (abort.signal.aborted) return;
      if (result.images.length || result.documents.length) {
        onAttach(result);
      } else if (result.error) setError(t(result.error.key, result.error.values ?? {}));
      if (result.error && (result.images.length || result.documents.length))
        toast.error(t(result.error.key, result.error.values ?? {}));
    } catch (e) {
      if (!abort.signal.aborted) setError(t('attach.error.upload_failed'));
    } finally {
      setBusy(false);
      setProgress(null);
      controller.current = null;
    }
  };
  return (
    <motion.div
      className={s.overlay}
      style={{ pointerEvents: present ? undefined : 'none' }}
      onClick={() => {
        controller.current?.abort();
        onClose();
      }}
      variants={backdropVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      <motion.div
        className={s.modal}
        onClick={(event) => event.stopPropagation()}
        variants={modalVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
      >
        <button
          className={s.closeBtn}
          aria-label={t('common.close')}
          onClick={() => {
            controller.current?.abort();
            onClose();
          }}
        >
          ×
        </button>
        <h2 className={s.title}>{t('attach.title')}</h2>
        <label className={s.expiry}>
          {t('attach.expiry')}
          <select
            className={s.expiry__select}
            disabled={busy}
            value={ttlDays}
            onChange={(event) => setTtlDays(Number(event.target.value))}
          >
            {[0, 1, 7, 30].map((days) => (
              <option key={days} value={days}>
                {days === 0 ? t('attach.forever') : t('attach.days', { count: days })}
              </option>
            ))}
          </select>
        </label>
        <motion.button
          type="button"
          className={s.dropZone}
          data-dragging={dragOver}
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragOver(false);
            addFiles(event.dataTransfer.files);
          }}
        >
          <span className={s.dropText}>{t('attach.drop')}</span>
          <span className={s.dropHint}>
            {t('attach.imageHint', { formats: IMAGE_FORMAT_LABELS, size: formatSize(maxTotalImageBytes) })}
          </span>
          <span className={s.dropHint}>{t('attach.fileHint')}</span>
        </motion.button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(event) => {
            if (event.target.files) addFiles(event.target.files);
            event.target.value = '';
          }}
        />
        {error && (
          <p role="alert" className={s.errorText}>
            {error}
          </p>
        )}
        {!!imagePreviews.length && (
          <div className={s.previews}>
            {imagePreviews.map((preview) => (
              <div key={preview.url} className={s.previewItem}>
                <img src={preview.url} className={s.previewImg} alt={preview.file.name} />
              </div>
            ))}
          </div>
        )}
        {!!files.length && (
          <div className={s.docsList}>
            {files.map((file, index) => (
              <div key={index} className={s.docItem}>
                <div className={s.docInfo}>
                  <span className={s.docName}>{file.name}</span>
                  <span className={s.docSize}>{formatSize(file.size)}</span>
                  {!ALLOWED_IMAGE_FORMATS.includes(file.type) && file.size > analysisMiB * 1024 * 1024 && (
                    onDemand.includes(file.name.split('.').pop()?.toLowerCase() || '') ? (
                      <span className={s.docSize}>{t('attach.onDemand')}</span>
                    ) : (
                      <span className={s.errorText}>{t('attach.analysisWarning', { size: analysisMiB })}</span>
                    )
                  )}
                </div>
                <button
                  disabled={busy}
                  className={s.docRemove}
                  aria-label={t('common.delete')}
                  onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {busy && (
          <div role="status" className={s.dropHint}>
            {progress ? `${progress.file} — ${progress.percent}%` : t('attach.preparing')}
            <progress max={100} value={progress?.percent} style={{ width: '100%' }} />
          </div>
        )}
        <div className={s.footer}>
          <button
            className={s.btnCancel}
            onClick={() => {
              controller.current?.abort();
              onClose();
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            className={s.btnAttach}
            disabled={busy || files.length === 0}
            onClick={() => void handleAttach()}
          >
            {t('attach.action', { count: files.length })}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
