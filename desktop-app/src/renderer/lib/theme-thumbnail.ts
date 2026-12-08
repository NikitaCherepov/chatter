import type { AppearanceProfile } from '../../main/appearance-schema';
import type { InteractiveStatus } from '../../main/interactive-types';
import { thumbnailDemoState } from '../../main/theme-thumbnail-demo';
import { thumbnailPreviewInput, type ThemeThumbnailMode } from '../../main/theme-thumbnail-input';

export async function loadThemeThumbnail(profile: AppearanceProfile, mode: ThemeThumbnailMode, refresh = false): Promise<string> {
  const api = window.electronAPI;
  const { key, image } = await api.localAppearance({ action: 'read-thumbnail', profile, mode });
  if (image && !refresh) return image;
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
