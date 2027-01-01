import { useEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useApi } from '../lib/api-context';
import { ApiError, getApiErrorMessage } from '../lib/api';
import { ChatGptSettings, type ChatGptConnection } from './ChatGptSettings';
import { Icon } from './Icon';
import { Select } from './Select';
import { Button } from './UiPrimitives';
import controls from './SettingsModal.module.scss';
import s from './LocalModelSetup.module.scss';

type Source = 'chatgpt' | 'openrouter' | 'synthetic' | 'deepseek' | 'custom' | 'lmstudio';
type Model = { id: string; name: string; vision?: boolean; added?: boolean };
type Catalog = { models: Model[]; manualOnly: boolean; configured: boolean; remaining: number };
type Props = {
  onDone: () => void;
  onAdvanced?: () => void;
  onCancel?: () => void;
  add?: boolean;
  existing?: { baseUrl: string; apiKeyId?: number | null; chatGptConnectionId?: number | null; name?: string };
};
const endpoint = '/api/v1/admin/panel/setup/';
const choices = [
  ['chatgpt', 'chat'], ['openrouter', 'key'], ['lmstudio', 'monitor'],
] as const;

export function setupErrorMessage(reason: unknown, t: TFunction): string {
  const fallback = t('localModelSetup.failed');
  if (!(reason instanceof ApiError)) return fallback;
  if (reason.code.startsWith('setup_')) return t('localModelSetup.' + reason.code.slice(6), {
    defaultValue: fallback, status: reason.body.status,
  });
  if (reason.code.startsWith('chatgpt_')) return t('chatgpt.errors.' + reason.code, { defaultValue: fallback });
  return getApiErrorMessage(reason, reason.code.includes(' ') ? reason.code : fallback);
}

function ModelChecklist({ models, selected, onChange, limit, disabled }: {
  models: Model[]; selected: string[]; onChange: (selection: string[]) => void; limit: number; disabled: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const filter = query.trim().toLocaleLowerCase();
  const chosen = new Set(selected);
  const showSelected = onlySelected && !!chosen.size;
  const filtered = models.filter(m => (!showSelected || chosen.has(m.id)) &&
    (!filter || m.name.toLocaleLowerCase().includes(filter) || m.id.toLocaleLowerCase().includes(filter)));
  if (models.every(m => m.added)) return <p>{t('localModelSetup.allAdded')}</p>;
  return <div className={s.setup__catalog}>
    <input type="search" className={controls.fieldInput} value={query} disabled={disabled}
      placeholder={t('localModelSetup.filterModels')} aria-label={t('localModelSetup.filterModels')}
      onChange={event => setQuery(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter') event.preventDefault();
      }} />
    <div className={s.setup__count}>
      <span aria-live="polite">{t('localModelSetup.selectedCount', { count: chosen.size })}</span>
      {!!chosen.size && <button type="button" disabled={disabled} onClick={() => {
        setOnlySelected(!showSelected);
        setQuery('');
      }}>{t(showSelected ? 'localModelSetup.showAll' : 'localModelSetup.showSelected')}</button>}
    </div>
    <div className={s.setup__models}>
      {filtered.map(({ id, name, vision, added }) => <label key={id} className={s.setup__model}>
        <input type="checkbox" className={controls.macroCheckbox} checked={added || chosen.has(id)}
          disabled={disabled || added || (!chosen.has(id) && chosen.size >= limit)} onChange={event => {
            if (!event.target.checked && chosen.size === 1) setOnlySelected(false);
            onChange(event.target.checked ? [...selected, id] : selected.filter(item => item !== id));
          }} />
        <span>{name}{name !== id && <small>{id}</small>}</span>
        {added ? <small>{t('localModelSetup.alreadyAdded')}</small> : vision &&
          <span title={t('localModelSetup.vision')}><Icon name="image" size={16} /></span>}
      </label>)}
      {!filtered.length && <p>{t('common.nothingFound')}</p>}
    </div>
    {chosen.size >= limit && <p>{t('localModelSetup.limitReached')}</p>}
  </div>;
}

export default function LocalModelSetup({ onDone, onAdvanced, onCancel, add, existing }: Props) {
  const api = useApi();
  const { t } = useTranslation();
  const label = (key: string) => t('localModelSetup.' + key);
  const [source, setSource] = useState<Source | null>(null);
  const [connections, setConnections] = useState<ChatGptConnection[]>([]);
  const [account, setAccount] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [model, setModel] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [lite, setLite] = useState('');
  const [vision, setVision] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingPreference, setPendingPreference] = useState('');
  const listing = useRef<AbortController | null>(null);
  const local = source === 'lmstudio';
  const chatgpt = source === 'chatgpt';
  const adding = catalog?.configured ?? (add || !!existing);
  const providers = [
    { value: 'openrouter', label: 'OpenRouter' }, { value: 'synthetic', label: 'Synthetic' },
    { value: 'deepseek', label: 'DeepSeek' }, { value: 'custom', label: label('custom') },
  ];
  const options = catalog?.models.map(({ id, name }) => ({ value: id, label: name || id, hint: name !== id ? id : undefined })) ?? [];
  const connection = connections.find(item => String(item.id) === account) ?? connections[0];

  function changeSource(next: Source | null) {
    setSource(next);
    setBaseUrl(next === 'lmstudio' ? 'http://127.0.0.1:1234/v1' : '');
    setApiKey('');
    setConnections([]);
    setAccount('');
    setError('');
  }

  const credentials = existing
    ? existing.chatGptConnectionId
      ? { source: 'chatgpt', connectionId: existing.chatGptConnectionId }
      : { apiKeyId: existing.apiKeyId, baseUrl: existing.baseUrl }
    : {
      source,
      connectionId: chatgpt ? connection?.id : undefined,
      baseUrl: local || source === 'custom' ? baseUrl.trim() : undefined,
      apiKey: local || chatgpt ? undefined : apiKey.trim(),
    };

  async function loadCatalog() {
    listing.current?.abort();
    const request = new AbortController();
    listing.current = request;
    setError('');
    setBusy(true);
    setCatalog(null);
    try {
      const result = await api.apiFetch<Catalog>(endpoint + 'list', {
        method: 'POST', body: JSON.stringify(credentials), signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (!result.models.length) {
        setError(label('empty'));
        return;
      }
      setModel(result.models[0].id);
      setSelected([]);
      setLite('');
      setVision('');
      setCatalog(result);
    } catch (reason) {
      if (!request.signal.aborted) setError(setupErrorMessage(reason, t));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (existing) void loadCatalog();
    return () => listing.current?.abort();
  }, [existing?.apiKeyId, existing?.baseUrl, existing?.chatGptConnectionId]);

  function back() {
    listing.current?.abort();
    setBusy(false);
    setError('');
    if (existing) (onCancel ?? onDone)();
    else if (catalog) setCatalog(null);
    else changeSource(null);
  }

  async function submit() {
    if (busy) return;
    if (!catalog) return loadCatalog();
    if (adding && !selected.length) return;
    setError('');
    setBusy(true);
    try {
      let preferredModel: string | null = pendingPreference;
      if (!preferredModel) {
        const roles = adding ? {} : { model, lite: lite || undefined, vision: vision || undefined };
        const result = await api.apiFetch<{ preferredModel: string | null }>(endpoint + 'apply', {
          method: 'POST', body: JSON.stringify({ ...credentials, ...roles, models: selected }),
        });
        preferredModel = result.preferredModel;
      }
      if (preferredModel) {
        try {
          await api.setPreferredModel(preferredModel);
        } catch {
          setPendingPreference(preferredModel);
          return;
        }
      }
      onDone();
    } catch (reason) {
      setError(setupErrorMessage(reason, t));
    } finally {
      setBusy(false);
    }
  }

  if (pendingPreference) return <div className={s.setup}>
    <p role="alert">{label('preferenceFailed')}</p>
    <div className={s.setup__actions}>
      <Button disabled={busy} onClick={onDone}>{onCancel ? t('common.back') : label('continueChat')}</Button>
      <Button variant="primary" busy={busy} onClick={() => void submit()}>{t('common.tryAgain')}</Button>
    </div>
  </div>;

  if (!source && !existing) return <div className={s.setup}>
    <h2>{label(add ? 'connectMore' : 'title')}</h2>
    <p>{label('privacy')}</p>
    {choices.map(([value, icon]) => <button key={value} type="button" className={s.setup__choice} onClick={() => changeSource(value)}>
      <Icon name={icon} size={21} />
      <span><strong>{label(value)}</strong><small>{label(value + 'Hint')}</small></span>
      <Icon name="next" size={16} />
    </button>)}
    <div className={s.setup__actions}>
      <Button onClick={onCancel ?? onDone}>{add || onCancel ? t('common.back') : label('later')}</Button>
      {onAdvanced && <Button onClick={onAdvanced}>{label('advanced')}</Button>}
    </div>
  </div>;

  const checklist = catalog && <ModelChecklist selected={selected} onChange={setSelected} disabled={busy}
    models={adding ? catalog.models : catalog.models.filter(item => item.id !== model)}
    limit={catalog.remaining - (adding ? 0 : 1)} />;
  const providerName = existing?.name || (chatgpt ? connection?.name || connection?.email : local ? 'LM Studio' :
    source === 'custom' ? baseUrl : providers.find(provider => provider.value === source)?.label);

  return <form className={s.setup} onSubmit={event => { event.preventDefault(); void submit(); }}>
    {(catalog || existing) && <header className={s.setup__header}>
      {providerName && <small>{providerName}</small>}
      <h2>{label(adding ? 'addModels' : 'choose')}</h2>
    </header>}
    {catalog ? <>
      {catalog.manualOnly && <p>{label('personal')}</p>}
      {adding ? <>
        <p>{label('manualHint')}</p>
        {checklist}
      </> : <>
        {!catalog.manualOnly && <p>{label('one')}</p>}
        <div className={s.setup__field}>{label('main')}
          <Select floating searchable ariaLabel={label('main')} options={options} disabled={busy} value={model}
            onChange={id => { setModel(id); setSelected(selected.filter(item => item !== id)); }} />
        </div>
        {catalog.models.length > 1 && <details>
          <summary>{label('moreModels')}{!!selected.length && ' (' + selected.length + ')'}</summary>
          {checklist}
        </details>}
        {!catalog.manualOnly && <details>
          <summary>{label('separate')}</summary>
          <div className={s.setup__field}>{label('lite')}
            <Select floating searchable ariaLabel={label('lite')} disabled={busy} value={lite} onChange={setLite}
              options={[{ value: '', label: label('same') }, ...options]} />
          </div>
          <div className={s.setup__field}>{label('vision')}
            <Select floating searchable ariaLabel={label('vision')} disabled={busy} value={vision} onChange={setVision}
              options={[{ value: '', label: label('keep') }, ...options.filter((_, i) => catalog.models[i].vision !== false)]} />
          </div>
        </details>}
      </>}
    </> : existing ? null : chatgpt ? <>
      <fieldset disabled={busy}><ChatGptSettings onConnectionsChange={setConnections} /></fieldset>
      {connections.length > 1 && <div className={s.setup__field}>{label('account')}
        <Select floating ariaLabel={label('account')} disabled={busy} value={String(connection.id)} onChange={setAccount}
          options={connections.map(item => ({ value: String(item.id), label: item.name || item.email, hint: item.email }))} />
      </div>}
    </> : <>
      <h2>{local ? 'LM Studio' : label('openrouter')}</h2>
      <p>{label(local ? 'localHelp' : 'billing')}</p>
      {!local && <div className={s.setup__field}>{label('provider')}
        <Select floating ariaLabel={label('provider')} disabled={busy} value={source ?? ''} options={providers}
          onChange={value => changeSource(value as Source)} />
      </div>}
      {(local || source === 'custom') && <label className={s.setup__field}>{label('url')}
        <input type="url" required disabled={busy} className={controls.fieldInput} value={baseUrl}
          placeholder="https://example.com/v1" onChange={event => setBaseUrl(event.target.value)} />
      </label>}
      {!local && <label className={s.setup__field}>{label('key')}
        <input type="password" autoComplete="new-password" maxLength={8192} required disabled={busy} className={controls.fieldInput}
          value={apiKey} onChange={event => setApiKey(event.target.value)} />
      </label>}
    </>}
    {error && <div className={s.setup__error} role="alert">{error}</div>}
    <div className={s.setup__actions}>
      <Button disabled={busy && !!catalog} onClick={back}>{t('common.back')}</Button>
      {(!chatgpt || connection) && <Button type="submit" variant="primary" busy={busy}
        disabled={!!catalog && adding && !selected.length}>
        {busy ? t('common.loading') : catalog
          ? adding ? label('addModels') : onCancel ? t('common.save') : label('apply')
          : existing ? t('common.tryAgain') : label('list')}
      </Button>}
    </div>
  </form>;
}
