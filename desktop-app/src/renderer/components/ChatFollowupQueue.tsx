import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ChatFollowup } from '../lib/api';
import type { DesktopChatAtom } from '../lib/desktop-chat-view';
import { ChatDraft } from './ChatDraft';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
import s from '../pages/ChatPage.module.scss';

export function FollowupAction({ icon, label, showLabel, disabled, onClick }: {
  icon: string; label: string; showLabel?: boolean; disabled?: boolean; onClick: () => void;
}) {
  return (
    <Tooltip content={label}>
      <button type="button" className={`${s.iconBtn} ${s.followupAction}${showLabel ? ' ' + s.followupLabeledAction : ''}`}
        data-icon={icon} aria-label={label} disabled={disabled} onClick={onClick}>
        <Icon name={icon} size={16} />
        {showLabel && <span>{label}</span>}
      </button>
    </Tooltip>
  );
}

type QueueProps = {
  turns: Array<{ id: string; text: string; failed?: boolean }>;
  onRetryTurn: (id: string) => void;
  onDismissTurn: (id: string) => void;
  items: ChatFollowup[];
  editing?: { id: string; draft: DesktopChatAtom<string> };
  busy: boolean;
  canSave: boolean;
  canPromote: boolean;
  onEdit: (item: ChatFollowup) => void;
  onSave: () => void;
  onClose: () => void;
  onPromote: (id: string) => void;
  onRemove: (id: string) => void;
};

function FollowupEditor({ draft, busy, canSave, onSave, onClose }: Pick<QueueProps, 'busy' | 'canSave' | 'onSave' | 'onClose'> & {
  draft: DesktopChatAtom<string>;
}) {
  const { t } = useTranslation();
  const copy = (text: string) => {
    const copied = window.electronAPI?.writeClipboardText
      ? window.electronAPI.writeClipboardText(text)
      : navigator.clipboard.writeText(text);
    void copied.then(
      () => toast.success(t('chat.toasts.copied')),
      () => toast.error(t('chat.toasts.copyFailed')),
    );
  };

  return (
    <ChatDraft draft={draft}>{text => <>
      <textarea
        autoFocus
        className={s.followupEditor}
        aria-label={t('chat.composer.queueEditing')}
        value={text}
        rows={2}
        disabled={busy}
        readOnly={!canSave}
        onChange={event => draft.set(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (!event.repeat) onSave();
          }
        }}
      />
      {!canSave && <div className={s.followupEditNotice} role="status">{t('chat.composer.queueEditUnavailable')}</div>}
      <div className={s.followupQueueActions}>
        {canSave ? (
          <FollowupAction icon="check" label={t('chat.composer.queueSave')} disabled={busy || !text.trim()} onClick={onSave} />
        ) : (
          <FollowupAction icon="copy" label={t('common.copy')} onClick={() => copy(text)} />
        )}
        <FollowupAction icon="close" label={t(canSave ? 'chat.composer.queueCancelEdit' : 'common.close')} disabled={busy} onClick={onClose} />
      </div>
    </>}</ChatDraft>
  );
}

export function ChatFollowupQueue({
  turns, onRetryTurn, onDismissTurn, items, editing, busy, canSave, canPromote,
  onEdit, onSave, onClose, onPromote, onRemove,
}: QueueProps) {
  const { t } = useTranslation();
  if (!items.length && !turns.length) return null;
  return (
    <section className={s.followupQueue} aria-label={t('chat.composer.queuePending')}>
      <div className={s.followupQueueTitle}><Icon name="queue" size={15} />{t('chat.composer.queuePending')}</div>
      <ul className={s.followupQueueList}>
        {turns.map(turn => (
          <li key={turn.id} className={s.followupQueueItem}>
            <div className={s.followupQueueText}>{turn.text}</div>
            {turn.failed && <div className={s.followupQueueActions}>
              <FollowupAction icon="check" label={t('common.retry')} onClick={() => onRetryTurn(turn.id)} />
              <FollowupAction icon="close" label={t('common.close')} onClick={() => onDismissTurn(turn.id)} />
            </div>}
          </li>
        ))}
        {items.map(item => (
          <li key={item.id} className={s.followupQueueItem}>
            {editing?.id === item.id ? (
              <FollowupEditor draft={editing.draft} canSave={canSave} busy={busy} onSave={onSave} onClose={onClose} />
            ) : (
              <>
                <div className={s.followupQueueText}>{item.text.trim() || t('chat.composer.queueAttachments')}</div>
                <div className={s.followupQueueActions}>
                  <FollowupAction icon="edit" label={t('chat.composer.queueEdit')} disabled={busy || !!editing} onClick={() => onEdit(item)} />
                  <FollowupAction icon="sendNow" label={t('chat.composer.queuePromote')} disabled={busy || !canPromote} onClick={() => onPromote(item.id)} />
                  <FollowupAction icon="close" label={t('chat.composer.queueRemove')} disabled={busy} onClick={() => onRemove(item.id)} />
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
