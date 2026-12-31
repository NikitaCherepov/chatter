import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ApiError, apiFetch } from '../lib/api';
import { editLocalModel, groupLocalModels, type LocalModelSettings, type LocalModel } from '../lib/local-models';
import type { ChatGptConnection } from './ChatGptSettings';
import { Icon } from './Icon';
import { LocalAssignments, primaryRoles, type Integration, type Provider } from './LocalAssignments';
import LocalModelEditor, { loopback } from './LocalModelEditor';
import LocalModelSetup, { setupErrorMessage } from './LocalModelSetup';
import { LocalAdminPanel, type PanelTarget } from './LocalAdminPanel';
import { Button } from './UiPrimitives';
import controls from './SettingsModal.module.scss';
import s from './LocalAdmin.module.scss';

const panel = '/api/v1/admin/panel/';
type View = { page: 'connections' | 'assignments' } | { page: 'add'; provider?: Provider }
  | { page: 'edit'; provider: Provider; model?: LocalModel };
type KeyInfo = { id: number; name: string; key_prefix: string };
async function load(signal: AbortSignal) {
  const integration = (path: string) => apiFetch<Integration>(panel + path + '/settings', { signal }).catch(() => null);
  const [settings, { connections }, keys, decision, embeddings] = await Promise.all([
    apiFetch<LocalModelSettings>(panel + 'model-settings', { signal }),
    apiFetch<{ connections: ChatGptConnection[] }>(panel + 'chatgpt/connections', { signal }),
    apiFetch<KeyInfo[]>(panel + 'api-keys', { signal }),
    integration('decision'), integration('vector-memory'),
  ]);
  return { settings, connections, keys, decision, embeddings };
}

function providerName(baseUrl: string) {
  const url = new URL(baseUrl);
  const known: Record<string, string> = {
    'api.deepseek.com': 'DeepSeek', 'openrouter.ai': 'OpenRouter', 'api.synthetic.new': 'Synthetic',
  };
  return Object.hasOwn(known, url.hostname) ? known[url.hostname] : url.host;
}

function CatalogCheck({ provider }: { provider: Provider }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string }>();
  async function check() {
    setBusy(true);
    setResult(undefined);
    try {
      const { chatGptConnectionId, apiKeyId, baseUrl } = provider;
      const body = chatGptConnectionId ? { source: 'chatgpt', connectionId: chatGptConnectionId } : { apiKeyId, baseUrl };
      const { models } = await apiFetch<{ models: { id: string }[] }>(panel + 'setup/list', {
        method: 'POST', body: JSON.stringify(body),
      });
      const ids = new Set(models.map(m => m.id));
      const absent = provider.models.filter(m => !ids.has(m.card.model));
      setResult({ ok: !absent.length, message: absent.length
        ? t('modelManager.absent', { ids: absent.map(m => m.card.model).join(', ') })
        : t('modelManager.available', { count: ids.size }) });
    } catch (reason) { setResult({ ok: false, message: setupErrorMessage(reason, t) }); }
    finally { setBusy(false); }
  }
  return <div className={s.manager__row}>
    <Button variant="ghost" busy={busy} onClick={check}><Icon name="refresh" size={14} />{t('modelManager.check')}</Button>
    {result && <small role="status" className={result.ok ? s.manager__ok : s.manager__error}>{result.message}</small>}
  </div>;
}

export default function LocalAdmin({ onModels }: { onModels: () => void }) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>({ page: 'connections' });
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>();
  const [error, setError] = useState('');
  const [reload, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const home = () => { setError(''); setView({ page: 'connections' }); };
  const reloadData = () => {
    if (view.page !== 'assignments') home();
    setData(undefined);
    setError('');
    refresh(n => n + 1);
  };
  const [target, advanced] = useState<PanelTarget | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(() => { if (!controller.signal.aborted) setError('loadFailed'); });
    return () => controller.abort();
  }, [reload]);
  useEffect(() => { root.current?.scrollTo(0, 0); }, [view, error]);

  async function update(action: () => Promise<LocalModelSettings | void>, service = false) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const saved = await action();
      toast.success(t('modelManager.saved'), { id: 'local-models-saved' });
      if (saved && data && (view.page === 'connections' || view.page === 'assignments')) {
        setData({ ...data, settings: saved });
      } else if (service) refresh(n => n + 1);
      else reloadData();
    } catch (reason) {
      setError(reason instanceof ApiError && reason.code === 'model_settings_changed' ? 'changed' : 'saveFailed');
    } finally { setBusy(false); }
  }

  const failure = error && <div role="alert" className={s.manager__error}>{t('modelManager.' + error)}
    <Button onClick={reloadData}>{t('modelManager.reload')}</Button></div>;
  if (!data) return <div className={controls.panel}>{failure || t('common.loading')}</div>;
  const { settings, connections, keys } = data;
  const save = (next: LocalModelSettings, forgetKeyId?: number | null) => void update(() => apiFetch<LocalModelSettings>(panel + 'model-settings', {
    method: 'PUT', body: JSON.stringify({ ...next, expectedSettings: settings, forgetKeyId }),
  }));
  const groups = groupLocalModels(settings, connections);
  // A signed-in subscription is still available after removing its last model.
  for (const account of connections) {
    if (!groups.some(g => g.chatGptConnectionId === account.id)) groups.push({
      key: 'chatgpt-' + account.id, chatGptConnectionId: account.id, baseUrl: 'https://api.openai.com/v1',
      apiKeyId: null, manualOnly: !(account.canAssignAuto ?? account.shared), models: [],
    });
  }
  const providers = groups.map(group => {
    const account = connections.find(a => a.id === group.chatGptConnectionId);
    const key = keys.find(k => k.id === group.apiKeyId);
    const prefix = key?.key_prefix;
    const name = account ? 'ChatGPT · ' + (account.name || account.email)
      : key?.name === 'LM Studio' && loopback(new URL(group.baseUrl)) ? 'LM Studio' : providerName(group.baseUrl);
    const subtitle = account?.email || group.baseUrl + (prefix && prefix !== '••••' ? ' · ' + prefix : '');
    return { ...group, name, subtitle };
  });
  const active = primaryRoles(settings);
  const assignments = view.page === 'assignments';

  return <div className={controls.panel} ref={root}>
    <div className={s.manager}>
      {target && <LocalAdminPanel target={target} close={() => { advanced(null); reloadData(); }} />}
      {failure}
      {view.page === 'add' ? <LocalModelSetup add={groups.some(g => g.models.length)} existing={view.provider}
        onCancel={reloadData} onDone={reloadData} onAdvanced={() => advanced('models')} /> :
        view.page === 'edit' ? <LocalModelEditor settings={settings} connection={view.provider} model={view.model}
          account={connections.find(a => a.id === view.provider.chatGptConnectionId)} busy={busy}
          onBack={home} onSave={save} onReload={reloadData} onAccount={name => void update(() =>
            apiFetch<void>(panel + 'chatgpt/connections/' + view.provider.chatGptConnectionId,
              name ? { method: 'PATCH', body: JSON.stringify({ name }) } : { method: 'DELETE' }))} /> : <>
        <div className={s.manager__header}>
          <div className={s.manager__copy}><strong>{t('modelManager.title')}</strong><small>{t('modelManager.local')}</small></div>
          <Button variant="primary" disabled={busy} onClick={() => setView({ page: 'add' })}>
            <Icon name="plus" size={15} />{t('modelManager.connect')}
          </Button>
        </div>
        <div className={s.manager__tabs}>
          {(['connections', 'assignments'] as const).map(page => <button key={page} type="button" disabled={busy}
            aria-pressed={page === view.page} onClick={() => { setError(''); setView({ page }); }}>{t('modelManager.' + page)}</button>)}
          <button type="button" disabled={busy} onClick={() => advanced('models')}>{t('modelManager.panel')}<Icon name="external" size={14} /></button>
        </div>
        {assignments ? <LocalAssignments settings={settings} providers={providers} integrations={data}
          onSave={save} busy={busy} onOpen={advanced} onModels={onModels}
          onUse={id => update(async () => {
            if (id === 'd3-edge') {
              await apiFetch(panel + 'decision/settings', { method: 'PUT', body: JSON.stringify({ source: 'local', enabled: true }) });
            } else {
              await apiFetch(panel + 'vector-memory/migrate-embedding', { method: 'POST', body: JSON.stringify({ provider: 'local', model: id }) });
            }
          }, true)} /> : <>
          {!providers.length && <div className={s.manager__empty}>
            <Icon name="server" size={28} /><strong>{t('modelManager.empty')}</strong><p>{t('modelManager.start')}</p>
          </div>}
          {providers.map(provider => <section key={provider.key} className={s.manager__group}>
            <div className={s.manager__row}>
              <span className={s.manager__icon}><Icon name={provider.chatGptConnectionId ? 'chat' :
                loopback(new URL(provider.baseUrl)) ? 'monitor' : 'globe'} /></span>
              <div className={s.manager__copy}><strong>{provider.name}</strong><small>{provider.subtitle}</small></div>
              <Button variant="ghost" disabled={busy} aria-label={t('modelManager.editConnection') + ' ' + provider.name}
                title={t('modelManager.editConnection')} onClick={() => setView({ page: 'edit', provider })}><Icon name="settings" size={16} /></Button>
            </div>
            {provider.manualOnly && <small>{t('localModelSetup.manualOnly')}</small>}
            {provider.models.map(model => {
              const { card, paused } = model;
              const name = card.name || card.model;
              const roles = (['pro', 'lite', 'vision'] as const).filter(role => model[role] && active[role] === model[role]);
              const action = t(paused ? 'modelManager.resume' : 'modelManager.pause');
              return <div key={model.key} className={s.manager__row}>
                <button type="button" className={s.manager__model} disabled={busy} aria-label={t('common.edit') + ' ' + name}
                  onClick={() => setView({ page: 'edit', provider, model })}>
                  <span className={s.manager__copy}><strong>{name}</strong>{name !== card.model && <small>{card.model}</small>}</span>
                  <span className={s.manager__tags}>
                    {paused || !card.hasApiKey ? <small>{t(paused ? 'modelManager.paused' : 'modelManager.noKey')}</small> : <>
                      {roles.map(role => <small key={role}>{t('modelManager.' + role)}</small>)}
                      {model.manual && <small>{t('modelManager.inChat')}</small>}
                      {!model.manual && !roles.length && <small>{t('modelManager.fallback')}</small>}
                    </>}
                  </span>
                  <Icon name="edit" size={14} />
                </button>
                <Button variant="ghost" disabled={busy} title={action} aria-label={action + ' ' + name}
                  onClick={() => save(editLocalModel(settings, model, { paused: !paused }))}>
                  <Icon name={paused ? 'play' : 'pause'} size={15} />
                </Button>
              </div>;
            })}
            <div className={s.manager__row}>
              <Button disabled={busy} onClick={() => setView({ page: 'add', provider })}>
                <Icon name="plus" size={14} />{t('localModelSetup.addModels')}
              </Button>
              <CatalogCheck provider={provider} />
            </div>
          </section>)}
        </>}
      </>}
    </div>
  </div>;
}
