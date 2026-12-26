import { useId, useState, type ReactNode } from 'react';
import { AnimatedCollapse } from './AnimatedDisclosure';
import s from './AppearancePanel.module.scss';

export function LibrarySection({ title, badge, warning, initiallyOpen = false, children }: {
  title: string; badge?: number | string; warning?: boolean; initiallyOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const id = useId();
  return <section className={s.disclosure}>
    <button type="button" className={s.disclosureToggle} aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(value => !value)}>
      {title}{!!badge && <span className={warning ? s.issueCount : s.count}>{badge}</span>}
    </button>
    <div id={id}><AnimatedCollapse open={open}>{children}</AnimatedCollapse></div>
  </section>;
}
