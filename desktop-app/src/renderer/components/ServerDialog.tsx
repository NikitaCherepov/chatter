import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useIsPresent } from 'framer-motion';
import { backdropVariants, modalContentVariants, modalVariants } from '../lib/dialog-motion';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AuthPage } from '../pages/AuthPage';
import * as api from '../lib/api';
import { Icon } from './Icon';
import s from './SettingsModal.module.scss';

export function ServerDialog({ onClose }: { onClose: () => void }) {
  const present = useIsPresent();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (busy || !present) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    }
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [busy, onClose, present]);
  const { t } = useTranslation();
  const [login, setLogin] = useState<{ account?: api.ServerConnection }>();
  const local = !!window.electronAPI.localSession;
  const server = api.serverSummary();
  const label = server ? [server.host, server.account].filter(Boolean).join(' · ') : t('storageSwitch.offline');
  const title = t('storageSwitch.server');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (error) { toast.error(t(String(error).includes('storage_') ? api.storageSwitchError(error) : 'auth.start.connectionFailed')); }
    finally { setBusy(false); }
  }
  if (login) return createPortal(<AuthPage dialog={{
    account: login.account,
    onClose: () => { setLogin(undefined); setBusy(false); },
    switchOnLogin: true,
  }} />, document.body);

  return createPortal(<div className={s.overlay} data-server-dialog="" inert={!present}
    onClick={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    <motion.div className={s.backdrop} aria-hidden="true"
      variants={backdropVariants} initial="hidden" animate="visible" exit="exit" />
    <motion.section className={s.serverDialog} role="dialog" aria-modal="true" aria-label={title}
      variants={modalVariants} initial="hidden" animate="visible" exit="exit">
      <motion.div className={s.header} variants={modalContentVariants}>
        <h2 className={s.title}>{title}</h2>
        <button type="button" className={s.closeBtn} autoFocus disabled={busy} aria-label={t('common.close')}
          onClick={onClose}><Icon name="close" size={18} /></button>
      </motion.div>
      <motion.div className={s.serverBody} variants={modalContentVariants}>
        <strong><Icon name="server" size={16} />{label}</strong>
        <div className={s.serverActions}>
          {local && server && <button className={s.saveBtn} disabled={busy}
            onClick={() => void run(() => api.switchLocal(false))}>{t('storageSwitch.resume')}</button>}
          <button className={server ? s.cancelBtn : s.saveBtn} disabled={busy} data-action="connect"
            onClick={() => { setBusy(true); setLogin({}); }}>
            {t(server ? 'storageSwitch.changeServer' : 'auth.start.server')}</button>
          {server && <>
            <button className={s.cancelBtn} disabled={busy} data-action="account"
              onClick={async () => {
                setBusy(true);
                try { setLogin({ account: await api.prepareServerLogin() }); }
                catch { setBusy(false); toast.error(t('auth.start.connectionFailed')); }
              }}>{t('storageSwitch.changeAccount')}</button>
            <button className={s.cancelBtn} disabled={busy} data-action="disconnect"
              onClick={() => void run(api.disconnectServer)}>{t('storageSwitch.disconnect')}</button>
          </>}
        </div>
      </motion.div>
    </motion.section>
  </div>, document.body);
}
