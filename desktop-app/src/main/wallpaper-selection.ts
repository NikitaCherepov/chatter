export type WallpaperSelection = {
  wallpaperId?: string | null;
  wallpaperMode?: 'mirror' | 'span' | 'separate';
  wallpaperScreens?: Record<string, string | null>;
};

// The common choice still applies on displays without an explicit assignment.
export function usesWallpaper(state: WallpaperSelection | undefined, id: string) {
  return state?.wallpaperId === id || (state?.wallpaperMode === 'separate' &&
    Object.values(state.wallpaperScreens ?? {}).includes(id));
}
