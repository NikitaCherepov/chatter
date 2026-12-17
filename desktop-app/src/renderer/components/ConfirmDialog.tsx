import { backdropVariants, modalVariants } from '../lib/dialog-motion';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import s from './ConfirmDialog.module.scss';

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  text?: string;
  confirmLabel?: string;
  confirmTone?: 'danger' | 'primary';
  confirmFirst?: boolean;
  confirmDisabled?: boolean;
  alternative?: { label: string; onClick: () => void };
  input?: {
    value: string;
    placeholder?: string;
    maxLength?: number;
    multiline?: boolean;
    onChange: (value: string) => void;
  };
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmDialog({
  open,
  title,
  text,
  confirmLabel,
  confirmTone = 'danger',
  confirmFirst = false,
  confirmDisabled = false,
  alternative,
  input,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  const cancelButton = (
    <button className={s.confirmCancel} onClick={onCancel}>{t('common.cancel')}</button>
  );
  const confirmButton = (
    <button
      className={confirmTone === 'primary' ? s.confirmPrimary : s.confirmDanger}
      onClick={onConfirm}
      disabled={confirmDisabled}
    >
      {confirmLabel ?? t('common.delete')}
    </button>
  );
  return (
    <motion.div
      key="confirm-dialog"
      role="dialog" aria-modal={open} aria-label={title}
      className={s.overlay}
      onClick={onCancel}
      style={{ pointerEvents: open ? 'auto' : 'none' }}
      variants={backdropVariants}
      initial="hidden"
      animate={open ? 'visible' : 'hidden'}
      exit="exit"
    >
      <motion.div
        className={s.confirmDialog}
        onClick={(e) => e.stopPropagation()}
        variants={modalVariants}
        initial="hidden"
        animate={open ? 'visible' : 'hidden'}
        exit="exit"
      >
        <div className={s.confirmTitle}>{title}</div>
        {text && <div className={s.confirmText}>{text}</div>}
        {input && (input.multiline ? (
          <textarea
            className={`${s.confirmInput} ${s.confirmTextarea}`}
            value={input.value}
            placeholder={input.placeholder}
            maxLength={input.maxLength}
            autoFocus
            onChange={event => input.onChange(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') onCancel();
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !confirmDisabled) onConfirm();
            }}
          />
        ) : (
          <input
            className={s.confirmInput}
            value={input.value}
            placeholder={input.placeholder}
            maxLength={input.maxLength}
            autoFocus
            onChange={event => input.onChange(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') onCancel();
              if (event.key === 'Enter' && !confirmDisabled) onConfirm();
            }}
          />
        ))}
        <div className={s.confirmBtns} data-stacked={alternative ? true : undefined}>
          {confirmFirst && confirmButton}
          {alternative && <button className={s.confirmCancel} disabled={confirmDisabled}
            onClick={alternative.onClick}>{alternative.label}</button>}
          {cancelButton}
          {!confirmFirst && confirmButton}
        </div>
      </motion.div>
    </motion.div>
  );
}
