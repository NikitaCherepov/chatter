import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useIsMutating, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ModelPackageAction } from '../../main/model-packages';
import { useApi } from '../lib/api-context';
import { Select } from './Select';
import { apiFetch, API_BASE, type DecisionChoice } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useInvalidateMemory } from '../lib/memory-queries';
import { ConfirmDialog } from './ConfirmDialog';
import { DownloadableModelSelect } from './DownloadableModelSelect';
import { Button } from './UiPrimitives';
import type { SelectOption } from './Select';
import s from './LocalAdmin.module.scss';

const packages = {
  decision: { id: 'd3-edge', name: 'D3 Edge', path: 'decision' },
  embeddings: { id: 'e5-small', name: 'Multilingual E5 Small', path: 'vector-memory' },
} as const;
type Role = keyof typeof packages;
type Props = { role: Role; compact?: boolean; disabled?: boolean; fallback?: ReactNode };
type Service = { enabled?: boolean; source?: string; provider: string; model: string; hasApiKey: boolean };
type Collection = { collectionName: string; status: string; provider: string; model: string; baseUrl: string; apiKeyId: number | null };
const statusKey = ['local-model-packages', 'status'] as const;
const actionKey = ['local-model-packages', 'action'] as const;

export function LocalServiceSelect({ fallback, ...props }: Props) {
  const { user } = useAuth();
  const pc = window.electronAPI?.localSession;
  const manage = typeof window.electronAPI?.localModelPackageStatus === 'function' &&
    (pc ? user?.is_admin === 1 || user?.role === 'admin' : props.compact && props.role === 'decision');
  return manage ? <ServiceField {...props} /> : <>{fallback}</>;
}

export function DecisionPreference({ choice, available, onConfigure }: {
  choice?: DecisionChoice; available: boolean; onConfigure?: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { own, preferred, peer, connected } = choice ?? {};
  const pc = !!window.electronAPI?.localSession;
  const local = t('storageSwitch.local');
  const server = t('storageSwitch.server');
  const here = pc ? local : server;
  const there = pc ? server : local;
  const missing = t('modelManager.decisionUnset');
  const unavailable = t('modelManager.decisionUnavailable');
  const native = own || (!choice && available ? t('modelManager.decisionCurrent') : missing);
  const peerStatus = connected === false
    ? t(pc ? 'modelManager.decisionDisconnected' : 'modelManager.decisionOffline')
    : connected ? missing : unavailable;
  const offline = preferred && preferred !== 'own' && preferred !== peer?.id;
  const options: SelectOption[] = [
    { value: '', label: [t('modelManager.decisionDefault'), here, native].join(' · ') },
  ];
  for (const source of ['pc', 'server']) {
    const isPc = source === 'pc';
    const current = isPc === pc;
    const model = current ? own : peer?.model;
    const label = isPc ? local : server;
    const status = current ? native : peerStatus;
    options.push({
      value: current ? 'own' : peer?.id ?? (offline ? preferred : 'missing'),
      label: label + ' · ' + (model || status),
      disabled: !model,
      hint: !isPc && !model && status === missing ? t('modelManager.decisionAdmin') : undefined,
    });
  }
  if (offline && peer) options.push({ value: preferred, label: there + ' · ' + unavailable, disabled: true });
  if (window.electronAPI?.localAvailable && onConfigure)
    options.push({ value: 'configure', label: t('modelManager.decisionConfigure') + ' →' });
  const save = useMutation({
    networkMode: 'always',
    mutationFn: (id: string) => apiFetch('/api/v1/user/preferred-decision', {
      method: 'PUT', body: JSON.stringify({ id: id || null }),
    }),
    onError: () => toast.error(t('modelManager.saveFailed')),
    onSettled: async () => {
      for (const key of ['intuition', 'auto-confirmation'])
        await client.invalidateQueries({ queryKey: [key, API_BASE] });
    },
  });
  const label = t('modelManager.personalDecision');
  return <div className={s.manager__service}>
    <div className={s.manager__copy}><strong>{label}</strong>
      <small>{t('modelManager.decisionScope')}{offline && own ? ' · ' + here + ' · ' + own : ''}</small>
    </div>
    <Select floating ariaLabel={label} options={options} disabled={save.isPending}
      value={preferred ?? ''} onChange={id => {
        if (id === 'configure') onConfigure?.();
        else if (id !== (preferred ?? '')) save.mutate(id);
      }} />
  </div>;
}

function ServiceField({ role, compact, disabled }: Props) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const invalidateMemory = useInvalidateMemory();
  const { apiFetch } = useApi();
  const { id, name, path } = packages[role];
  const memory = role === 'embeddings';
  const base = '/api/v1/admin/panel/' + path;
  const serviceKey = ['local-service', 'pc', role];
  const [dialog, setDialog] = useState<string>();
  const [preview, setPreview] = useState(false);
  const settings = useQuery({
    queryKey: serviceKey, staleTime: 0,
    queryFn: ({ signal }) => apiFetch<Service>(base + '/settings', { signal }),
    networkMode: 'always',
  });
  const info = settings.data;
  const assigned = memory ? info?.provider === 'local' : info?.source === 'local';
  const local = assigned && info?.enabled !== false;
  const backups = useQuery({
    queryKey: [...serviceKey, 'backups'],
    enabled: memory && local,
    queryFn: ({ signal }) => apiFetch<Collection[]>(base + '/collections', { signal }),
    networkMode: 'always',
  });
  const jobs = useMutationState({
    filters: { mutationKey: [...actionKey, id], status: 'pending' },
    select: mutation => mutation.state.variables as ModelPackageAction,
  });
  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => window.electronAPI.localModelPackageStatus(),
    networkMode: 'always',
    refetchInterval: query => jobs.length || Object.values(query.state.data ?? {}).some(item => item.downloading) ? 750 : false,
  });
  const change = useMutation({
    mutationKey: [...actionKey, id],
    networkMode: 'always',
    mutationFn: (action: ModelPackageAction) => window.electronAPI.localModelPackageAction(id, action),
    onError: (error: Error, action) => {
      if (error.message.includes('speech_download_cancelled')) return;
      const key = action === 'install' ? 'dictationInstallFailed' : action === 'remove' ? 'dictationRemoveFailed' : 'dictationCancelFailed';
      toast.error(name + ' · ' + t('settings.voice.' + key), { description: error.message });
    },
    onSettled: () => client.invalidateQueries({ queryKey: statusKey }),
  });
  const switching = useIsMutating({ mutationKey: serviceKey }) > 0;
  const apply = useMutation({
    mutationKey: serviceKey,
    networkMode: 'always',
    mutationFn: async (target: string) => {
      if (memory) {
        if (target === id) await apiFetch(base + '/migrate-embedding', {
          method: 'POST', body: JSON.stringify({ provider: 'local', model: id }),
        });
        else await apiFetch(base + '/collections/' + encodeURIComponent(target) + '/activate', { method: 'POST' });
      } else {
        await apiFetch(base + '/settings', { method: 'PUT', body: JSON.stringify({
          source: target === id ? 'local' : 'external', enabled: target !== 'off',
        }) });
      }
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: serviceKey });
      if (memory) void invalidateMemory();
      else for (const key of ['intuition', 'auto-confirmation'])
        void client.invalidateQueries({ queryKey: [key, API_BASE] });
      toast.success(t('modelManager.saved'));
    },
    onError: () => toast.error(t('modelManager.saveFailed')),
  });

  const item = status.data?.[id];
  const downloading = !!item?.downloading || jobs.includes('install');
  const managing = jobs.some(job => job !== 'install');
  const unavailable = item?.runtimeAvailable === false;
  const active = local ? id : info?.enabled === false ? 'off' : info?.hasApiKey ? 'external' : '';
  const label = t('modelManager.' + (compact ? role : memory ? 'memoryModel' : 'decisionModel'));
  const options: SelectOption[] = [{
    value: id, label: name, disabled: unavailable, hint: t('modelManager.onDevice'),
    badge: item && {
      text: t('settings.voice.' + (unavailable ? 'dictationUnavailable' : downloading ? 'dictationDownloading'
        : item.installed ? 'dictationInstalled' : 'dictationDownloadRequired')),
      color: unavailable ? 'warning' : item.installed ? 'success' : 'info',
    },
  }];
  if (info?.hasApiKey && (!memory || !local)) {
    options.push({ value: 'external', label: info.model, hint: t('modelManager.externalApi') });
  }
  if (memory && local) {
    const seen = new Set<string>();
    for (const row of backups.data ?? []) {
      if (row.provider === 'local' || row.status !== 'backup' || !row.apiKeyId) continue;
      const key = JSON.stringify([row.baseUrl, row.model, row.apiKeyId]);
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({ value: row.collectionName, label: row.model, hint: row.baseUrl });
    }
  }
  if (!memory) options.push({ value: 'off', label: t('modelManager.disabled') });
  if (!options.some(option => option.value !== id && option.value !== 'off')) {
    options.push({ value: 'no-api', label: t('modelManager.externalApi'), disabled: true,
      hint: t('modelManager.noServiceApi') });
  }
  const showLocal = preview || local || downloading;
  const busy = switching || disabled;
  const failed = settings.isError || status.isError || (local && memory && backups.isError);
  const hint = failed ? t('modelManager.unavailable') : switching && memory ? t('modelManager.reindexing')
    : !info || !item ? t('modelManager.packageChecking')
    : local ? (item.installed ? t('modelManager.onDevice') : t('settings.voice.dictationDownloadRequired'))
    : showLocal && active === 'external' ? t('settings.voice.dictationCurrentlyUsing', { model: info.model })
    : showLocal ? t(item.installed ? 'modelManager.confirmService' : 'modelManager.downloadService')
    : active === 'external' ? t('modelManager.externalApi') : t(memory ? 'modelManager.selectService' : 'modelManager.decisionHint');
  function choose(target: string) {
    setPreview(target === id && !local);
    if (target === active || (target === id && !item?.installed)) return;
    setDialog(target);
  }

  return <div className={compact ? s.manager__assignment : s.manager__service}>
    <div className={s.manager__copy}><strong>{label}</strong>
      <small role="status">{hint}</small>
    </div>
    {failed ? <Button onClick={() => {
      void settings.refetch(); void status.refetch();
      if (memory && local) void backups.refetch();
    }}>{t('modelManager.reload')}</Button> :
      <DownloadableModelSelect floating ariaLabel={label} options={options} disabled={!info || !item || busy}
        placeholder={t('localModelSetup.choose')} value={showLocal ? id : active} onChange={choose}
        model={showLocal && !unavailable ? item : undefined} downloading={downloading} managing={managing}
        onDownload={() => { setPreview(true); change.mutate('install'); }}
        onCancel={() => change.mutate('cancel')}
        onUse={!local ? () => setDialog(id) : undefined}
        onRemove={!assigned ? () => setDialog('remove') : undefined} />}
    {dialog && createPortal(<ConfirmDialog open
      title={dialog === 'remove' ? name : dialog === 'off' ? t('modelManager.decisionModel') : options.find(o => o.value === dialog)?.label ?? label}
      text={dialog === 'remove' ? t('modelManager.packageRemove', { name }) : dialog === 'off'
        ? t('modelManager.disableDecision') : dialog !== id
        ? t(memory ? 'modelManager.restoreEmbeddings' : 'modelManager.restoreDecision')
        : t(memory ? 'modelManager.useEmbeddings' : 'modelManager.useDecision')}
      confirmTone={dialog === 'remove' ? 'danger' : 'primary'} confirmDisabled={busy}
      confirmLabel={dialog === 'remove' ? t('common.delete') : dialog === 'off' ? t('common.save') : t('modelManager.packageUse')}
      onCancel={() => setDialog(undefined)} onConfirm={() => {
        setDialog(undefined);
        setPreview(false);
        if (dialog === 'remove') change.mutate('remove');
        else apply.mutate(dialog);
      }} />, document.body)}
  </div>;
}
