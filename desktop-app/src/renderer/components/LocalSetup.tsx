import { useEffect, useState, type ReactNode } from 'react';
import { apiFetch } from '../lib/api';
import type { LocalModelSettings } from '../lib/local-models';
import { LocalAdminPanel } from './LocalAdminPanel';
import LocalModelSetup from './LocalModelSetup';
import { Loader } from './Loader';
import s from './LocalSetup.module.scss';

const configured = 'chatter.local.setup.done';

export default function LocalSetup({ children }: { children: ReactNode }) {
  const [step, setStep] = useState<'check' | 'setup' | 'panel' | 'done'>(() =>
    localStorage.getItem(configured) ? 'done' : 'check');
  function finish() {
    localStorage.setItem(configured, '1');
    setStep('done');
  }
  useEffect(() => {
    if (step !== 'check') return;
    const controller = new AbortController();
    const { signal } = controller;
    void apiFetch<LocalModelSettings>('/api/v1/admin/panel/model-settings', { signal })
      .then(settings => {
        if (signal.aborted) return;
        if (settings.proModels.length || settings.manualModels.length || settings.liteModels.length) finish();
        else setStep('setup');
      })
      .catch(() => { if (!signal.aborted) setStep('setup'); });
    return () => controller.abort();
  }, [step]);

  if (step === 'done') return <>{children}</>;
  if (step === 'panel') return <LocalAdminPanel target="models" close={() => setStep('check')} />;
  return <div className={s.overlay}>
    {step === 'check' ? <Loader inline /> :
      <section className={s.setup}><LocalModelSetup onDone={finish} onAdvanced={() => setStep('panel')} /></section>}
  </div>;
}
