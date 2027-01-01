import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/auth';
import { Icon } from '../components/Icon';
import { clearServerConnection, configureServerConnection, loadServerConnection, openServerSetup, switchLocal } from '../lib/api';
import { lazyView, preloadOnIntent } from '../components/LazyView';
import s from './AuthPage.module.scss';

const ForgotPasswordModal = lazyView(() => import('../components/ForgotPasswordModal').then(m => m.ForgotPasswordModal));

export function AuthPage() {
  const { loginAndSet, registerAndSet } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { localAvailable, localSession } = window.electronAPI;
  const [step, setStep] = useState<'home' | 'help' | 'server' | 'account' | 'recovery'>(() =>
    localSession ? 'recovery' : loadServerConnection() ? 'account' : localAvailable && !openServerSetup ? 'home' : 'server'
  );
  const [connectionLink, setConnectionLink] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);

  const go = (next: 'home' | 'help' | 'server') => {
    setError('');
    setConnectionLink('');
    setStep(next);
  };

  const switchConnection = async (action: () => Promise<void>) => {
    setError('');
    setLoading(true);
    try {
      await action();
    } catch {
      setLoading(false);
      setError(t('auth.start.switchError'));
    }
  };

  const startLocal = () => switchConnection(() => switchLocal(true));
  const changeServer = () => switchConnection(async () => {
    await clearServerConnection();
    window.location.reload();
  });

  const handleConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await configureServerConnection(connectionLink);
      if (result.reloadRequired) {
        window.location.reload();
        return;
      }
      setConnectionLink('');
      setStep('account');
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setError(t(err instanceof TypeError || /invalid_connection_link|invalid_server_access_key|invalid_server_url/.test(message)
        ? 'auth.start.invalidLink' : 'auth.start.connectionFailed'));
    } finally { setLoading(false); }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      if (mode === 'login') {
        await loginAndSet(login, password);
      } else {
        await registerAndSet(login, password, name || undefined);
      }
      navigate('/chat', { replace: true });
    } catch (err: any) {
      setError(err?.message || err?.code || t('auth.error.generic'));
    } finally {
      setLoading(false);
    }
  };

  const toggleMode = () => {
    setMode(mode === 'login' ? 'register' : 'login');
    setError('');
  };

  return (
    <div className={s.container}>
      <div className={step === 'account' ? s.card : s.start}>
        <div className={s.logoRow}>
          {localAvailable && (step === 'help' || step === 'server') && (
            <button type="button" className={s.back} aria-label={t('common.back')} disabled={loading} onClick={() => go('home')}>
              <Icon name="back" size={23} />
            </button>
          )}
          <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
            <rect width="28" height="28" rx="7" fill="var(--accent)" />
            <path d="M8 14L12 18L20 10" stroke="var(--accent-contrast)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h1 className={s.title}>Chatter</h1>
        </div>
        {step === 'home' && <>
          <h2>{t('auth.start.title')}</h2>
          <p className={s.subtitle}>{t('auth.start.subtitle')}</p>
          <div className={s.form}>
            <button className={s.choice} onClick={startLocal} disabled={loading}>
              <Icon name="monitor" size={25} />
              <span>{loading ? t('common.pleaseWait') : t('auth.start.local')}<small>{t('auth.start.localHint')}</small></span>
              <Icon name="next" size={16} />
            </button>
            <button className={s.choice} onClick={() => go('server')} disabled={loading}>
              <Icon name="server" size={25} />
              <span>{t('auth.start.server')}<small>{t('auth.start.serverHint')}</small></span>
              <Icon name="next" size={16} />
            </button>
            <button className={s.subtle} disabled={loading} onClick={() => go('help')}>{t('auth.start.help')}</button>
          </div>
        </>}
        {step === 'help' && <div className={s.form}>
          <h2>{t('auth.start.help')}</h2>
          <aside>
            <strong>{t('auth.start.local')}</strong><br />{t('auth.start.localHelp')}<br /><br />
            <strong>{t('auth.start.server')}</strong><br />{t('auth.start.serverHelp')}
          </aside>
          <button className={s.button} disabled={loading} onClick={startLocal}>{loading ? t('common.pleaseWait') : t('auth.start.local')}</button>
          <button className={s.subtle} disabled={loading} onClick={() => go('server')}>{t('auth.start.server')}</button>
        </div>}
        {step === 'recovery' && <div className={s.form}>
          <h2>{t('auth.start.sessionError')}</h2>
          <button className={s.button} disabled={loading} onClick={startLocal}>{loading ? t('common.pleaseWait') : t('auth.start.retry')}</button>
          <button className={s.subtle} disabled={loading} onClick={() => switchConnection(() => switchLocal(false))}>
            {loading ? t('common.pleaseWait') : t('auth.start.return')}
          </button>
        </div>}
        {step === 'server' && <>
          <h2>{t('auth.start.server')}</h2>
          <p className={s.subtitle}>{t('auth.start.linkHint')}</p>
          <form onSubmit={handleConnection} className={s.form}>
            <label>{t('auth.start.link')}
              <input className={s.input} type="text" placeholder="chatter://connect?…" autoComplete="off" spellCheck={false} disabled={loading} value={connectionLink} onChange={(e) => { setConnectionLink(e.target.value); setError(''); }} required autoFocus />
            </label>
            <button className={s.button} type="submit" disabled={loading || !connectionLink.trim()}>{loading ? t('common.pleaseWait') : t('auth.connection.connect')}</button>
            <details>
              <summary>{t('auth.start.getLink')}</summary>
              <aside>{t('auth.start.linkHelp')}</aside>
            </details>
          </form>
        </>}
        {step !== 'account' && error && <div role="alert" className={s.error}>{error}</div>}
        {step === 'account' && <>
        <p className={s.subtitle}>{mode === 'login' ? t('auth.subtitle.signIn') : t('auth.subtitle.createAccount')}</p>

        <form onSubmit={handleSubmit} className={s.form}>
          {mode === 'register' && (
            <input
              className={s.input}
              type="text"
              placeholder={t('auth.fields.nameOptional')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}

          <input
            className={s.input}
            type="text"
            placeholder={t('auth.fields.login')}
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            required
            autoFocus
          />

          <input
            className={s.input}
            type="password"
            placeholder={t('auth.fields.password')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
          />

          {error && <div className={s.error}>{error}</div>}

          <button className={s.button} type="submit" disabled={loading}>
            {loading ? t('common.pleaseWait') : mode === 'login' ? t('auth.actions.signIn') : t('auth.actions.signUp')}
          </button>

          {mode === 'login' && (
            <p className={s.switchText}>
              <a href="#" className={s.link} {...preloadOnIntent(ForgotPasswordModal.preload)} onClick={(e) => { e.preventDefault(); setShowForgotPassword(true); }}>
                {t('auth.forgot.link')}
              </a>
            </p>
          )}
        </form>

        <div className={s.divider} />

        <p className={s.switchText}>
          {mode === 'login' ? t('auth.switch.noAccount') : t('auth.switch.hasAccount')}
          <a href="#" className={s.link} onClick={(e) => { e.preventDefault(); toggleMode(); }}>
            {mode === 'login' ? t('auth.actions.signUp') : t('auth.actions.signIn')}
          </a>
        </p>
        <p className={s.switchText}><button className={s.subtle} disabled={loading} onClick={changeServer}>{localAvailable ? t('auth.start.return') : t('auth.connection.change')}</button></p>
        </>}
      </div>

      <AnimatePresence>
        {showForgotPassword && (
          <ForgotPasswordModal
            key="forgot-password"
            onClose={() => setShowForgotPassword(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
