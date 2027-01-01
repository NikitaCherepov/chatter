import { savedServerHost } from '../lib/api';
import { useChatWindow } from '../lib/chat-window-context';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { PopoverSurface } from './PopoverSurface';
import s from './ModelSettingsPopover.module.scss';

export function ModelSettingsPopover({ label, className, children }: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { document } = useChatWindow();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!open || !root) return;
    const measure = () => {
      const { right, bottom } = root.getBoundingClientRect();
      root.style.setProperty('--model-anchor-right', right + 'px');
      root.style.setProperty('--model-anchor-bottom', bottom + 'px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root.parentElement ?? root);

    const selected = root.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]');
    selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    selected?.focus({ preventScroll: true });
    return () => observer.disconnect();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`${s.root} ${className || ''}`}>
      <button ref={triggerRef} type="button" className={s.trigger} title={label}
        data-appearance-part="model-select" data-effect-expanded={open}
        aria-expanded={open} onClick={() => setOpen(value => !value)}
        onKeyDown={event => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          setOpen(true);
        }}>
        <span key={label}>{label}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <AnimatePresence>{open && <PopoverSurface className={s.panel}>
        <div className={s.content}>
          <div className={s.heading}>
            <span>{t('chat.model.label')}</span>
            <button type="button" aria-label={t('common.close')} onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
            }}>×</button>
          </div>
          {children}
          {open && window.electronAPI?.localSession && !savedServerHost() &&
            <button type="button" className={s.connect} onClick={() => {
              setOpen(false);
              window.dispatchEvent(new Event('chatter:connect-server'));
            }}>{t('auth.start.server')}</button>}
        </div>
      </PopoverSurface>}</AnimatePresence>
    </div>
  );
}
