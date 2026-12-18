import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_BASE, getNewspaperIssue, getNewspaperRun, listNewspaperIssues, listNewspaperRuns, listNewspapers,
  onNewspaperRunEvent, type Newspaper, type NewspaperRun,
} from '../../lib/api';

const ARCHIVE_FRESH_MS = 30_000;

export function useNewspaper(logOpen: boolean) {
  const client = useQueryClient();
  // Detached tool windows have their own QueryProvider and no AuthProvider.
  const [scope] = useState(() => {
    let userId: number | undefined;
    try { userId = JSON.parse(localStorage.getItem('chatter_user') || 'null')?.id; } catch {}
    return ['newspapers', API_BASE, userId ?? crypto.randomUUID()] as const;
  });
  const current = useQuery({
    queryKey: scope,
    queryFn: async () => (await listNewspapers()).newspapers[0] ?? null,
    staleTime: ARCHIVE_FRESH_MS,
  });
  const newspaper = current.data;
  const id = newspaper?.id;
  const keys = useMemo(() => ({
    issues: [...scope, id, 'issues'],
    run: [...scope, id, 'run'],
  }), [scope, id]);
  const latest = useQuery({
    queryKey: keys.run,
    enabled: !!id,
    queryFn: async () => (await listNewspaperRuns(id!, 1, true)).runs[0] ?? null,
    staleTime: query => query.state.data && !query.state.data.finished_at ? 0 : ARCHIVE_FRESH_MS,
  });

  const archive = useQuery({
    queryKey: keys.issues,
    enabled: !!id,
    queryFn: async () => (await listNewspaperIssues(id!)).issues,
    staleTime: latest.data && !latest.data.finished_at ? 0 : ARCHIVE_FRESH_MS,
  });
  const issues = archive.data ?? (newspaper?.latest_issue ? [newspaper.latest_issue] : []);
  const run = latest.data;
  const log = useQuery({
    queryKey: [...scope, id, 'log', run?.id, run?.finished_at],
    enabled: !!run?.log_deferred && logOpen,
    queryFn: async () => (await getNewspaperRun(run!.id)).run,
    staleTime: run?.finished_at ? Infinity : 0,
  });

  const setNewspaper = (next: Newspaper) => {
    void client.cancelQueries({ queryKey: scope, exact: true });
    client.setQueryData(scope, next);
  };
  const setRun = useCallback((run: NewspaperRun) => {
    if (run.newspaper_id !== id) return;
    void client.cancelQueries({ queryKey: keys.run });
    client.setQueryData(keys.run, run);
    if (run.status === 'ready') {
      void client.cancelQueries({ queryKey: keys.issues });
      void client.invalidateQueries({ queryKey: keys.issues });
      void client.invalidateQueries({ queryKey: scope, exact: true });
    }
  }, [client, id, keys, scope]);
  useEffect(() => onNewspaperRunEvent(setRun), [setRun]);

  const loadIssue = (issueId: number) => client.fetchQuery({
    queryKey: [...scope, id, 'issue', issueId],
    queryFn: async () => (await getNewspaperIssue(issueId)).issue,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
  return {
    newspaper, setNewspaper, issues, loadIssue,
    run, setRun, runPending: latest.isPending, log,
    fullRun: run?.log_deferred ? log.data : run,
    busy: current.isPending || (!!id && archive.isPending && !issues.length),
    loadingArchive: archive.isPending, archiveFailed: archive.isError && !archive.data,
    loadError: current.error || archive.error || latest.error,
    retry: () => client.invalidateQueries({ queryKey: scope, type: 'active' }),
  };
}
