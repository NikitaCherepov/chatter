import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { AppearanceProfile } from '../../main/appearance-schema';
import type { InteractiveStatus } from '../../main/interactive-types';
import { thumbnailDemoState } from '../../main/theme-thumbnail-demo';
import { thumbnailPreviewInput, type ThemeThumbnailMode } from '../../main/theme-thumbnail-input';

// Drafts may share the saved profile's id and revision while their source differs.
// React Query shares the same profile instance between the gallery and its cards.
const profileKeys = new WeakMap<AppearanceProfile, number>();
let sequence = 0;
function coverKey(profile: AppearanceProfile, mode: ThemeThumbnailMode) {
  let key = profileKeys.get(profile);
  if (key === undefined) {
    key = ++sequence;
    profileKeys.set(profile, key);
  }
  return ['theme-cover', key, mode] as const;
}

async function lookup(profile: AppearanceProfile, mode: ThemeThumbnailMode): Promise<{ key: string; image: string | null }> {
  return window.electronAPI.localAppearance({ action: 'read-thumbnail', profile, mode });
}

let captureSlot: Promise<void> = Promise.resolve();
function enqueueCapture(profile: AppearanceProfile, mode: ThemeThumbnailMode, key: string, signal: AbortSignal) {
  const result = captureSlot.then(() => {
    signal.throwIfAborted();
    return capture(profile, mode, key);
  });
  captureSlot = result.then(() => {}, () => {});
  return result;
}

export function coverOptions(profile: AppearanceProfile, mode: ThemeThumbnailMode, refresh = false) {
  return queryOptions({
    queryKey: coverKey(profile, mode),
    networkMode: 'always',
    staleTime: refresh ? 0 : Infinity,
    gcTime: 30 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const { key, image } = await lookup(profile, mode);
      return image && !refresh ? image : enqueueCapture(profile, mode, key, signal);
    },
  });
}

export async function warmThemeCovers(client: QueryClient, profiles: AppearanceProfile[], mode: ThemeThumbnailMode, signal: AbortSignal) {
  const missing: { profile: AppearanceProfile; key: string }[] = [];
  const needsCover = (profile: AppearanceProfile) => {
    const state = client.getQueryState(coverKey(profile, mode));
    return !state?.data && state?.fetchStatus !== 'fetching';
  };
  // Warm disk hits before creating any background renderers. Mounted cards
  // can independently read or capture while this scan is in progress.
  for (let i = 0; i < profiles.length && !signal.aborted; i += 4) {
    await Promise.allSettled(profiles.slice(i, i + 4).map(async profile => {
      if (!needsCover(profile)) return;
      const { key, image } = await lookup(profile, mode);
      if (signal.aborted || !needsCover(profile)) return;
      if (image) client.setQueryData(coverKey(profile, mode), image);
      else missing.push({ profile, key });
    }));
  }
  // Submit just one background capture at a time so visible requests can go next.
  for (const { profile, key } of missing) {
    if (signal.aborted) return;
    if (!needsCover(profile)) continue;
    await client.prefetchQuery({
      ...coverOptions(profile, mode),
      queryFn: ({ signal: querySignal }) => enqueueCapture(profile, mode, key, querySignal),
    });
  }
}

async function capture(profile: AppearanceProfile, mode: ThemeThumbnailMode, key: string): Promise<string> {
  const api = window.electronAPI;
  let id: string | undefined;
  let settle: (status: InteractiveStatus) => void = () => {};
  const initial = new Map<string, InteractiveStatus>();
  const unsubscribe = api.onInteractiveStatus(status => {
    if (!id) initial.set(status.id, status);
    else if (status.id === id) settle(status);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    id = await api.interactiveCreate({ ...thumbnailPreviewInput(profile, mode), thumbnailKey: key });
    const ready = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(Error('Theme thumbnail timed out')), 15000);
      settle = status => {
        if (status.phase === 'ready') resolve();
        else if (status.phase === 'stopped' || status.phase === 'failed') reject(Error(status.detail || 'Theme thumbnail unavailable'));
      };
      const first = initial.get(id!);
      if (first) settle(first);
    });
    await Promise.all([ready, api.appearanceShellState(id, thumbnailDemoState(profile,mode))]);
    const captured = await api.localAppearance({ action: 'capture-thumbnail', profile, mode, previewId: id });
    if (!captured) throw Error('Theme thumbnail unavailable');
    return captured;
  } finally {
    clearTimeout(timer);
    unsubscribe();
    if (id) await api.interactiveStop(id);
  }
}
