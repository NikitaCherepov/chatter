'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/formatDate';
import { Card } from '../../ui/Card/Card';
import styles from './AccessKeysPage.module.css';

type AccessKey = {
  id: number;
  name: string;
  key_prefix: string;
  can_reveal?: number;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  user_count: number;
  weekly_tokens_used: number;
};

type VisibleKey = { id: number; key: string };
const endpoint = '/api/server-access-keys';
const connectLink = (server: string, key: string) =>
  `chatter://connect?server=${encodeURIComponent(server.trim())}&key=${encodeURIComponent(key)}`;

const formatNumber = (value: number, locale: string) => new Intl.NumberFormat(locale).format(Number(value) || 0);

export function AccessKeysPage({ apiBase, ownerKeyId }: { apiBase?: string; ownerKeyId?: number }) {
  const { t, i18n } = useTranslation();
  const [keys, setKeys] = useState<AccessKey[]>([]);
  const [name, setName] = useState('');
  const [state, setState] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState<VisibleKey | null>(null);
  const [feedback, setFeedback] = useState<{ id: number; text: string } | null>(null);
  const [encrypted, setEncrypted] = useState<boolean>();
  const [serverUrl, setServerUrl] = useState('');

  const load = useCallback(async () => {
    const response = await api<{ keys: AccessKey[]; encryption_enabled?: boolean }>(endpoint);
    setKeys(response.keys);
    setEncrypted(response.encryption_enabled);
    setVisible(current => current && response.keys.some(item => item.id === current.id && !item.revoked_at) ? current : null);
  }, []);

  useEffect(() => {
    const directManager = Boolean(window.location.port && window.location.port !== '443');
    setServerUrl(apiBase ?? (directManager
      ? `${window.location.protocol}//${window.location.hostname}:3050`
      : `${window.location.origin}/backend`));
    void load().catch(error => setState(t('accessKeys.error', { message: error instanceof Error ? error.message : String(error) })));
  }, [load, apiBase]);

  useEffect(() => {
    if (!visible || !encrypted) return;
    const hide = () => setVisible(null);
    const timer = window.setTimeout(hide, 60000);
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [visible, encrypted]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    setState('');
    try {
      await action();
    } catch (error) {
      setState(t('accessKeys.error', { message: error instanceof Error ? error.message : String(error) }));
    } finally { setBusy(false); }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      setState(t('accessKeys.creating'));
      const response = await api<{ key: VisibleKey }>(endpoint, { method: 'POST', body: JSON.stringify({ name }) });
      setVisible(response.key);
      setName('');
      setState(t('accessKeys.keyCreated'));
      await load();
    });
  }

  function revoke(item: AccessKey) {
    if (!window.confirm(t('accessKeys.confirmRevoke', { name: item.name }))) return;
    void run(async () => {
      await api(`${endpoint}/${item.id}`, { method: 'DELETE', body: '{}' });
      setVisible(null);
      setState(t('accessKeys.keyRevoked'));
      await load();
    });
  }

  function handleKey(id: number, action: 'show' | 'copyKey' | 'copyLink') {
    void run(async () => {
      let value = visible?.id === id ? visible : null;
      if (!value) {
        setVisible(null);
        try {
          const result = await api<{ key: string }>(`${endpoint}/${id}/reveal`, { method: 'POST', cache: 'no-store' });
          value = { id, key: result.key };
        } catch {
          setFeedback({ id, text: t('accessKeys.unavailable') });
          await load();
          return;
        }
      }
      if (action === 'show') {
        setVisible(value);
        return;
      }
      const link = action === 'copyLink';
      try {
        await navigator.clipboard.writeText(link ? connectLink(serverUrl, value.key) : value.key);
        setFeedback({ id, text: t(link ? 'accessKeys.linkCopied' : 'accessKeys.keyCopied') });
      } catch {
        setVisible(value);
        setFeedback({ id, text: t('accessKeys.copyFailed') });
      }
    });
  }

  return (
    <div className={styles.stack}>
      <Card title={t('accessKeys.titleNew')} description={t('accessKeys.newKeyDescription')}>
        <form className={styles.createForm} onSubmit={create}>
          <label><span>{t('accessKeys.nameLabel')}</span><input value={name} onChange={event => setName(event.target.value)} placeholder={t('accessKeys.namePlaceholder')} maxLength={100} /></label>
          <label><span>{t('accessKeys.serverUrlLabel')}</span><input value={serverUrl} onChange={event => setServerUrl(event.target.value)} placeholder="http://1.2.3.4:3050" required /></label>
          <button type="submit" disabled={busy}>{t('accessKeys.createButton')}</button>
        </form>
        {state && <p role="status" className={styles.state}>{state}</p>}
      </Card>

      <Card title={t('accessKeys.issuedKeys')} description={t('accessKeys.issuedKeysDesc')}>
        <div className={styles.table}>
          <div className={styles.header}><span>{t('accessKeys.tableHeaders.key')}</span><span>{t('accessKeys.tableHeaders.users')}</span><span>{t('accessKeys.tableHeaders.tokensWeek')}</span><span>{t('accessKeys.tableHeaders.lastUsed')}</span><span /></div>
          {keys.map(item => {
            const shown = !item.revoked_at && visible?.id === item.id ? visible : null;
            return <div className={styles.row} key={item.id}>
              <span className={styles.identity}>
                <strong>{item.name}</strong>
                <small>{item.key_prefix}{item.revoked_at ? ` · ${t('accessKeys.revoked')}` : ''}</small>
                {!item.revoked_at && !item.can_reveal && <small>{t(encrypted ? 'accessKeys.legacy' : 'accessKeys.noCopy')}</small>}
              </span>
              <span data-label={t('accessKeys.tableHeaders.users')}>{formatNumber(item.user_count, i18n.language)}</span>
              <span data-label={t('accessKeys.tableHeaders.tokensWeek')}>{formatNumber(item.weekly_tokens_used, i18n.language)}</span>
              <span data-label={t('accessKeys.tableHeaders.lastUsed')}>{formatDateTime(item.last_used_at, i18n.language)}</span>
              <div className={styles.actions}>
                {item.revoked_at ? <small>{formatDateTime(item.revoked_at, i18n.language)}</small> : <>
                  {!!item.can_reveal && <button type="button" className="buttonSecondary" disabled={busy}
                    aria-expanded={!!shown} aria-label={t(shown ? 'models.transfer.hideKeyLabel' : 'models.transfer.showKeyLabel', { name: item.name })}
                    onClick={() => shown ? setVisible(null) : handleKey(item.id, 'show')}>
                    {t(shown ? 'models.transfer.hideKey' : 'models.transfer.showKey')}
                  </button>}
                  {!!item.can_reveal && !shown && <button type="button" className="buttonSecondary"
                    disabled={busy || !serverUrl.trim()} onClick={() => handleKey(item.id, 'copyLink')}>{t('accessKeys.copyLink')}</button>}
                  <button type="button" className="buttonSecondary" disabled={busy || item.id === ownerKeyId} onClick={() => revoke(item)}>{t('accessKeys.revoke')}</button>
                </>}
              </div>
              {shown && <div className={styles.details}>
                <input aria-label={t('accessKeys.tableHeaders.key')} value={shown.key} readOnly spellCheck={false} onFocus={e => e.currentTarget.select()} />
                <button type="button" className="buttonSecondary" disabled={busy}
                  onClick={() => handleKey(item.id, 'copyKey')}>{t('accessKeys.copyKey')}</button>
                <input aria-label={t('accessKeys.link')} value={serverUrl.trim() ? connectLink(serverUrl, shown.key) : ''}
                  readOnly spellCheck={false} onFocus={e => e.currentTarget.select()} />
                <button type="button" disabled={busy || !serverUrl.trim()}
                  onClick={() => handleKey(item.id, 'copyLink')}>{t('accessKeys.copyLink')}</button>
              </div>}
              {feedback?.id === item.id && <small className={styles.feedback} role="status">{feedback.text}</small>}
            </div>;
          })}
          {!keys.length && <div className={styles.empty}>{t('accessKeys.emptyState')}</div>}
        </div>
      </Card>
    </div>
  );
}
