import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import type { AppearanceWorkspace, LocalAppearanceSnapshot, LibraryUpdate } from '../../main/local-appearance';
export type AppearanceCommand =
  | { action: 'save'; profile: AppearanceProfile; apply: boolean; keepShell?: boolean; libraryUpdate?: LibraryUpdate }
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
export const draftStatusKey = ['appearance-draft'] as const;
export function useDraftTimes() {
  return useQuery({
    queryKey: [...draftStatusKey, 'times'],
    queryFn: async () => (await localAppearance('draft-times')).times as Record<string, number>,
    networkMode: 'always',
    retry: false,
  });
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
  if (command.action === 'save' && command.apply) await validateAppearanceCode(command.profile);
  const snapshot: LocalAppearanceSnapshot = await localAppearance('change', { command });
  if ((command.action === 'activate' && !command.keepShell) || (command.action === 'save' && command.apply && !command.keepShell)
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
  const describe = ({ id, name }: { id: string; name?: string }) => ({ id, name, kind });
  return { ...paths, kind, activeAppearanceId, activeShellId,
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
    return { readme: documentation.readme, packages: documentation.packages, desktopVersion: documentation.desktopVersion,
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
  if (payload.checkOnly === true) return { status: 'valid', kind, id: profile.id, name: profile.name };
  if (!onProposal) throw new Error('appearance_desktop_not_ready');
  onProposal(profile);
  return {
    status: 'proposed',
    kind,
    id: profile.id,
    name: profile.name,
    message: 'Sent for user preview and explicit application. Files remain a draft.',
  };
}
export function useAppearance() {
  const { user } = useAuth(),
    client = useQueryClient();
  const key = ['appearance'] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchAppearance(user?.ui_settings?.appearance, Boolean(user)),
    staleTime: 60_000,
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
      const scope = JSON.stringify([api.API_BASE, user?.id]);
      const snapshot = await updateAppearance(
        command.action === 'save' && command.apply && !command.profile.shell && shellActive
          ? { ...command, keepShell: true } : command,
      );
      if (user?.id && localDraftOf && command.action === 'save' && command.apply && !command.libraryUpdate) {
        // Publish the new profile to the renderer only after its permissions are ready.
        await carryDraftPermissions(scope, localDraftOf, command.profile).catch(() => {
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
    manage: async (action: string, payload: Record<string, unknown> = {}) => {
      const result = await localAppearance(action, payload);
      await client.invalidateQueries({ queryKey: key });
      return result;
    },
    previewDraft: previewLocalDraft,
    saveDraft: async (profile: AppearanceProfile) => {
      await localAppearance('write-draft', { profile });
      await client.invalidateQueries({ queryKey: key });
    },
  };
}
