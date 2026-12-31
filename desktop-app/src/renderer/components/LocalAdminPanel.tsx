import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ApiError, apiFetchResponse } from '../lib/api';
import { Button } from './UiPrimitives';
import app from '../App.module.scss';
import s from './LocalAdminPanel.module.scss';

const origin = 'chatter-admin://panel';
const prefix = '/api/v1/admin/panel/';

function Panel({ close }: { close: () => void }) {
  const { t } = useTranslation();
  const frame = useRef<HTMLIFrameElement>(null);
  const dirty = useRef(false);
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);

  useLayoutEffect(() => {
    // Keep the title bar accessible while the settings behind the panel stay mounted.
    const content = document.querySelector<HTMLElement>('.' + app.appContent);
    const previous = document.activeElement;
    if (content) content.inert = true;
    return () => {
      if (content) content.inert = false;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => setFailed(true), 15000);
    async function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return;
      if (event.data?.type === 'panel-dirty') {
        dirty.current = !!event.data.dirty;
        if (!dirty.current) setConfirm(false);
        return;
      }
      const port = event.ports[0];
      if (!port || event.data?.type !== 'panel-request') return;
      const { method, url, body, mime } = event.data;
      const startup = method === 'GET' && url === '/api/model-settings';
      try {
        // Resolve paths before adding credentials. Never accept a destination or headers from the frame.
        if (typeof url !== 'string' || !url.startsWith('/api/') || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw Error();
        const parsed = new URL(prefix + url.slice(5), 'https://local.invalid');
        if (!parsed.pathname.startsWith(prefix)) throw Error();
        const response = await apiFetchResponse(parsed.pathname + parsed.search, {
          method, body, redirect: 'error', signal: controller.signal,
          headers: { 'Content-Type': mime === 'application/zip' ? mime : 'application/json' },
        });
        const preview = method === 'POST' && (url === '/api/cloud-tts/preview' || url === '/api/elevenlabs-tts/preview');
        const result = preview ? await response.blob() : response.status === 204 ? {} : await response.json();
        if (startup) { clearTimeout(timer); setFailed(false); }
        port.postMessage({ result });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (url === '/api/session' || startup) setFailed(true);
        port.postMessage(error instanceof ApiError ? { status: error.status, error: error.code } : { status: 500, error: 'panel_request_failed' });
      } finally { port.close(); }
    }
    window.addEventListener('message', receive);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener('message', receive); };
  }, [attempt]);

  return <section className={s.panel} data-native-overlay role="dialog" aria-label={t('settings.localPanel.title')}>
    <div className={s.panel__toolbar}>
      {confirm ? <>
        <span>{t('settings.localPanel.discard')}</span>
        <Button onClick={() => setConfirm(false)}>{t('common.cancel')}</Button>
        <Button onClick={close}>{t('settings.localPanel.leave')}</Button>
      </> : <>
        <Button onClick={() => dirty.current ? setConfirm(true) : close()}>← {t('settings.localPanel.back')}</Button>
        <strong>{t('settings.localPanel.title')}</strong>
      </>}
    </div>
    {failed && <div className={s.panel__toolbar} role="alert">{t('settings.localPanel.failed')}
      <Button onClick={() => { setFailed(false); retry(n => n + 1); }}>{t('common.tryAgain')}</Button>
    </div>}
    <iframe key={attempt} ref={frame} title={t('settings.localPanel.title')}
      allow="clipboard-write"
      sandbox="allow-popups allow-scripts allow-same-origin allow-downloads allow-modals allow-forms"
      src={origin + '/?tab=models'} />
  </section>;
}

export function LocalAdminPanel({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return <>
    <Button className={s.launch} variant="primary" onClick={() => setOpen(true)}>{t('settings.localPanel.open')}</Button>
    {/* Reload linked accounts on return, including edits made in the panel. */}
    {open ? createPortal(<Panel close={() => setOpen(false)} />, document.body) : children}
  </>;
}
