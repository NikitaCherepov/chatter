import { backdropVariants, modalVariants } from '../lib/dialog-motion';
import React, { useEffect, useRef, useState } from 'react';
import { motion, useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { IMAGE_FORMAT_LABELS, formatSize } from '../lib/attachment-files';
import { AttachmentCard } from './ChatAttachmentPreviews';
import s from './AttachModal.module.scss';
import { AttachmentExpiry } from './AttachmentExpiry';
import type { AttachmentLimits } from '../lib/attachment-upload';

type Props = {
  onClose: () => void;
  onAttach: (files: File[], days: number) => void;
  initialTtlDays: number;
  limits?: AttachmentLimits | null;
  maxTotalImageBytes: number;
};

export function AttachModal({
  onClose,
  onAttach,
  maxTotalImageBytes,
  initialTtlDays, limits,
}: Props) {
  const { t } = useTranslation();
  const present = useIsPresent();
  const [files, setFiles] = useState<File[]>([]);
  // AnimatePresence can reuse the exiting dialog when another selection opens immediately.
  useEffect(() => {
    if (!present) return;
    setFiles([]);
    setTtlDays(initialTtlDays);
  }, [present]);
  const [ttlDays, setTtlDays] = useState(initialTtlDays);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addFiles = (selected: FileList) => {
    // FileList is live and the picker is reset immediately after selection.
    const batch = Array.from(selected);
    setFiles(previous => [...previous, ...batch]);
  };
  return (
    <motion.div
      className={s.overlay}
      style={{ pointerEvents: present ? undefined : 'none' }}
      onClick={onClose}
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
          onClick={onClose}
        >
          ×
        </button>
        <h2 className={s.title}>{t('attach.title')}</h2>
        <div className={s.expiry}>
          {t('attach.expiry')}
          <div className={s.expiry__select}>
            <AttachmentExpiry days={ttlDays} onChange={setTtlDays} />
          </div>
        </div>
        <motion.button
          type="button"
          className={s.dropZone}
          data-dragging={dragOver}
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
        {files.length > 0 && (
          <div className={s.docsList}>
            {files.map((file, index) => (
              <AttachmentCard key={index} file={file} limits={limits}
                onRemove={() => setFiles(prev => prev.filter((_, i) => i !== index))} />
            ))}
          </div>
        )}
        <div className={s.footer}>
          <button className={s.btnCancel} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className={s.btnAttach}
            disabled={!files.length}
            onClick={() => onAttach(files, ttlDays)}
          >
            {t('attach.action', { count: files.length })}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
