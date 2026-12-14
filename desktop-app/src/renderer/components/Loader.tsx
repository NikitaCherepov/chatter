import type { ReactNode } from 'react';
import s from './UiPrimitives.module.scss';

interface LoaderProps {
  children?: ReactNode;
  inline?: boolean;
  size?: number | string;
}

export function Loader({ children, inline, size }: LoaderProps) {
  const diameter = size ?? (inline ? '1.1em' : '1.4em');
  const ring = (
    <svg aria-hidden="true" className={s.spinner} width={diameter} height={diameter}
      viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
      <circle cx="12" cy="12" r="9" opacity=".18" />
      <path d="M12 3a9 9 0 0 1 9 9" strokeLinecap="round" />
    </svg>
  );
  if (children == null) return ring;
  return <span role="status" className={inline ? s.inlineLoader : s.loader}>{ring}{children}</span>;
}
