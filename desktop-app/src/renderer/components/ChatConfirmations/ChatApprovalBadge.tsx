import { useTranslation } from 'react-i18next';
import s from '../../pages/ChatPage.module.scss';

export function ChatApprovalBadge({ count, onOpen }: { count: number; onOpen?: () => void }) {
  const { t } = useTranslation();
  const label = t('chat.approvals.queue', { count });
  const badge = (
    <span className={s.approvalBadge} role="img" title={label} aria-label={label}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v6m0 4h.01" />
      </svg>
      {(!!onOpen || count > 1) && count}
    </span>
  );
  return onOpen ? <button type="button" className={s.approvalButton} onClick={onOpen}
    title={label} aria-label={label} aria-haspopup="dialog">{badge}</button> : badge;
}
