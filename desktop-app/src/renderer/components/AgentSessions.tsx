import { useVirtualRows, VirtualRowsContext, VirtualRow } from './VirtualRows';
import {
  CollectionHeader,
  CollectionAction,
  CollectionSearch,
  CollectionRows,
  CollectionMore,
  useCollectionSearch,
} from './CollectionHeader';
import c from './SettingsCollection.module.scss';
import { Icon } from './Icon';
import { memo, useCallback, useMemo, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as api from '../lib/api';
import { Loader } from './Loader';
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
  go,
  number,
  when,
}: {
  item: Session;
  go: (id: number) => void;
  number: (n: number) => string;
  when: (date: number) => string;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" className={s.sessions__row} onClick={() => go(item.id)}>
      <span className={s.sessions__avatar}>
        <Icon name="chat" />
      </span>
      <span className={s.sessions__name}>
        <strong>{item.name || item.scope}</strong>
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
  const stats = (item: Session) =>
    t('settings.agents.sessions.stats', {
      turns: number(item.turnCount),
      context: number(item.contextTokens),
      total: number(item.totalTokens),
    });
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
        <CollectionHeader
          title={t('settings.sections.agentSessions')}
          disabled={busy || query.isFetching}
          refresh={() =>
            void (selected === null
              ? client.resetQueries({ queryKey: listKey, exact: true })
              : history.refetch())
          }
        >
          {selected === null && <CollectionSearch value={search} change={setSearch} />}
        </CollectionHeader>
        {selected !== null && (
          <div className={s.sessions__actions}>
            <button className={buttons.cancelBtn} disabled={busy} onClick={() => go(null)}>
              <Icon name="back" size={14} />
              {t('common.back')}
            </button>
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
        {(query.isError || (history.data && !current)) && (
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
                  {(item) => <SessionRow key={item.id} item={item} go={go} number={number} when={when} />}
                </CollectionRows>
              </section>
            ))}
            <CollectionMore query={list} />
          </>
        )}
        {current && (
          <>
            <div className={s.sessions__info}>
              <strong>{current.name || current.scope}</strong>
              <p className={c.collection__muted}>{stats(current)}</p>
              <details>
                <summary>{current.scope}</summary>
                <code>{current.sessionId}</code>
              </details>
              {current.systemPrompt && (
                <details>
                  <summary>{t('settings.agents.sessions.prompt')}</summary>
                  <p>{current.systemPrompt}</p>
                </details>
              )}
              {current.summary && (
                <details>
                  <summary>{t('settings.agents.sessions.summary')}</summary>
                  <p>{current.summary}</p>
                </details>
              )}
            </div>
            {history.hasNextPage && (
              <button
                className={buttons.cancelBtn}
                disabled={history.isFetching}
                onClick={() => void history.fetchNextPage()}
              >
                {t('settings.agents.sessions.older')}
              </button>
            )}
            {history.data?.pages
              .slice()
              .reverse()
              .flatMap((page) => page.turns)
              .map((turn) => (
                <VirtualRow observeHeight key={turn.id} id={turn.id} estimatedHeight="175px">
                  {() => (
                    <article className={s.sessions__turn}>
                      <div className={s.sessions__meta}>
                        <time>{when(turn.createdAt)}</time>
                        <span>
                          {t('settings.agents.sessions.usage', {
                            total: number(turn.totalTokens),
                            hit: number(turn.cacheHitTokens),
                          })}
                        </span>
                      </div>
                      <div className={s.sessions__incoming}>
                        <strong>{t('settings.agents.sessions.input')}</strong>
                        <p>{turn.input}</p>
                      </div>
                      <strong>{current.name}</strong>
                      <p>{turn.output}</p>
                    </article>
                  )}
                </VirtualRow>
              ))}
            {pending && (
              <ConfirmDialog
                open
                title={current.name}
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
