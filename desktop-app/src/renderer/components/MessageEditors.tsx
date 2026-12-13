import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { DesktopChatAtom } from '../lib/desktop-chat-view';
import s from '../pages/ChatPage.module.scss';

export function MessageEditor({ draft, onSave, onCancel }: {
  draft: DesktopChatAtom<string>;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const text = useSyncExternalStore(draft.subscribe, draft.read);
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const editor = ref.current;
    if (!editor) return;
    editor.style.height = 'auto';
    editor.style.height = `${editor.scrollHeight}px`;
  }, [text]);

  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className={s.editWrap}>
      <textarea
        className={s.editTextarea}
        value={text}
        onChange={event => draft.set(event.target.value)}
        ref={ref}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            onSave();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
      />
      <div className={s.editActions}>
        <button className={s.editSaveBtn} onClick={onSave}>{t('common.save')}</button>
        <button className={s.editCancelBtn} onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}

export function RegenerationHint({ sending, onSubmit, onClose }: {
  sending: boolean;
  onSubmit: (text: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const present = useIsPresent();
  useLayoutEffect(() => {
    if (!present) return;
    // A quick reopen can reverse the exit animation without mounting a new field.
    setText('');
    ref.current?.focus({ preventScroll: true });
  }, [present]);

  const disabled = !text.trim() || sending || !present;
  const submit = () => { if (!disabled) onSubmit(text); };
  return <>
    <input
      className={s.regenHintInput}
      ref={ref}
      placeholder={t('chat.message.regenerateHintPlaceholder')}
      value={text}
      onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter' && !event.repeat) submit();
        else if (event.key === 'Escape') onClose();
      }}
    />
    <button className={s.regenHintSend} onClick={submit} disabled={disabled} title={t('common.send')}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
        <polygon points="5 3 19 12 5 21 5 3" />
      </svg>
    </button>
  </>;
}
