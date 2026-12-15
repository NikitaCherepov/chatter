import type { ReactNode } from 'react';
import { Icon } from './Icon';
import s from './CommandOutput.module.scss';

// Keep read-only logs lightweight. Only an interactive session needs a PTY and xterm.
export function TerminalSurface({ title, status, actions, children, expanded, source }: {
  title: string; status: ReactNode; actions?: ReactNode; children: ReactNode;
  expanded?: boolean; source?: 'ssh' | 'pc';
}) {
  return <section className={s.console} data-command-output={source} data-expanded={expanded} data-interactive={!source || undefined}>
    <div className={s.header}>
      <Icon name="terminal" size={14} />
      <strong>{title}</strong>
      {status}
      {actions && <div className={s.actions}>{actions}</div>}
    </div>
    {children}
  </section>;
}
