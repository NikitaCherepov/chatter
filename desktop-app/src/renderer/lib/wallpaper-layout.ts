import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AppearanceWorkspace } from '../../main/local-appearance';

export type Monitor = {
  display_id: string; name: string; primary: boolean; scale_factor: number;
  bounds: { x: number; y: number; width: number; height: number };
  pixel_size: { width: number; height: number };
};
export type WallpaperMode = NonNullable<AppearanceWorkspace['wallpaperMode']>;
const empty: Monitor[] = [];

export function useMonitors(enabled: boolean) {
  const { data, refetch } = useQuery({
    queryKey: ['desktop-monitors'], enabled: enabled && !!window.electronAPI?.listMonitors,
    queryFn: async () => (await window.electronAPI.listMonitors()).displays,
  });
  useEffect(() => {
    if (enabled) return window.electronAPI?.onMonitorsChanged?.(() => void refetch());
  }, [enabled, refetch]);
  return data ?? empty;
}

export function wallpaperFor(workspace?: AppearanceWorkspace, displayId?: string) {
  const value = displayId && workspace?.wallpaperMode === 'separate' ? workspace.wallpaperScreens?.[displayId] : undefined;
  return value === undefined ? workspace?.wallpaperId : value === '' ? undefined : value;
}

export function union(rects: Monitor['bounds'][]) {
  const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
  return { x, y, width: Math.max(...rects.map(r => r.x + r.width)) - x,
    height: Math.max(...rects.map(r => r.y + r.height)) - y };
}
