import { useState, useEffect, type ComponentProps } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { SkillProposal, SkillChange } from '../../main/local-skills';
import { localSkillScope, syncLocalSkills } from '../lib/api';
import { SkillChanges } from './SkillChanges';
import { Loader } from './Loader';
import { ConfirmationCard } from './ConfirmationCard';
import { ConfirmDialog } from './ConfirmDialog';
import s from './SettingsModal.module.scss';

export type SkillPrompt = SkillProposal & { scope: string; proposal_id: string };

export function SkillConfirmation({ proposal, onResolved, ...queueProps }: {
  proposal: SkillPrompt; onResolved: () => void;
} & Pick<ComponentProps<typeof ConfirmationCard>, 'queueControl' | 'onBusyChange'>) {
  const { t } = useTranslation();
  const { id, scope, name, version, action, enabled } = proposal;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [discard, setDiscard] = useState(false);
  const apply = action === 'apply';
  const review = useQuery({ queryKey: ['skills', scope, 'review', id], enabled: apply, retry: false, gcTime: 0,
    queryFn: () => window.electronAPI.skills.review(scope, id) });
  const stale = apply && (review.isError || review.data?.conflict || review.data?.version !== version);
  const title = action === 'toggle' ? (enabled ? 'skills.askEnable' : 'skills.askDisable') :
    action === 'delete' ? 'skills.delete' : proposal.replaceId ? 'skills.askUpdate' : 'skills.askInstall';

  useEffect(() => {
    const resolve = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.scope === scope && detail.id === id) onResolved();
    };
    window.addEventListener('skills-changed', resolve);
    return () => window.removeEventListener('skills-changed', resolve);
  }, [scope, id, onResolved]);

  async function accept(removeDraft = false) {
    if (busy || stale || scope !== localSkillScope()) return;
    setBusy(true);
    try {
      const request: SkillChange = action === 'apply' ? { action: removeDraft ? 'discard' : 'apply', id, version } :
        action === 'toggle' ? { action, id, enabled: !!enabled, revision: version } : { action, id, revision: version };
      await window.electronAPI.skills.change(scope, request);
      window.dispatchEvent(new CustomEvent('skills-changed', { detail: { scope, id } }));
      await syncLocalSkills();
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  return <><ConfirmationCard {...queueProps} id={proposal.proposal_id} title={t(title, { name })}
    actions={<>
      <button className={s.saveBtn} disabled={busy || error || stale} onClick={() => void accept()}>
        {t(action === 'delete' ? 'common.delete' : 'appearance.apply')}
      </button>
      <button className={s.cancelBtn} disabled={busy} onClick={onResolved}>{t(apply ? 'skills.later' : 'common.cancel')}</button>
      {apply && <button className={s.cancelBtn} disabled={busy || error || stale} onClick={() => setDiscard(true)}>{t('skills.discard')}</button>}
    </>}>
    {apply && <p>{t(proposal.replaceId ? 'skills.draftHint' : 'skills.review')}</p>}
    {apply && review.isPending && <Loader>{t('common.loading')}</Loader>}
    {review.data && <SkillChanges review={review.data} source={proposal.source} />}
    {(error || (stale && !review.isPending && !review.data?.conflict)) && <p role="alert">{t('skills.changed')}</p>}
    {action === 'delete' && <p>{t('skills.original')}</p>}
  </ConfirmationCard>
  {discard && <ConfirmDialog open title={t('skills.askDiscard', { name })} text={t('skills.discardHint')}
    confirmDisabled={busy} onCancel={() => setDiscard(false)} onConfirm={() => { setDiscard(false); void accept(true); }} />}
  </>;
}
