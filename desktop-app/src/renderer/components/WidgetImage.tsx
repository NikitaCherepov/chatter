import { useState, type ReactNode } from 'react';

export function WidgetImage({ src, className, children }: {
  src?: string; className?: string; children?: ReactNode;
}) {
  const [failed, setFailed] = useState<string>();
  if (!src || src === failed) return <>{children}</>;
  return <img src={src} className={className} alt="" decoding="async" style={{ objectFit: 'contain' }}
    onError={() => setFailed(src)} />;
}
