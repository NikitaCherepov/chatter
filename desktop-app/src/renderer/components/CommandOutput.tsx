import { useCallback, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { getCommandOutput, subscribeCommandOutput } from '../lib/command-output';
import { useQuery } from '@tanstack/react-query';
import { apiFetch, type ToolCall } from '../lib/api';
import { ActivitySource } from './ActivityPaneContext';
import { TerminalSurface } from './TerminalSurface';
import { plainOutput, type CommandOutput as Output } from '../lib/command-output';
import { Icon } from './Icon';
import { MessageCopyButton } from './MessageCopyButton';
import { AnimatedDetails } from './AnimatedDisclosure';
import s from './CommandOutput.module.scss';

export function CommandOutput({ call, children, initiallyExpanded = false }: {
  call: ToolCall; children?: ReactNode; initiallyExpanded?: boolean;
}) {
  const { t } = useTranslation();
  const source = useContext(ActivitySource);
  const { output_id: id = '', running } = call;
  const ssh = call.name === 'execute_ssh_command';
  const open = source?.open;
  const inspect = open && (() => open({ key: call.id || id, call }));
  const preview = useSyncExternalStore(
    useCallback(notify => subscribeCommandOutput(id, notify), [id]),
    () => getCommandOutput(id),
  );
  const saved = useQuery({
    queryKey: ['command-output', source?.chatId, source?.messageId, id],
    enabled: !!id && !!source?.messageId && !running && (!preview || preview.truncated),
    queryFn: async ({ signal }) => plainOutput(await apiFetch<Output>(
      `/api/v1/chats/${source!.chatId}/messages/${source!.messageId}/output/${id}`, { signal })),
    retry: false, staleTime: Infinity, gcTime: 60_000, refetchOnWindowFocus: false,
  });
  const output = saved.data ?? preview;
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

  const { stdout, stderr, exit_code: code, truncated } = output ?? {
    stdout: '', stderr: '', truncated: false, exit_code: undefined,
  };
  const live = running && code === undefined;
  const hasText = stdout || stderr;
  const sizeLabel = t(expanded ? 'commandOutput.compact' : 'commandOutput.expand');
  const inspectLabel = t('activityPane.open');
  return <><TerminalSurface title={ssh ? 'SSH' : t('commandOutput.pc')} source={ssh ? 'ssh' : 'pc'} expanded={expanded}
    status={<>
      <span className={code != null && code !== 0 ? s.error : undefined}>
        {live || saved.isLoading ? t('commandOutput.live') : code == null ? t('commandOutput.ended') : t('commandOutput.exit', { code })}
      </span>
      {truncated && <span>{t('commandOutput.tail')}</span>}
    </>}
    actions={<>
      {hasText && <MessageCopyButton text={() => [stdout, stderr].filter(Boolean).join('\n')} />}
      {hasText && <button type="button" aria-expanded={expanded} title={sizeLabel} aria-label={sizeLabel}
        onClick={() => {
          previousHeight.current = scroll.current?.clientHeight ?? 0;
          setExpanded(value => !value);
        }}><Icon name="next" size={14} /></button>}
      {inspect && <button type="button" aria-label={inspectLabel} title={inspectLabel} onClick={inspect}>
        <Icon name="expand" size={14} />
      </button>}
    </>}>
    <pre ref={scroll} tabIndex={0} className={s.log} role={inspect ? 'button' : 'log'} title={inspect ? inspectLabel : undefined}
      onClick={inspect ? () => { if (!window.getSelection()?.toString()) inspect(); } : undefined}
      onKeyDown={event => {
        if (inspect && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); inspect(); }
      }} onScroll={event => {
      if (resizing.current) return;
      const el = event.currentTarget;
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    }}>{stdout}{stdout && stderr ? '\n' : ''}{stderr && <span className={s.error}>{stderr}</span>}
      {!hasText && <span className={s.empty}>{t(live || saved.isLoading ? 'commandOutput.waiting' : output ? 'commandOutput.empty' : 'terminal.unavailable')}</span>}</pre>
  </TerminalSurface>
    {children && <AnimatedDetails lazy className={s.details} summary={t('commandOutput.details')}>{children}</AnimatedDetails>}
  </>;
}
