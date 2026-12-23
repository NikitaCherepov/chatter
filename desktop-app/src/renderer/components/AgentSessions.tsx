import { VirtualMessage } from './VirtualMessage';
import { useVirtualRows, VirtualRowsContext } from './VirtualRows';
import {
  CollectionHeader,
  refreshCollection,
  CollectionAction,
  CollectionSearch,
  CollectionRows,
  CollectionMore,
  useCollectionSearch,
} from './CollectionHeader';
import c from './SettingsCollection.module.scss';
import { Icon } from './Icon';
import { Fragment, memo, useCallback, useMemo, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as api from '../lib/api';
import { Loader } from './Loader';
import { MarkdownCode } from './MarkdownCode';
import { MessageCopyButton } from './MessageCopyButton';
import md from './MarkdownRenderer.module.scss';
import { AnimatedDetails } from './AnimatedDisclosure';
import { ConfirmDialog } from './ConfirmDialog';
import s from './AgentsSettings.module.scss';
import buttons from './SettingsModal.module.scss';

type Session = {
  scopeCount?: number;
  id: number;
  scope: string;
  sessionId: string;
  name: string;
  updatedAt: number;
  turnCount: number;
  totalTokens: number;
  contextTokens: number;
  summary?: string;
  systemPrompt?: string;
};
type Turn = {
  id: number;
  input: string;
  output: string;
  createdAt: number;
  totalTokens: number;
  cacheHitTokens: number;
};
type Page = { session: Session; turns: Turn[]; more: boolean };
const endpoint = '/api/v1/ai/sessions';

const SessionRow = memo(function SessionRow({
  item,
  disabled,
  go,
  number,
  when,
}: {
  item: Session;
  disabled: boolean;
  go: (id: number) => void;
  number: (n: number) => string;
  when: (date: number) => string;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" className={s.sessions__row} disabled={disabled} onClick={() => go(item.id)}>
      <span className={s.sessions__avatar}>
        <Icon name="agent" />
      </span>
      <span className={s.sessions__name}>
        <strong title={item.name || item.scope}>{item.name || item.scope}</strong>
        <time>{when(item.updatedAt)}</time>
      </span>
      <span className={s.sessions__numbers}>
        <span>{t('settings.agents.sessions.turns', { countText: number(item.turnCount) })}</span>
        <span>{t('settings.agents.sessions.tokens', { countText: number(item.totalTokens) })}</span>
      </span>
      <Icon name="next" size={15} />
    </button>
  );
});

const TurnOutput = memo(function TurnOutput({ text }: { text: string }) {
  if (/^\s*[\[{]/.test(text)) {
    try {
      JSON.parse(text);
      return (
        <div className={md.md}>
          <MarkdownCode className="language-json" codeText={text} />
        </div>
      );
    } catch {
      /* Partial JSON is still a readable message. */
    }
  }
  return <p>{text}</p>;
});

function SessionInfo({ item, number }: { item: Session; number: (n: number) => string }) {
  const { t } = useTranslation();
  return (
    <AnimatedDetails
      className={s.sessions__info}
      lazy
      summary={
        <>
          <span className={s.sessions__stats}>
            <span>
              <small>{t('settings.agents.sessions.turnLabel')}</small>
              <b>{number(item.turnCount)}</b>
            </span>
            <span>
              <small>{t('settings.agents.sessions.contextLabel')}</small>
              <b>{number(item.contextTokens)}</b>
            </span>
            <span>
              <small>{t('settings.agents.sessions.totalLabel')}</small>
              <b>{number(item.totalTokens)}</b>
            </span>
          </span>
          <Icon name="next" size={15} />
        </>
      }
    >
      <div className={s.sessions__details}>
        {item.systemPrompt && (
          <AnimatedDetails
            lazy
            summary={
              <>
                <Icon name="next" size={14} />
                {t('settings.agents.sessions.prompt')}
              </>
            }
          >
            <p>{item.systemPrompt}</p>
          </AnimatedDetails>
        )}
        {item.summary && (
          <AnimatedDetails
            lazy
            summary={
              <>
                <Icon name="next" size={14} />
                {t('settings.agents.sessions.summary')}
              </>
            }
          >
            <p>{item.summary}</p>
          </AnimatedDetails>
        )}
        <AnimatedDetails
          lazy
          summary={
            <>
              <Icon name="next" size={14} />
              {t('utilityGeneration.technicalDetails')}
            </>
          }
        >
          <div className={s.sessions__id}>
            <code>{item.sessionId}</code>
            <MessageCopyButton className={c.collection__action} text={item.sessionId} />
          </div>
        </AnimatedDetails>
      </div>
    </AnimatedDetails>
  );
}

function TurnInput({ text }: { text: string }) {
  const { t } = useTranslation();
  const title = t('settings.agents.sessions.input');
  const long = text.length > 320 || text.split('\n', 6).length > 5;
  return (
    <div className={s.sessions__incoming}>
      {long ? (
        <AnimatedDetails
          lazy
          summary={
            <>
              <Icon name="next" size={14} />
              <strong>{title}</strong>
              <span className={s.sessions__preview}>{text.slice(0, 320)}</span>
            </>
          }
        >
          <p>{text}</p>
        </AnimatedDetails>
      ) : (
        <>
          <strong>{title}</strong>
          <p>{text}</p>
        </>
      )}
    </div>
  );
}
export function AgentSessions({ userId }: { userId: number }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const { search, setSearch, filter } = useCollectionSearch();
  const panel = useRef<HTMLDivElement>(null);
  const viewport = useVirtualRows(panel, 'sessions', true);
  const scrollTop = useRef(0);
  const [selected, select] = useState<number | null>(null);
  const [pending, confirm] = useState<'clear' | 'delete' | null>(null);
  const key = ['agent-sessions', api.API_BASE, userId];
  const options = { retry: false, gcTime: 0, refetchOnWindowFocus: false, networkMode: 'always' as const };

  const listKey = [...key, 'list', filter];
  const list = useInfiniteQuery({
    ...options,
    queryKey: listKey,
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) =>
      api.apiFetch<{ sessions: Session[]; more?: boolean }>(
        endpoint + '?' + new URLSearchParams({ offset: String(pageParam), limit: '50', query: filter }),
        { signal },
        api.captureDesktopRequestScope(),
      ),
    placeholderData: (data, previous) =>
      previous?.queryKey[1] === api.API_BASE && previous?.queryKey[2] === userId ? data : undefined,
    getNextPageParam: (page, _pages, offset) => (page.more ? offset + page.sessions.length : undefined),
  });
  const history = useInfiniteQuery({
    ...options,
    queryKey: [...key, selected],
    enabled: selected !== null,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api.apiFetch<Page>(endpoint + '/' + selected + (pageParam ? '?before=' + pageParam : ''), { signal }),
    getNextPageParam: (page) => (page.more ? page.turns[0]?.id : undefined),
  });
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: ({ id, clear }: { id: number; clear: boolean }) =>
      api.apiFetch(endpoint + '/' + id + (clear ? '/history' : ''), { method: 'DELETE' }),
    onSuccess: async (_, { id }) => {
      confirm(null);
      select(null);
      client.removeQueries({ queryKey: [...key, id] });
      await client.resetQueries({ queryKey: listKey, exact: true });
    },
    onError: () => toast.error(t('settings.agents.sessions.failed')),
  });
  const current = history.data?.pages[0].session;
  const number = useMemo(() => new Intl.NumberFormat(i18n.language).format, [i18n.language]);
  const when = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format,
    [i18n.language],
  );
  const query = selected === null ? list : history;
  const busy = mutation.isPending;
  const groups = useMemo(() => {
    const seen = new Set<number>();
    const groups = new Map<string, Session[]>();
    for (const page of list.data?.pages ?? [])
      for (const item of page.sessions) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        if (
          page.more === undefined &&
          ![item.name, item.scope, item.sessionId].some((value) =>
            value.toLowerCase().includes(filter.toLowerCase()),
          )
        )
          continue;
        if (!groups.has(item.scope)) groups.set(item.scope, []);
        groups.get(item.scope)!.push(item);
      }
    return groups;
  }, [list.data, filter]);
  const go = useCallback(
    (id: number | null) => {
      if (selected === null) scrollTop.current = panel.current?.scrollTop ?? 0;
      select(id);
    },
    [selected],
  );
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = selected === null ? scrollTop.current : 0;
  }, [selected]);
  return (
    <VirtualRowsContext.Provider value={viewport}>
      <div ref={panel} className={buttons.panel + ' ' + c.collection}>
        {selected === null ? (
          <CollectionHeader
            title={t('settings.sections.agentSessions')}
            disabled={busy || list.isFetching}
            refreshing={list.isFetching && !list.isPending && !list.isFetchingNextPage}
            refresh={() => void refreshCollection(client, listKey)}
          >
            <CollectionSearch value={search} change={setSearch} />
          </CollectionHeader>
        ) : (
          <div className={s.sessions__actions}>
            <CollectionAction icon="back" label={t('common.back')} disabled={busy} onClick={() => go(null)} />
            <div className={s.sessions__title}>
              <strong title={current?.name || current?.scope}>
                {current?.name || current?.scope || t('settings.sections.agentSessions')}
              </strong>
              {current?.name && current.name !== current.scope && (
                <span title={current.scope}>{current.scope}</span>
              )}
            </div>
            <CollectionAction
              label={t('settings.agents.sessions.refresh')}
              icon="refresh"
              loading={history.isRefetching && !history.isFetchingNextPage}
              disabled={busy || history.isFetching}
              onClick={() => void history.refetch()}
            />
            {current && (
              <>
                <button
                  className={buttons.cancelBtn}
                  disabled={busy || !current.turnCount}
                  onClick={() => confirm('clear')}
                >
                  {t('common.clear')}
                </button>
                <CollectionAction
                  label={t('common.delete')}
                  icon="trash"
                  danger
                  disabled={busy}
                  onClick={() => confirm('delete')}
                />
              </>
            )}
          </div>
        )}
        {query.isPending && <Loader>{t('common.loading')}</Loader>}
        {((query.isError && !query.isFetchNextPageError) || (history.data && !current)) && (
          <p className={c.collection__muted} role="alert">
            {t('settings.agents.sessions.failed')}
          </p>
        )}
        {selected === null && (
          <>
            <p className={c.collection__muted}>{t('settings.agents.sessions.help')}</p>
            {list.data && !groups.size && (
              <p className={c.collection__empty}>
                {t(filter ? 'common.nothingFound' : 'settings.agents.sessions.empty')}
              </p>
            )}
            {Array.from(groups, ([scope, items]) => (
              <section key={scope} className={s.sessions__group}>
                <h4>
                  <Icon name="widgets" size={15} />
                  <span>{scope}</span>
                  <small className={c.collection__count}>{items[0].scopeCount ?? items.length}</small>
                </h4>
                <CollectionRows items={items} rowHeight={42}>
                  {(item) => (
                    <SessionRow
                      disabled={list.isPlaceholderData}
                      key={item.id}
                      item={item}
                      go={go}
                      number={number}
                      when={when}
                    />
                  )}
                </CollectionRows>
              </section>
            ))}
            <CollectionMore query={list} />
          </>
        )}
        {current && (
          <>
            <SessionInfo item={current} number={number} />
            {/* The API returns newest pages first, but each page is chronological. Keep its cursor intact. */}
            {history.data?.pages
              .flatMap((page) => page.turns.slice().reverse())
              .map((turn) => (
                <Fragment key={turn.id}>
                  <VirtualMessage
                    observeHeight
                    id={'input-' + turn.id}
                    revision={turn.input}
                    estimatedHeight="120px"
                  >
                    {() => (
                      <div className={s.sessions__request}>
                        <div className={s.sessions__meta}>
                          <time>{when(turn.createdAt)}</time>
                          <span>
                            {t('settings.agents.sessions.usage', {
                              total: number(turn.totalTokens),
                              hit: number(turn.cacheHitTokens),
                            })}
                          </span>
                        </div>
                        <TurnInput text={turn.input} />
                      </div>
                    )}
                  </VirtualMessage>
                  <VirtualMessage
                    observeHeight
                    id={turn.id}
                    revision={turn.output}
                    estimatedHeight={/^\s*[\[{]/.test(turn.output) ? '320px' : '80px'}
                  >
                    {() => (
                      <div className={s.sessions__turn}>
                        <strong className={s.sessions__author}>
                          <Icon name="agent" size={15} />
                          {current.name || current.scope}
                        </strong>
                        <TurnOutput text={turn.output} />
                      </div>
                    )}
                  </VirtualMessage>
                </Fragment>
              ))}
            <CollectionMore query={history} autoOnly />
            {pending && (
              <ConfirmDialog
                open
                title={current.name || current.scope}
                text={t(
                  pending === 'clear' ? 'settings.agents.sessions.clear' : 'settings.agents.sessions.delete',
                )}
                confirmLabel={t(pending === 'clear' ? 'common.clear' : 'common.delete')}
                confirmDisabled={busy}
                onCancel={() => !busy && confirm(null)}
                onConfirm={() => mutation.mutate({ id: current.id, clear: pending === 'clear' })}
              />
            )}
          </>
        )}
      </div>
    </VirtualRowsContext.Provider>
  );
}
