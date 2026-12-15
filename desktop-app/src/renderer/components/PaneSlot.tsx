import { useLayoutEffect, useRef } from 'react';
import s from './ToolPane.module.scss';

// Move the same portal destination between slots, even across documents.
// Editors, live terminals and widgets keep their subscriptions and state.
export function createPaneHost() {
  const host = document.createElement('div');
  host.className = s.body;
  return host;
}

export function PaneSlot({ host }: { host: HTMLElement }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slot = ref.current!;
    slot.appendChild(host);
    return () => { if (host.parentElement === slot) host.remove(); };
  }, [host]);
  return <div ref={ref} className={s.body} />;
}
