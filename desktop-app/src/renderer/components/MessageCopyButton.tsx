import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Icon } from './Icon';

export function MessageCopyButton({ text, className }: { text: string | (() => string); className?: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = t(copied ? 'chat.toasts.copied' : 'common.copy');
  return <button type="button" className={className} title={label} aria-label={label} onClick={async () => {
    try {
      await navigator.clipboard.writeText(typeof text === 'string' ? text : text());
      setCopied(true);
    } catch { toast.error(t('chat.toasts.copyFailed')); }
  }}><Icon name={copied ? 'check' : 'copy'} size={15} /></button>;
}
