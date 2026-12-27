import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { localAppearance, type useAppearance } from './appearance-service';

/** Both wallpaper selection and permission controls need the actual named exports, including re-exports. */
export function useDesktopWallpaperSources({ data, workspace }: ReturnType<typeof useAppearance>) {
  const candidates = useMemo(() => {
    const directories = new Map(workspace?.profiles.map(p => [p.id, p.directory]));
    return (data?.profiles ?? [])
      .filter(p => !p.wallpaper && !p.shell && p.effectSource && /DesktopWallpaper|export\s*\*/.test(p.effectSource))
      .map(profile => ({ profile, directory: directories.get(profile.id) }));
  }, [data?.profiles, workspace?.profiles]);
  return useQuery({
    queryKey: ['desktop-wallpapers', workspace?.directory, candidates.map(item => item.directory)],
    enabled: !!data && window.electronAPI?.platform === 'win32',
    staleTime: Infinity,
    networkMode: 'always',
    queryFn: async ({ signal }) => {
      const ids: string[] = [];
      for (const { profile } of candidates) {
        signal.throwIfAborted();
        try {
          const result = await localAppearance('effect-layers', { source: profile.effectSource, files: profile.effectFiles });
          if (result.includes('DesktopWallpaper')) ids.push(profile.id);
        } catch { /* An invalid theme must not hide valid wallpapers. */ }
      }
      return ids;
    },
  });
}
