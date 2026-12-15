import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import type { SessionStatus } from '../lib/terminal-session';
import { PaneControls } from './ChatWindows';
import { Icon } from './Icon';
import { Loader } from './Loader';
import { TerminalSurface } from './TerminalSurface';
import pane from './ActivityPane.module.scss';
import s from './TerminalPane.module.scss';

type Target = { id?: number; name: string; host?: string; username?: string };

export function TerminalPane() {
  const { t } = useTranslation();
  const [target, setTarget] = useState<Target>();
  const servers = useQuery({
    queryKey: ['devops', 'servers'], enabled: !target, retry: false,
    queryFn: ({ signal }) => apiFetch<{ servers: Target[] }>('/api/v1/devops/servers', { signal }),
  });
  return <section className={pane.panel} data-terminal-pane>
    <header className={pane.header}>
      <PaneControls><h1>{t('terminal.title')}</h1></PaneControls>
    </header>
    {target ? <Session target={target} leave={() => setTarget(undefined)} /> :
      <div className={s.targets}>
        <strong>{t('terminal.connect')}</strong>
        {typeof window.electronAPI?.terminalControl === 'function' && <button type="button" onClick={() => setTarget({ name: t('commandOutput.pc') })}>
          <Icon name="terminal" size={18} />{t('terminal.local')}
        </button>}
        <span>SSH</span>
        {servers.isLoading ? <Loader size={18} /> : servers.isError ?
          <button type="button" onClick={() => void servers.refetch()}>{t('terminal.retry')}</button> :
          !servers.data?.servers.length ? <span>{t('terminal.noServers')}</span> :
          servers.data.servers.map(server => <button key={server.id} type="button" onClick={() => setTarget(server)}>
            <Icon name="terminal" size={18} />
            <div>{server.name}<small>{server.username}@{server.host}</small></div>
          </button>)}
      </div>}
  </section>;
}

function Session({ target, leave }: { target: Target; leave: () => void }) {
  const { t } = useTranslation();
  const viewport = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<SessionStatus>('connecting');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let dispose: (() => void) | undefined, alive = true;
    setStatus('connecting');
    void import('../lib/terminal-session').then(({ startTerminal }) => {
      if (alive && viewport.current) dispose = startTerminal(viewport.current, target.id, setStatus);
    }).catch(() => { if (alive) setStatus('error'); });
    return () => { alive = false; dispose?.(); };
  }, [target, attempt]);
  const ended = status === 'error' || status === 'closed';
  return <div className={s.session} data-terminal-active={!ended || undefined}>
    <TerminalSurface title={target.name}
      status={<span className={s.status} data-state={status} role="status">{t('terminal.' + status)}</span>}
      actions={<>
        {ended && <button type="button" title={t('terminal.reconnect')} onClick={() => retry(n => n + 1)}>
          <Icon name="refresh" size={15} />
        </button>}
        <button type="button" title={t(ended ? 'common.back' : 'terminal.disconnect')} onClick={leave}>
          <Icon name={ended ? 'back' : 'close'} size={15} />
        </button>
      </>}>
      <div className={s.viewport} ref={viewport} onKeyDown={event => event.stopPropagation()} />
    </TerminalSurface>
  </div>;
}
