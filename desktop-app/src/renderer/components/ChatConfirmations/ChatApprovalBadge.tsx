import { useTranslation } from 'react-i18next';
import s from '../../pages/ChatPage.module.scss';

export function ChatApprovalBadge({ count, onOpen }: { count: number; onOpen?: () => void }) {
  const { t } = useTranslation();
  const label = t('chat.approvals.queue', { count });
  if (!onOpen) return <span className={s.approvalBadge} role="img" title={label} aria-label={label} />;
  return (
    <button type="button" className={s.approvalButton} onClick={onOpen}
      title={label} aria-label={label} aria-haspopup="dialog">
      <span className={s.approvalBadge} aria-hidden="true" />
    </button>
  );
}
