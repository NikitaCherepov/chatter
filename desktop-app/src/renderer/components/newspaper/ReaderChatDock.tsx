import type { KeyboardEventHandler, ReactNode, Ref } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '../Tooltip';
import s from './Newspaper.module.scss';

type Props = {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  skin: string;
  handle: ReactNode;
  label: string;
  caption: string;
  title: string;
  children: ReactNode;
  handleRef?: Ref<HTMLButtonElement>;
  onKeyDown?: KeyboardEventHandler<HTMLElement>;
};

export function ReaderChatDock({ open, onOpen, onClose, skin, handle, label, caption, title, children, handleRef, onKeyDown }: Props) {
  const { t } = useTranslation();
  const tab = (
    <motion.button key="handle" ref={handleRef} type="button" className={s.readerChatHandle} data-style={skin}
      aria-label={label} aria-expanded="false" onClick={onOpen}
      initial={{ opacity: 0, x: 44 }} animate={{ opacity: 1, x: 0 }}
      whileHover={{ x: -8 }} exit={{ opacity: 0, x: 52 }}
      transition={{ duration: .18, ease: 'easeOut' }}>
      {typeof handle === 'string' ? <span>{handle}</span> : handle}
    </motion.button>
  );
  return (
    <AnimatePresence initial={false} mode="wait">
      {!open ? (
        typeof handle === 'string' ? tab : <Tooltip key="handle" content={label} delayDuration={300}>{tab}</Tooltip>
      ) : (
        <motion.aside key="panel" className={s.readerChatPanel} data-style={skin} aria-label={label} onKeyDown={onKeyDown}
          initial={{ opacity: 0, x: 350 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 350 }}
          transition={{ duration: .24, ease: [0.22, 1, 0.36, 1] }}>
          <header>
            <div><span>{caption}</span><strong>{title}</strong></div>
            <button type="button" className={s.readerChatClose} onClick={onClose}>{t('common.close')}</button>
          </header>
          {children}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
