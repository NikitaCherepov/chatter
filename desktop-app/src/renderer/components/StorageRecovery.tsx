import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { API_BASE, syncLocalMcp } from '../lib/api';
import { useTranslation } from 'react-i18next';
import { previousAddresses, recoverStorage } from '../lib/storage-recovery';
import { instanceKey } from '../lib/storage-identity';
import a from './AccountSettings.module.scss';
import s from './SettingsModal.module.scss';

export function StorageRecovery() {
  const { t } = useTranslation();
  const [addresses] = useState(previousAddresses);
  const [address, setAddress] = useState('');
  const client = useQueryClient();
  const [mcp, setMcp] = useState(false);
  const [global, setGlobal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  if (!/^(local|server):/.test(instanceKey())) return null;
  async function restore() {
    setBusy(true);
    setResult('');
    try {
      const count = await recoverStorage(address.trim().replace(/\/+$/, ''), global, mcp);
      if (mcp && count) {
        void syncLocalMcp().catch(() => {});
        void client.invalidateQueries({ queryKey: ['settings', API_BASE], predicate: q => q.queryKey[3] === 'mcp' });
      }
      setResult(count ? t('storageRecovery.done', { count }) : t('storageRecovery.empty'));
    } catch (error) {
      setResult(t(error instanceof Error && error.message === 'storage_claimed' ? 'storageRecovery.claimed' : 'storageRecovery.error'));
    } finally { setBusy(false); }
  }
  return <details data-storage-recovery="" className={a.recovery}>
    <summary className={a.heading}>{t('storageRecovery.title')}</summary>
    <div className={a.accountFields}>
      <p className={a.help}>{t('storageRecovery.help')}</p>
      <input className={s.fieldInput} type="url" list="previous-addresses" disabled={busy}
        aria-label={t('storageRecovery.source')} placeholder={t('storageRecovery.source')} value={address}
        onChange={event => { setAddress(event.target.value); setResult(''); setMcp(false); setGlobal(false); }} />
      <datalist id="previous-addresses">{addresses.map(base => <option key={base} value={base} />)}</datalist>
      <label><input type="checkbox" checked={global} disabled={busy} onChange={event => setGlobal(event.target.checked)} /> {t('storageRecovery.global')}</label>
      <label><input type="checkbox" checked={mcp} disabled={busy} onChange={event => setMcp(event.target.checked)} /> {t('storageRecovery.mcp')}</label>
      <button type="button" className={s.saveBtn} onClick={restore} disabled={busy || !address.trim()}>
        {t(busy ? 'common.saving' : 'storageRecovery.restore')}
      </button>
      {result && <p role="status">{result}</p>}
    </div>
  </details>;
}
