import { useEffect, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmationCard } from './ConfirmationCard';
import { useWidgets } from '../lib/widgets';
import { openWidgetPreview, widgetApplied, WIDGET_APPLIED_EVENT, type WidgetProposal } from '../lib/widget-preview';
import s from './SettingsModal.module.scss';
export function WidgetConfirmation({ proposal, onResolved, ...queueProps }: {
  proposal: WidgetProposal; onResolved: () => void;
} & Pick<ComponentProps<typeof ConfirmationCard>, 'queueControl' | 'onBusyChange'>) {
  const { t } = useTranslation(), widgets = useWidgets(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const applied = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.projectId === proposal.projectId && detail.scope === proposal.scope) onResolved();
    };
    window.addEventListener(WIDGET_APPLIED_EVENT, applied);
    return () => window.removeEventListener(WIDGET_APPLIED_EVENT, applied);
  }, [proposal, onResolved]);
  return <ConfirmationCard {...queueProps} id={proposal.proposal_id} title={t('widgets.preview.proposal')}
    actions={<>
      <button className={s.cancelBtn} disabled={busy} onClick={() => openWidgetPreview(proposal)}>{t('appearance.preview')}</button>
      <button className={s.saveBtn} disabled={busy || widgets.scope !== proposal.scope} onClick={async () => {
        setBusy(true); setError('');
        try { await widgets.command('apply', { projectId: proposal.projectId, version: proposal.version }); widgetApplied(proposal); onResolved(); }
        catch (e: any) { setError(e.message); }
        finally { setBusy(false); }
      }}>{t('appearance.apply')}</button>
      <button className={s.cancelBtn} disabled={busy} onClick={onResolved}>{t('appearance.dismiss')}</button>
    </>}>
    <strong>{proposal.name}</strong><p>{t('widgets.preview.proposalHelp')}</p>
    {error && <p role="alert">{error}</p>}
  </ConfirmationCard>;
}
