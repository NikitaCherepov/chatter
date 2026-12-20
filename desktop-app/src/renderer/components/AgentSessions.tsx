import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as api from '../lib/api';
import { Loader } from './Loader';
import { ConfirmDialog } from './ConfirmDialog';
import s from './AgentsSettings.module.scss';
import buttons from './SettingsModal.module.scss';

type Session = {
  id: number; scope: string; sessionId: string; name: string; updatedAt: number;
  turnCount: number; totalTokens: number; contextTokens: number;
  summary?: string; systemPrompt?: string;
};
type Turn = {
  id: number; input: string; output: string; createdAt: number; totalTokens: number; cacheHitTokens: number;
};
type Page = { session: Session; turns: Turn[]; more: boolean };
const endpoint = '/api/v1/ai/sessions';

export function AgentSessions({ userId }: { userId: number }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const [selected, select] = useState<number | null>(null);
  const [pending, confirm] = useState<'clear' | 'delete' | null>(null);
  const key = ['agent-sessions', api.API_BASE, userId];
  const options = { retry: false, gcTime: 0, refetchOnWindowFocus: false, networkMode: 'always' as const };
  const list = useQuery({
    ...options, queryKey: key,
    queryFn: ({ signal }) => api.apiFetch<{ sessions: Session[] }>(endpoint, { signal }),
  });
  const history = useInfiniteQuery({
    ...options, queryKey: [...key, selected], enabled: selected !== null, initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api.apiFetch<Page>(endpoint + '/' + selected + (pageParam ? '?before=' + pageParam : ''), { signal }),
    getNextPageParam: page => page.more ? page.turns[0]?.id : undefined,
  });
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: ({ id, clear }: { id: number; clear: boolean }) =>
      api.apiFetch(endpoint + '/' + id + (clear ? '/history' : ''), { method: 'DELETE' }),
    onSuccess: async (_, { id }) => {
      confirm(null);
      select(null);
      client.removeQueries({ queryKey: [...key, id] });
      await client.invalidateQueries({ queryKey: key, exact: true });
    },
    onError: () => toast.error(t('settings.agents.sessions.failed')),
  });
  const current = history.data?.pages[0].session;
  const number = (value: number) => value.toLocaleString(i18n.language);
  const when = (value: number) => new Date(value).toLocaleString(i18n.language);
  const stats = (item: Session) => t('settings.agents.sessions.stats', {
    turns: number(item.turnCount), context: number(item.contextTokens), total: number(item.totalTokens),
  });
  const query = selected === null ? list : history;
  const busy = mutation.isPending;
  return <section className={s.sessions}>
    <h3 className={s.heading}>{t('settings.agents.sessions.title')}</h3>
    <div className={s.sessions__actions}>
      {selected !== null && <button className={buttons.cancelBtn} disabled={busy}
        onClick={() => select(null)}>{t('common.back')}</button>}
      <button className={buttons.cancelBtn} disabled={busy || query.isFetching}
        onClick={() => void query.refetch()}>{t('settings.agents.sessions.refresh')}</button>
      {current && <>
        <button className={buttons.cancelBtn} disabled={busy || !current.turnCount}
          onClick={() => confirm('clear')}>{t('common.clear')}</button>
        <button className={buttons.cancelBtn} disabled={busy}
          onClick={() => confirm('delete')}>{t('common.delete')}</button>
      </>}
    </div>
    {query.isPending && <Loader>{t('common.loading')}</Loader>}
    {query.isError && <p className={s.hint} role="alert">{t('settings.agents.sessions.failed')}</p>}
    {selected === null && <div className={s.sessions__scroll}>
      {list.data?.sessions.length === 0 && <p className={s.hint}>{t('settings.agents.sessions.empty')}</p>}
      {list.data?.sessions.map(item => <button key={item.id} className={s.sessions__row}
        onClick={() => select(item.id)}>
        <strong>{item.name} · {when(item.updatedAt)}</strong>
        <span className={s.hint}>{item.scope} / {item.sessionId}</span>
        <span className={s.hint}>{stats(item)}</span>
      </button>)}
    </div>}
    {current && <>
      <strong>{current.name}</strong>
      <p className={s.hint}>{current.scope} / {current.sessionId}<br />{stats(current)}</p>
      <div className={s.sessions__scroll}>
        {current.systemPrompt && <details><summary>{t('settings.agents.sessions.prompt')}</summary>
          <p>{current.systemPrompt}</p></details>}
        {current.summary && <details><summary>{t('settings.agents.sessions.summary')}</summary>
          <p>{current.summary}</p></details>}
        {history.hasNextPage && <button className={buttons.cancelBtn} disabled={history.isFetching}
          onClick={() => void history.fetchNextPage()}>{t('settings.agents.sessions.older')}</button>}
        {history.data?.pages.slice().reverse().flatMap(page => page.turns).map(turn =>
          <article className={s.sessions__row} key={turn.id}>
            <span className={s.hint}>{when(turn.createdAt)} · {t('settings.agents.sessions.usage', {
              total: number(turn.totalTokens), hit: number(turn.cacheHitTokens),
            })}</span>
            <strong>{t('settings.agents.sessions.input')}</strong><p>{turn.input}</p>
            <strong>{current.name}</strong><p>{turn.output}</p>
          </article>)}
      </div>
      {pending && <ConfirmDialog open title={current.name}
        text={t(pending === 'clear' ? 'settings.agents.sessions.clear' : 'settings.agents.sessions.delete')}
        confirmLabel={t(pending === 'clear' ? 'common.clear' : 'common.delete')} confirmDisabled={busy}
        onCancel={() => !busy && confirm(null)}
        onConfirm={() => mutation.mutate({ id: current.id, clear: pending === 'clear' })} />}
    </>}
  </section>;
}
