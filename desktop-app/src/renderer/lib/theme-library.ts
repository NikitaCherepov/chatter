import { useMemo, useState } from 'react';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { useAuth } from './auth';
import { createChatAtom, type DesktopChatAtom } from './desktop-chat-view';
import type { TFunction } from 'i18next';
import { API_BASE, ApiError, apiFetch, apiFetchResponse, captureDesktopRequestScope } from './api';
import { draftStatusKey, localAppearance, type AppearanceCommand } from './appearance-service';
import { getResolvedTheme } from './theme';
import { coverOptions } from './theme-thumbnail';
import type { AppearanceProfile } from './appearance-schema';
import type { AppearanceWorkspace, LocalAppearanceStore } from '../../main/local-appearance';

export type ThemeView = 'local' | 'mine' | 'catalog';
type Link = { id: string; version: string; mine: boolean };
export type ServerTheme = Link & {
  name: string; author: string | null; published: string | null; updated: number; bytes: number;
  preview: Pick<AppearanceProfile, 'light' | 'dark' | 'geometry' | 'materials' | 'background'> & {
    language?: string; cover?: string; video?: boolean; dependencies?: Record<string, string>;
  };
};
export type ThemePage = {
  items: ServerTheme[]; more: boolean;
  usage: { bytes: number; publications: number };
  limits: { bytes: number; archive: number };
};
export const themeEndpoint = '/api/v1/themes';
type Installed = Link & { hash?: string };
type Version = Pick<ServerTheme, 'id' | 'version' | 'published'> & { language: string | null };
type Local = { id: string; name: string };
type Pull = { kind: 'pull'; theme: Local; version: string; token?: string; copyName?: string };
type Operation =
  | Pull
  | { kind: 'detach'; theme: Local }
  | { kind: 'resume'; theme: Local }
  | { kind: 'upload'; theme: AppearanceProfile }
  | { kind: 'update'; theme: AppearanceProfile; link: Link }
  | { kind: 'publishUpdate'; theme: AppearanceProfile; link: Installed; published: string }
  | { kind: 'publish' | 'republish' | 'unpublish' | 'remove' | 'add'; theme: ServerTheme };

type Transfer = { sent: number; total: number } | null;
type Submission = Operation & { progress?: DesktopChatAtom<Transfer> };

export function themeLibraryError(error: Error, t: TFunction) {
  const code = error instanceof ApiError && error.status === 404 && error.code !== 'theme_missing'
    ? 'upgrade' : error instanceof ApiError && error.status === 413 ? 'theme_oversize'
    : error.message === 'Failed to fetch' || (error instanceof ApiError && [408, 504].includes(error.status))
      ? 'transfer_interrupted' : error.message;
  return /^Additional library downloads (are|were) disabled/.test(code) ? t('themePackages.enableHint')
    : t('appearance.library.errors.' + code, { defaultValue: t('appearance.errors.' + code, { defaultValue: t('appearance.failed') }) });
}

async function downloadBundle(response: Response, progress: Submission['progress']) {
  const total = Number(response.headers.get('content-length'));
  if (!progress || !response.body || !total || response.headers.has('content-encoding'))
    return new Uint8Array(await response.arrayBuffer());

  let sent = 0, last = 0;
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      sent += chunk.byteLength;
      const now = performance.now();
      if (sent >= total || now - last >= 100) {
        progress.set({ sent, total });
        last = now;
      }
    },
  }));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function isUpload(operation: Operation) {
  return operation.kind === 'upload' || operation.kind === 'update' || operation.kind === 'publishUpdate';
}

function readLinks(key: string): Map<string, Installed> {
  try { return new Map(JSON.parse(localStorage.getItem(key) ?? '[]')); }
  catch { return new Map(); }
}

const inspect = (id: string): Promise<ReturnType<LocalAppearanceStore['libraryState']>> =>
  localAppearance('library-state', { id });

export function useDraftStatus(id: string, snapshot: string) {
  return useQuery({
    queryKey: [...draftStatusKey, id, snapshot],
    queryFn: async () => (await inspect(id)).editedDraft,
    networkMode: 'always',
    staleTime: Infinity,
    retry: false,
  });
}

export function useThemeLibrary(
  workspace: AppearanceWorkspace | undefined,
  shells: boolean,
  open: (profile: AppearanceProfile) => void,
  save: (command: Extract<AppearanceCommand, { action: 'save' }>) => Promise<void>,
) {
  const { user } = useAuth();
  const client = useQueryClient();
  const { t } = useTranslation();
  const [stamp, refreshLinks] = useState(0);
  const [view, setView] = useState<ThemeView>('local');
  const [pending, confirm] = useState<Operation | null>(null);
  const scope = ['theme-library', API_BASE, user?.id] as const;
  const key = JSON.stringify([...scope, workspace?.directory]);
  // Keep the transfer visible if settings are reopened. Only its card subscribes to byte updates.
  const mutationKey = [...scope, workspace?.directory, 'operation', shells];
  const [active] = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: mutation => mutation.state.variables as Submission,
  });
  // One local workspace may serve several accounts. Only remember explicit transfers for this account.
  const links = useMemo(() => readLinks(key), [key, workspace, view, stamp, active?.progress]);
  const { localIds, sources, ids } = useMemo(() => {
    const localIds = new Set<string>();
    const sources = new Map<string, Array<Local & { shell: boolean; draft: boolean; version: string }>>();
    for (const item of [...(workspace?.profiles ?? []), ...(workspace?.drafts ?? [])]) {
      if (localIds.has(item.id)) continue;
      localIds.add(item.id);
      const link = links.get(item.id);
      if (!link) continue;
      const copies = sources.get(link.id) ?? [];
      copies.push({ id: item.id, name: item.name ?? item.id, shell: Boolean(item.shell),
        draft: !('hasPrevious' in item), version: link.version });
      sources.set(link.id, copies);
    }
    return { localIds, sources, ids: [...sources.keys()].sort() };
  }, [links, workspace]);
  const versions = useQuery({
    queryKey: [...scope, 'versions', ids],
    enabled: view === 'local' && ids.length > 0,
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const current = captureDesktopRequestScope();
      const result = new Map<string, Version>();
      for (let i = 0; i < ids.length; i += 64) {
        const rows = await apiFetch<Version[]>(themeEndpoint + '/versions?ids=' + ids.slice(i, i + 64).join(','), { signal }, current);
        for (const row of rows) result.set(row.id, row);
      }
      return result;
    },
  });
  const remember = (localId?: string, link?: Installed, removedId?: string) => {
    const current = readLinks(key);
    for (const [id, saved] of current) {
      if (!localIds.has(id) || saved.id === removedId) current.delete(id);
    }
    if (localId) {
      if (link) current.set(localId, link);
      else current.delete(localId);
    }
    localStorage.setItem(key, JSON.stringify([...current]));
    refreshLinks(n => n + 1);
  };
  const mutation = useMutation({
    mutationKey,
    // Sharing must fail immediately offline, never resume later under a different login.
    networkMode: 'always',
    mutationFn: async (operation: Submission) => {
      const current = captureDesktopRequestScope();
      if (operation.kind === 'resume') {
        const draft = await localAppearance('read-draft', { id: operation.theme.id });
        if (current()) { open(draft); setView('local'); }
        return;
      }
      if (operation.kind === 'detach') {
        remember(operation.theme.id);
        toast.success(t('appearance.library.detached'));
        return;
      }
      if (operation.kind === 'pull') {
        const { theme, version, token, copyName } = operation;
        const link = readLinks(key).get(theme.id);
        if (!link || link.version !== links.get(theme.id)?.version) throw Error('appearance_conflict');
        if (link.version === version) return;
        const state = await inspect(theme.id);
        if (!current()) return;
        if (state.active !== (workspace?.activeId === theme.id) || (token && state.token !== token))
          throw Error('appearance_conflict');
        // Older installations have no baseline. Offer a safe copy instead of guessing.
        if (!token && (link.hash !== state.hash || state.editedDraft)) {
          confirm({ ...operation, token: state.token });
          return;
        }
        const response = await apiFetchResponse(themeEndpoint + '/' + version, {}, current);
        const data = await downloadBundle(response, operation.progress);
        if (!current()) return;
        const profile: AppearanceProfile = await localAppearance('library-bundle', { data, id: theme.id });
        if (!current()) return;
        if (Boolean(profile.shell) !== state.shell) throw Error('theme_changed');
        profile.revision = state.revision;
        await save({ action: 'save', profile, apply: state.active, libraryUpdate: { token: state.token, copyName } });
        const installed = await inspect(theme.id);
        if (!current()) return;
        remember(theme.id, { ...link, version, hash: installed.hash });
        if (!state.revision) open(profile);
        setView('local');
        toast.success(t(copyName ? 'appearance.library.kept' : 'appearance.library.updated', { name: profile.name, copyName }));
        return;
      }
      if (isUpload(operation)) {
        const { id, revision } = operation.theme;
        const source = await inspect(id).catch(() => undefined);
        if (operation.kind === 'publishUpdate' && source && source.hash === operation.link.hash &&
            operation.published === operation.link.version) {
          if (current()) toast.info(t('appearance.library.publicationCurrent'));
          return;
        }
        // Video bytes are stored verbatim. Skip packaging if the video alone exceeds the quota.
        const videoBytes = workspace?.profiles.find(p => p.id === id)?.videoBytes;
        if (videoBytes) {
          const limits = await apiFetch<ThemePage['limits']>(themeEndpoint + '/limits', {}, current);
          if (!current()) return;
          if (videoBytes > limits.archive) throw Error('appearance_archive_limit');
          if (videoBytes > limits.bytes) throw Error('theme_quota');
        }
        const thumbnail = client.getQueryData(coverOptions(operation.theme, getResolvedTheme()).queryKey);
        const bytes = await localAppearance('export-bundle', { id, server: { revision, thumbnail } });
        const path = operation.kind === 'upload' ? '' : '/' + operation.link.version +
          (operation.kind === 'publishUpdate' ? '/publication/' + operation.published : '');
        const result = await apiFetch<Pick<Link, 'id' | 'version'>>(themeEndpoint + path, {
          method: path ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/zip' },
          body: new Blob([bytes], { type: 'application/zip' }),
          onUploadProgress: (sent, total) => operation.progress?.set({ sent, total }),
        }, current);
        if (!current()) return;
        remember(operation.theme.id, { ...result, mine: true, hash: source?.hash });
        if (operation.kind === 'publishUpdate')
          toast.success(t('appearance.library.publicationUpdated', { name: operation.theme.name }));
        else setView('mine');
      } else if (operation.kind === 'add') {
        const { id, version, mine } = operation.theme;
        const response = await apiFetchResponse(themeEndpoint + '/' + version, {}, current);
        const data = await downloadBundle(response, operation.progress);
        if (!current()) return;
        const profile: AppearanceProfile = await localAppearance('library-bundle', { data, id: crypto.randomUUID() });
        if (!current()) return;
        if (Boolean(profile.shell) !== Boolean(operation.theme.preview.language)) throw new Error('theme_invalid');
        await save({ action: 'save', profile, apply: false });
        if (!current()) return;
        const { hash } = await inspect(profile.id);
        if (!current()) return;
        remember(profile.id, { id, version, mine, hash });
        setView('local');
        return;
      } else {
        const remove = operation.kind === 'remove';
        await apiFetch(themeEndpoint + '/' + operation.theme.version, remove ? { method: 'DELETE' } : {
          method: 'PATCH', body: JSON.stringify({ publish: operation.kind !== 'unpublish' }),
        }, current);
        if (remove) remember(undefined, undefined, operation.theme.id);
      }
    },
    onSettled: (_, error, op) => {
      if (error && op.progress)
        toast.error(op.theme.name, { description: themeLibraryError(error, t) });
      if (op.kind !== 'pull' || error) void client.invalidateQueries({ queryKey: scope });
    },
    retry: false,
  });
  const running = mutation.isPending ? mutation.variables : active;
  const busy = Boolean(running);
  return {
    view, scope, pending, confirm, busy, error: mutation.error,
    transfer: running?.progress ? {
      id: running.theme.id, progress: running.progress,
      version: running.kind === 'pull' ? running.version : running.kind === 'add' ? running.theme.version : null,
    } : null,
    switchView(next: ThemeView) { mutation.reset(); setView(next); },
    add(theme: ServerTheme) { if (!busy) mutation.mutate({ kind: 'add', theme, progress: createChatAtom<Transfer>(null) }); },
    resume(theme: Local) { if (!busy) mutation.mutate({ kind: 'resume', theme }); },
    submit(copyName?: string) {
      if (!pending || busy) return;
      confirm(null);
      if (isUpload(pending)) mutation.mutate({ ...pending, progress: createChatAtom<Transfer>(null) });
      else mutation.mutate(pending.kind === 'pull' ? { ...pending, copyName, progress: createChatAtom<Transfer>(null) } : pending);
    },
    linked: (id: string) => links.has(id),
    active: (id: string) => workspace?.activeId === id,
    pull(theme: Local, version: string) {
      if (!busy) mutation.mutate({ kind: 'pull', theme, version, progress: createChatAtom<Transfer>(null) });
    },
    updateFor(profile: AppearanceProfile) {
      if (versions.isFetching || versions.isError) return;
      const link = links.get(profile.id);
      const latest = link && versions.data?.get(link.id);
      if (latest && latest.version !== link.version && Boolean(latest.language) === Boolean(profile.shell))
        return latest.version;
    },
    ownLink(profile: AppearanceProfile) {
      const link = links.get(profile.id);
      return link?.mine ? link : undefined;
    },
    publicationFor(theme: AppearanceProfile) {
      if (versions.isFetching || versions.isError) return;
      const link = links.get(theme.id);
      if (!link?.mine) return;
      const latest = versions.data?.get(link.id);
      if (latest?.published && latest.version === link.version && Boolean(latest.language) === Boolean(theme.shell))
        return { kind: 'publishUpdate' as const, theme, link, published: latest.published };
    },
    installed(theme: ServerTheme) {
      const copies = sources.get(theme.id)?.filter(item => item.shell === Boolean(theme.preview.language));
      if (!copies?.length) return;
      const same = copies.find(item => item.version === theme.version);
      const item = same ?? copies[0];
      // The author's own publication can be older than their private upload.
      const current = !!same || (view === 'catalog' && theme.mine);
      return { id: item.id, name: item.name, current, draft: item.draft };
    },
  };
}
