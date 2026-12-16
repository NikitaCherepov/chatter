import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';
import { API_BASE, apiFetch, apiFetchResponse, captureDesktopRequestScope } from './api';
import { localAppearance } from './appearance-service';
import { getResolvedTheme } from './theme';
import { coverOptions } from './theme-thumbnail';
import type { AppearanceProfile } from './appearance-schema';
import type { AppearanceWorkspace } from '../../main/local-appearance';

export type ThemeView = 'local' | 'mine' | 'catalog';
type Link = { id: string; version: string; mine: boolean };
export type ServerTheme = Link & {
  name: string; author: string | null; published: string | null; updated: number; bytes: number;
  preview: Pick<AppearanceProfile, 'light' | 'dark' | 'geometry' | 'materials' | 'background'> & {
    language?: string; cover?: string; dependencies?: Record<string, string>;
  };
};
export type ThemePage = {
  items: ServerTheme[]; more: boolean;
  usage: { bytes: number; publications: number };
  limits: { bytes: number; archive: number; publications: number };
};
export const themeEndpoint = '/api/v1/themes';
type Operation =
  | { kind: 'upload'; theme: AppearanceProfile }
  | { kind: 'update'; theme: AppearanceProfile; link: Link }
  | { kind: 'publish' | 'republish' | 'unpublish' | 'remove' | 'download'; theme: ServerTheme };

function readLinks(key: string): Map<string, Link> {
  try { return new Map(JSON.parse(localStorage.getItem(key) ?? '[]')); }
  catch { return new Map(); }
}

export function useThemeLibrary(workspace: AppearanceWorkspace | undefined, open: (profile: AppearanceProfile) => void) {
  const { user } = useAuth();
  const client = useQueryClient();
  const [view, setView] = useState<ThemeView>('local');
  const [pending, confirm] = useState<Operation | null>(null);
  const scope = ['theme-library', API_BASE, user?.id] as const;
  const key = JSON.stringify([...scope, workspace?.directory]);
  // One local workspace may serve several accounts. Only remember explicit transfers for this account.
  const links = useMemo(() => readLinks(key), [key, workspace, view]);
  const localIds = useMemo(() => new Set([...(workspace?.profiles ?? []), ...(workspace?.drafts ?? [])]
    .map(item => item.id)), [workspace]);
  const remember = (localId?: string, link?: Link, removedId?: string) => {
    const current = readLinks(key);
    for (const [id, saved] of current) {
      if (!localIds.has(id) || saved.id === removedId) current.delete(id);
    }
    if (localId && link) current.set(localId, link);
    try { localStorage.setItem(key, JSON.stringify([...current])); } catch { /* The transfer itself succeeded. */ }
  };
  const mutation = useMutation({
    // Sharing must fail immediately offline, never resume later under a different login.
    networkMode: 'always',
    mutationFn: async (operation: Operation) => {
      const current = captureDesktopRequestScope();
      if (operation.kind === 'upload' || operation.kind === 'update') {
        const { id, revision } = operation.theme;
        const thumbnail = client.getQueryData(coverOptions(operation.theme, getResolvedTheme()).queryKey);
        const bytes = await localAppearance('export-bundle', { id, server: { revision, thumbnail } });
        const path = operation.kind === 'update' ? '/' + operation.link.version : '';
        const result = await apiFetch<Pick<Link, 'id' | 'version'>>(themeEndpoint + path, {
          method: path ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/zip' },
          body: new Blob([bytes], { type: 'application/zip' }),
        }, current);
        if (!current()) return;
        remember(operation.theme.id, { ...result, mine: true });
        setView('mine');
      } else if (operation.kind === 'download') {
        const { id, version, mine } = operation.theme;
        const response = await apiFetchResponse(themeEndpoint + '/' + version, {}, current);
        const data = new Uint8Array(await response.arrayBuffer());
        if (!current()) return;
        const profile: AppearanceProfile = await localAppearance('import-bundle', { data });
        if (!current()) return;
        remember(profile.id, { id, version, mine });
        void client.invalidateQueries({ queryKey: ['appearance'] });
        setView('local');
        open(profile);
        return;
      } else {
        const remove = operation.kind === 'remove';
        await apiFetch(themeEndpoint + '/' + operation.theme.version, remove ? { method: 'DELETE' } : {
          method: 'PATCH', body: JSON.stringify({ publish: operation.kind !== 'unpublish' }),
        }, current);
        if (remove) remember(undefined, undefined, operation.theme.id);
      }
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: scope }); },
    retry: false,
  });
  return {
    view, scope, pending, confirm, busy: mutation.isPending, error: mutation.error,
    switchView(next: ThemeView) { mutation.reset(); setView(next); },
    submit() { if (pending && !mutation.isPending) { confirm(null); mutation.mutate(pending); } },
    ownLink(profile: AppearanceProfile) {
      const link = links.get(profile.id);
      return link?.mine ? link : undefined;
    },
    downloaded(theme: ServerTheme) {
      const copies = [...links].filter(([id, link]) => localIds.has(id) && link.id === theme.id);
      if (copies.some(([, link]) => link.version === theme.version)) return 'downloaded';
      if (copies.length && !(view === 'catalog' && theme.mine)) return 'newVersion';
    },
  };
}
