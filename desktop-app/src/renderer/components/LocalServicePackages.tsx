import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from './ConfirmDialog';
import type { Integration } from './LocalAssignments';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { LocalModelPackageId } from '../../main/local-model-packages';
import type { ModelPackageAction } from '../../main/model-packages';
import { ModelActionButton } from './ModelActionButton';
import { Button } from './UiPrimitives';
import s from './LocalAdmin.module.scss';

const packages = [
  { id: 'd3-edge', name: 'D3 Edge', role: 'decision' },
  { id: 'e5-small', name: 'Multilingual E5 Small', role: 'embeddings' },
] as const;
type Action = { id: LocalModelPackageId; action: ModelPackageAction };
const statusKey = ['local-model-packages', 'status'] as const;
const actionKey = ['local-model-packages', 'action'] as const;

export function LocalServicePackages({ integrations, busy, onUse }: {
  integrations: Record<'decision' | 'embeddings', Integration | null>;
  busy: boolean;
  onUse: (id: LocalModelPackageId) => Promise<void>;
}) {
  const [dialog, setDialog] = useState<{ id: LocalModelPackageId; name: string; remove?: boolean }>();
  const [switching, setSwitching] = useState<LocalModelPackageId>();
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const pending = useMutationState({
    filters: { mutationKey: actionKey, status: 'pending' },
    select: mutation => mutation.state.variables as Action,
  });
  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => window.electronAPI.localModelPackageStatus(),
    networkMode: 'always',
    refetchInterval: query => pending.length || Object.values(query.state.data ?? {}).some(item => item.downloading) ? 750 : false,
  });
  const change = useMutation({
    mutationKey: actionKey,
    networkMode: 'always',
    mutationFn: ({ id, action }: Action) => window.electronAPI.localModelPackageAction(id, action),
    onError: (error: Error, { action, id }) => {
      if (error.message.includes('speech_download_cancelled')) return;
      const name = packages.find(item => item.id === id)?.name;
      const key = action === 'install' ? 'dictationInstallFailed' : action === 'remove' ? 'dictationRemoveFailed' : 'dictationCancelFailed';
      toast.error(`${name} · ${t('settings.voice.' + key)}`, { description: error.message });
    },
    onSettled: () => client.invalidateQueries({ queryKey: statusKey }),
  });
  const mb = new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 });
  return <>
    <div className={s.manager__packageHeading}>
      <strong>{t('modelManager.localPackages')}</strong>
      <small>{t('modelManager.packageHint')}</small>
    </div>
    {status.isError && <div role="alert" className={s.manager__error}>
      {t('settings.voice.dictationStatusFailed')}
      <Button busy={status.isFetching} onClick={() => void status.refetch()}>{t('modelManager.reload')}</Button>
    </div>}
    {!status.isError && <div className={s.manager__group}>
      {packages.map(({ id, name, role }) => {
        const item = status.data?.[id];
        const unavailable = item?.runtimeAvailable === false;
        const info = integrations[role];
        const selected = info?.source === 'local' || info?.provider === 'local';
        const active = selected && info?.enabled !== false;
        const working = pending.some(job => job.id === id && job.action !== 'install');
        const installing = item?.downloading || pending.some(job => job.id === id && job.action === 'install');
        const progress = item && item.total > 0 ? Math.min(100, Math.floor(100 * item.received / item.total)) : undefined;
        const size = item && item.total > 0 ? mb.format(item.total / 1_000_000) : '';
        const caption = installing ? t('settings.voice.dictationDownloading')
          : item?.installed ? t('settings.voice.dictationInstalled') : t('settings.voice.dictationDownload');
        return <div key={id} className={s.manager__row}>
          <div className={s.manager__copy}>
            <strong>{name}</strong>
            <small>{t('modelManager.' + role)}{size && ' · ' + size}{item?.installed && !active && ' · ' + caption}</small>
            {unavailable && <small>{t('settings.voice.dictationRuntimeUnavailable')}</small>}
          </div>
          {!item ? <small role="status">{t('modelManager.packageChecking')}</small>
            : installing ? <div className={s.manager__package}>
              <span>{progress === undefined ? caption : progress + '%'}</span>
              <ModelActionButton icon="close" label={t('settings.voice.dictationCancelDownload') + ' · ' + name}
                disabled={working || !item.downloading} onClick={() => change.mutate({ id, action: 'cancel' })} />
            </div> : item.installed ? <div className={s.manager__row}>
              {active ? <strong className={s.manager__activePackage}>{t('modelManager.packageActive')}</strong>
                : <Button busy={switching === id} disabled={!info || unavailable || working || busy} onClick={() => setDialog({ id, name })}>
                  {t(switching === id && role === 'embeddings' ? 'modelManager.reindexing' : 'modelManager.packageUse')}</Button>}
              {!selected && <ModelActionButton icon="trash" label={t('settings.voice.dictationRemoveDownload') + ' · ' + name}
                disabled={!info || working || busy} onClick={() => setDialog({ id, name, remove: true })} />}
            </div> : !unavailable && <div className={s.manager__package}>
              <ModelActionButton icon="download" caption={caption} label={caption + ' · ' + name}
                disabled={working} onClick={() => change.mutate({ id, action: 'install' })} />
            </div>}
          {installing && <progress className={s.manager__progress} aria-label={name} max={100} value={progress} />}
        </div>;
      })}
    </div>}
    {dialog && createPortal(<ConfirmDialog open title={dialog.name}
      text={dialog.remove ? t('modelManager.packageRemove', { name: dialog.name })
        : t(dialog.id === 'd3-edge' ? 'modelManager.useDecision' : 'modelManager.useEmbeddings')}
      confirmTone={dialog.remove ? 'danger' : 'primary'} confirmDisabled={busy}
      confirmLabel={dialog.remove ? t('common.delete') : t('modelManager.packageUse')}
      onCancel={() => setDialog(undefined)} onConfirm={() => {
        setDialog(undefined);
        if (dialog.remove) change.mutate({ id: dialog.id, action: 'remove' });
        else {
          setSwitching(dialog.id);
          void onUse(dialog.id).finally(() => setSwitching(undefined));
        }
      }} />, document.body)}
  </>;
}
