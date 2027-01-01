import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { serverModelLink } from '../lib/api';
import settingsRows from './RestrictionsSettings.module.scss';
import switchStyles from './MemoryPopover.module.scss';

export function ModelSharing() {
  const { t } = useTranslation();
  const link = serverModelLink();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!link) return null;
  const { preference, session, name } = link;
  let server: string;
  try { server = new URL(session.url).host; } catch { return null; }
  const toggle = async () => {
    const share = !session.share;
    setBusy(true);
    setFailed(false);
    try {
      localStorage.setItem(preference, share ? '1' : '0');
      await window.electronAPI.connectModels({ ...session, share });
    } catch {
      if (share) localStorage.removeItem(preference);
      setFailed(true);
    } finally { setBusy(false); }
  };
  return <section className={settingsRows.group}>
    <div className={settingsRows.row}>
      <div className={settingsRows.text}>
        <label htmlFor="share-pc-models" className={settingsRows.label}>{t('storageSwitch.shareModels')}</label>
        <p id="share-pc-help">{t('storageSwitch.shareHelp', { account: name, server })}</p>
        {failed && <p role="alert">{t('chat.toasts.modelChangeFailed')}</p>}
      </div>
      <button id="share-pc-models" type="button" role="switch" aria-checked={session.share}
        aria-describedby="share-pc-help" disabled={busy}
        className={`${switchStyles.toggle} ${session.share ? switchStyles.toggleActive : ''}`}
        onClick={toggle}><span /></button>
    </div>
  </section>;
}
