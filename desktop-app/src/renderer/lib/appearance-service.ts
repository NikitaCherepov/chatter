import { accountScope } from './storage-identity';
import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useAuth } from './auth';
import * as api from './api';
import {
  parseAppearanceSettings,
  parseAppearanceProfile,
  type AppearanceProfile,
} from './appearance-schema';
import { carryDraftPermissions } from './theme-permissions';
import { validateAppearanceCode } from './appearance-validation';
import { previewAppearance, queueShellReturnHint } from './appearance-runtime';
import { THEME_ARCHIVE_BYTES } from './appearance-project';
import type { AppearanceWorkspace, DraftChanges, LocalAppearanceSnapshot, LibraryUpdate } from '../../main/local-appearance';
export type AppearanceCommand =
  | { action: 'wallpaper-layout'; mode: import('./wallpaper-layout').WallpaperMode; revision: number }
  | { action: 'wallpaper'; displayId?: string; id?: string | null; revision: number }
  | { action: 'save'; displayId?: string; profile: AppearanceProfile; apply: boolean; keepShell?: boolean; libraryUpdate?: LibraryUpdate }
  | { action: 'activate'; id: string | null; revision: number; keepShell?: boolean }
  | { action: 'delete' | 'rollback'; id: string; revision: number };

export async function localAppearance(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<any> {
  if (!window.electronAPI?.localAppearance) throw new Error('appearance_desktop_upgrade_required');
  try {
    const result = await window.electronAPI.localAppearance({ ...payload, action });
    if (result?.error) throw Object.assign(new Error(result.error), { data: result, diagnostics: result.diagnostics });
    return result;
  } catch (error: any) {
    if (error?.data?.error) throw error;
    const message = String(error?.message ?? error).replace(
      /^Error invoking remote method '[^']+': (?:Error: )?/,
      '',
    );
    throw new Error(message);
  }
}
export async function uploadAppearanceImage(file: File): Promise<{ image: string }> {
  if (file.size > 8 * 1024 * 1024) throw Error('appearance_image_invalid');
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('appearance_image_invalid'));
    reader.readAsDataURL(file);
  });
  return localAppearance('image', { base64 });
}
export async function exportProfile(profile: AppearanceProfile) {
  const bytes = await localAppearance('export-bundle', { id: profile.id });
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = profile.id + '.zip';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const draftStatusKey = ['appearance-draft'] as const;
export function useDraftTimes(drafts: AppearanceWorkspace['drafts']) {
  const results = useQueries({ queries: drafts.map(({ id, directory }) => ({
    queryKey: [...draftStatusKey, id, 'time', directory],
    staleTime: Infinity,
    queryFn: () => localAppearance('draft-time', { id }) as Promise<number>,
    networkMode: 'always' as const,
    retry: false,
  })) });
  return new Map(drafts.map(({ id }, index) => [id, results[index].data ?? 0]));
}

export function refreshDrafts(client: QueryClient, change?: DraftChanges) {
  const key = ['appearance'];
  const current = client.getQueryData<LocalAppearanceSnapshot>(key);
  if (change && current && change.directory !== current.workspace.directory) return;
  const ids = change && new Set(change.changes.map(item => item.id));
  if (change && current) {
    const drafts = new Map(current.workspace.drafts.map(draft => [draft.id, draft]));
    for (const { id, draft } of change.changes) {
      if (draft) drafts.set(id, draft);
      else drafts.delete(id);
    }
    client.setQueryData(key, { ...current, workspace: { ...current.workspace, drafts: [...drafts.values()] } });
  } else {
    void client.invalidateQueries({ queryKey: key });
  }
  const filter = { queryKey: draftStatusKey, predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
    !ids || ids.has(queryKey[1] as string) };
  // An edit can arrive while a card is still waiting for its very first result.
  void client.cancelQueries(filter);
  void client.invalidateQueries(filter);
}
export const themePackagesKey = ['appearance-packages'] as const;
export function useThemePackageSettings() {
  return useQuery({
    queryKey: themePackagesKey,
    queryFn: () => localAppearance('package-settings') as Promise<{ downloadsAllowed: boolean }>,
    staleTime: 30_000,
    networkMode: 'always',
  });
}

export async function fetchAppearance(
  fallbackLegacy?: unknown,
  migrateLegacy = true,
): Promise<LocalAppearanceSnapshot> {
  let snapshot: LocalAppearanceSnapshot = await localAppearance('load');
  if (migrateLegacy && !snapshot.workspace.migrationComplete) {
    let legacy = fallbackLegacy;
    try {
      legacy = (await api.apiFetch<{ appearance: unknown }>('/api/v1/user/appearance/legacy')).appearance;
    } catch (error: any) {
      if (error?.status === 404) {
        try { legacy = (await api.apiFetch<{ appearance: unknown }>('/api/v1/user/appearance')).appearance; }
        catch { /* A fresh login snapshot can seed migration while the server is unavailable. */ }
      } else if (!Array.isArray((fallbackLegacy as any)?.profiles) || !(fallbackLegacy as any).profiles.length) legacy = undefined;
    }
    if (legacy) {
      const images: Record<string, string> = {},
        imageErrors: string[] = [];
      const urls = [
        ...new Set(
          (Array.isArray((legacy as any).profiles) ? (legacy as any).profiles : [])
            .flatMap((p: any) => [p?.background?.image, p?.backgroundLight?.image, p?.backgroundDark?.image])
            .filter(
              (url: unknown): url is string =>
                typeof url === 'string' && /^\/api\/v1\/images\//.test(url),
            ),
        ),
      ] as string[];
      let cursor = 0;
      const worker = async () => {
        while (cursor < Math.min(urls.length, 32)) {
          const url = urls[cursor++];
          try {
            const response = await fetch(api.resolveAuthenticatedAssetUrl(url), {
              signal: AbortSignal.timeout(8000),
            });
            if (!response.ok || Number(response.headers.get('Content-Length')) > 8 * 1024 * 1024)
              throw new Error('appearance_image_invalid');
            const blob = await response.blob();
            if (blob.size > 8 * 1024 * 1024) throw new Error('appearance_image_invalid');
            const base64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(',')[1]);
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
            images[url] = (await localAppearance('image', { base64 })).image;
          } catch {
            imageErrors.push(url + ': appearance_image_keeps_server_url');
          }
        }
      };
      await Promise.all([worker(), worker()]);
      snapshot = await localAppearance('migrate', { legacy, images, imageErrors });
    }
  }
  snapshot.appearance = parseAppearanceSettings(snapshot.appearance);
  return snapshot;
}
export async function updateAppearance(
  command: AppearanceCommand,
): Promise<LocalAppearanceSnapshot> {
  if (command.action === 'save' && (command.apply || command.profile.wallpaper)) await validateAppearanceCode(command.profile);
  const snapshot: LocalAppearanceSnapshot = await localAppearance('change', { command });
  if ((command.action === 'activate' && !command.keepShell) || (command.action === 'save' && command.apply && !command.keepShell && !command.profile.wallpaper)
      || (command.action === 'rollback' && command.id === snapshot.appearance.activeId)) {
    queueShellReturnHint(snapshot.appearance);
  }
  return snapshot;
}
export async function readLocalDraft(id: string, kind?: ProjectKind) {
  const profile = parseAppearanceProfile(await localAppearance('read-draft', { id, kind }));
  await validateAppearanceCode(profile);
  return profile;
}
export async function previewLocalDraft(id: string, kind?: ProjectKind) {
  const profile = await readLocalDraft(id, kind);
  previewAppearance(profile, id);
  return profile;
}
type ProjectKind = 'appearance' | 'shell';
export function summarizeLocalAppearance(workspace: AppearanceWorkspace, kind?: ProjectKind) {
  const { directory, draftsDirectory, documentation, activeId, profiles, drafts } = workspace;
  const paths = { directory, draftsDirectory, documentation };
  // An older server uses one tool pair and expects draft IDs as strings.
  if (!kind) return { ...paths, activeId, profiles: profiles.map(({ id, name }) => ({ id, name })),
    drafts: drafts.slice(0, 128).map(({ id }) => id) };
  const activeShellId = profiles.some(item => item.id === activeId && item.shell) ? activeId : null;
  const activeAppearanceId = activeShellId ? workspace.baseId ?? null : activeId;
  const selected = (item: { shell?: boolean }) => item.shell === (kind === 'shell');
  const describe = ({ id, name, wallpaper }: { id: string; name?: string; wallpaper?: true }) => ({ id, name, kind, ...(wallpaper && { wallpaper }) });
  return { ...paths, kind, activeAppearanceId, activeShellId, wallpaperId: workspace.wallpaperId, wallpaperMode: workspace.wallpaperMode ?? 'mirror',
    activeId: kind === 'shell' ? activeShellId : activeAppearanceId,
    profiles: profiles.filter(selected).map(describe),
    drafts: drafts.filter(selected).slice(0, 128).map(describe),
    incompleteDraftIds: drafts.filter(item => item.shell === undefined).slice(0, 128).map(item => item.id) };
}
export async function executeAppearanceWorkspace(
  payload: any,
  onProposal?: (profile: AppearanceProfile) => void,
) {
  const kind: ProjectKind | undefined = payload.kind;
  if (payload.action === 'docs') {
    const documentation = await localAppearance('docs', { kind });
    return { sdk: documentation.sdk, readme: documentation.readme, packages: documentation.packages, desktopVersion: documentation.desktopVersion,
      state: summarizeLocalAppearance(documentation.workspace, kind) };
  }
  let profile: AppearanceProfile;
  try {
    profile = parseAppearanceProfile(await localAppearance('read-draft', { id: payload.id, kind }));
    await validateAppearanceCode(profile);
  } catch (error: any) {
    if (error.message === 'appearance_kind_mismatch') return {
      error: error.message, id: payload.id,
      message: kind === 'appearance'
        ? 'This draft is a shell. Use get_shell_docs and suggest_shell with the same ID.'
        : 'This draft is a native appearance. Use get_theme_docs and suggest_appearance with the same ID.',
    };
    return { error: error.data?.error ?? error.message, diagnostics: error.diagnostics ?? error.data?.diagnostics };
  }
  const project = { kind, id: profile.id, name: profile.name, ...(profile.wallpaper && { wallpaper: true }) };
  if (payload.checkOnly === true) return { status: 'valid', ...project };
  if (!onProposal) throw new Error('appearance_desktop_not_ready');
  onProposal(profile);
  return {
    status: 'proposed',
    ...project,
    message: profile.wallpaper
      ? 'Sent for user preview and approval as a live desktop wallpaper. The chat theme stays unchanged.'
      : 'Sent for user preview and explicit application. Files remain a draft.',
  };
}
export function useAppearance() {
  const { user } = useAuth(),
    client = useQueryClient();
  const key = ['appearance'] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchAppearance(user?.ui_settings?.appearance, Boolean(user)),
    // The local workspace has a live watcher and mutations supply a fresh snapshot.
    // Mounting a settings section must not rescan every saved project.
    staleTime: Infinity,
  });
  useEffect(() => {
    if (user && query.data && !query.data.workspace.migrationComplete) void query.refetch({ cancelRefetch: false });
  }, [user?.id, query.data?.workspace.migrationComplete]);
  const state = query.data?.appearance;
  const shellActive = !!state?.profiles.some(p => p.id === state.activeId && p.shell);
  const baseId = (shellActive ? query.data?.workspace.baseId : state?.activeId) ?? null;
  const mutation = useMutation({
    // Saving from a preview or a bot proposal follows the same selection as the editor.
    mutationFn: async ({ localDraftOf, ...command }: AppearanceCommand & { localDraftOf?: AppearanceProfile }) => {
      const scope = accountScope(user?.id);
      const snapshot = await updateAppearance(
        command.action === 'save' && command.apply && !command.profile.shell && shellActive
          ? { ...command, keepShell: true } : command,
      );
      if (user?.id && command.action === 'save' && !command.profile.shell) {
        const saved = state?.profiles.find(p => p.id === command.profile.id) ?? localDraftOf;
        const updated = snapshot.appearance.profiles.find(p => p.id === command.profile.id);
        if (saved && updated) await carryDraftPermissions(scope, saved, updated).catch(() => {
          // The save succeeded. If storage is unavailable, the new code will ask as usual.
        });
      }
      return snapshot;
    },
    onSuccess: (snapshot) => {
      client.setQueryData(key, snapshot);
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: key });
    },
  });
  return {
    ...query,
    data: query.data?.appearance,
    workspace: query.data?.workspace,
    shellActive,
    baseId,
    change: mutation.mutateAsync,
    saving: mutation.isPending,
    importBundle: async (file: File): Promise<AppearanceProfile> => {
      if (file.size > THEME_ARCHIVE_BYTES) throw new Error('appearance_archive_limit');
      return localAppearance('import-bundle', { data: new Uint8Array(await file.arrayBuffer()) });
    },
    manage: async (action: string, payload: Record<string, unknown> = {}) => {
      const result = await localAppearance(action, payload);
      if (action === 'choose-directory' || action === 'prepare') {
        client.setQueryData(key, result);
        if (action === 'choose-directory') void client.invalidateQueries({ queryKey: draftStatusKey });
      }
      return result;
    },
    previewDraft: previewLocalDraft,
    // Both imports and in-app writes publish the same file events as external editors.
    saveDraft: (profile: AppearanceProfile) => localAppearance('write-draft', { profile }),
  };
}
