import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { getCommandOutput, subscribeCommandOutput } from '../lib/command-output';
import { Icon } from './Icon';
import { MessageCopyButton } from './MessageCopyButton';
import { AnimatedDetails } from './AnimatedDisclosure';
import s from './CommandOutput.module.scss';

export function CommandOutput({ id, ssh, running, children, initiallyExpanded = false }: {
  id: string; ssh: boolean; running?: boolean; children?: ReactNode; initiallyExpanded?: boolean;
}) {
  const { t } = useTranslation();
  const output = useSyncExternalStore(
    useCallback(notify => subscribeCommandOutput(id, notify), [id]),
    () => getCommandOutput(id),
  );
  const scroll = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const previousHeight = useRef(0);
  const resizing = useRef(false);
  useLayoutEffect(() => {
    const node = scroll.current;
    const from = previousHeight.current;
    previousHeight.current = 0;
    if (!node || !from || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = node.clientHeight;
    if (from === to) return;
    const animation = node.animate({ maxHeight: [from + 'px', to + 'px'] },
      { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    resizing.current = true;
    const align = () => {
      if (follow.current) node.scrollTop = node.scrollHeight;
    };
    const observer = new ResizeObserver(align);
    observer.observe(node);
    animation.onfinish = () => {
      align();
      resizing.current = false;
      observer.disconnect();
    };
    return () => { resizing.current = false; observer.disconnect(); animation.cancel(); };
  }, [expanded]);
  useLayoutEffect(() => {
    const node = scroll.current;
    if (node && follow.current) node.scrollTop = node.scrollHeight;
  }, [output, expanded]);

  if (!output) return children ?? null;
  const { stdout, stderr, exit_code: code, truncated } = output;
  const live = running && code === undefined;
  const hasText = stdout || stderr;
  const sizeLabel = t(expanded ? 'commandOutput.compact' : 'commandOutput.expand');
  return <><section className={s.console} data-command-output={ssh ? 'ssh' : 'pc'} data-expanded={expanded}>
    <div className={s.header}>
      <Icon name="terminal" size={14} />
      <strong>{ssh ? 'SSH' : t('commandOutput.pc')}</strong>
      <span className={code != null && code !== 0 ? s.error : undefined}>
        {live ? t('commandOutput.live') : code == null ? t('commandOutput.ended') : t('commandOutput.exit', { code })}
      </span>
      {truncated && <span>{t('commandOutput.tail')}</span>}
      {hasText && <div className={s.actions}>
        <MessageCopyButton text={() => [stdout, stderr].filter(Boolean).join('\n')} />
        <button type="button" aria-expanded={expanded} title={sizeLabel} aria-label={sizeLabel}
          onClick={() => {
            previousHeight.current = scroll.current?.clientHeight ?? 0;
            setExpanded(value => !value);
          }}><Icon name="next" size={14} /></button>
      </div>}
    </div>
    <pre ref={scroll} tabIndex={0} className={s.log} onScroll={event => {
      if (resizing.current) return;
      const el = event.currentTarget;
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    }}>{stdout}{stdout && stderr ? '\n' : ''}{stderr && <span className={s.error}>{stderr}</span>}
      {!hasText && <span className={s.empty}>{t(live ? 'commandOutput.waiting' : 'commandOutput.empty')}</span>}</pre>
  </section>
    {children && <AnimatedDetails className={s.details} summary={t('commandOutput.details')}>{children}</AnimatedDetails>}
  </>;
}
