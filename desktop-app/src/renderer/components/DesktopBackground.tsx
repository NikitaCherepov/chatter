import { useContext, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { useAppearance } from '../lib/appearance-service';
import { APPEARANCE_STYLE_EVENT, getAppearancePreview, visibleAppearance } from '../lib/appearance-runtime';
import { readThemeEffectsPreferences, subscribeThemeEffects } from '../lib/theme-effects-preferences';
import { getResolvedTheme } from '../lib/theme';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { DesktopContext, DesktopLayer } from './DesktopLayer';
import { getPauseWallpaperFullscreen, subscribeAppSettings } from '../lib/app-settings';
import { WallpaperChoice } from './EffectDisplays';
import { NativeEffectLayer } from './NativeEffectLayer';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

const wallpaper = ['DesktopWallpaper'];
function subscribe(listener: () => void) {
  window.addEventListener(APPEARANCE_STYLE_EVENT, listener);
  return () => window.removeEventListener(APPEARANCE_STYLE_EVENT, listener);
}

function MediaBackground({ profile }: { profile: AppearanceProfile }) {
  const { t } = useTranslation();
  const client = useMemo(() => ({ controllerToken: 'effect:' + crypto.randomUUID(), setScreens() {} }), []);
  const { image, position, type } = profile.background;
  const props = {
    src: image, style: { display: 'block', width: '100%', height: '100%', objectFit: 'cover' as const, objectPosition: position },
    onError: () => toast.error(t('desktopWallpaper.mediaError'), { id: 'desktop-media' }),
  };
  return <DesktopLayer client={client} desktop layers={wallpaper}>{() => type === 'video'
    ? <video key={image} {...props} muted autoPlay loop playsInline disablePictureInPicture />
    : <img {...props} alt="" />}</DesktopLayer>;
}

export function DesktopBackground({ scope, shell, children }: { scope: string | null; shell: boolean; children: ReactNode }) {
  const { data, workspace } = useAppearance();
  const id = scope && window.electronAPI?.platform === 'win32' ? workspace?.wallpaperId : null;
  const selected = id && data?.profiles.find(p => p.id === id);
  const theme = useSyncExternalStore(subscribe, visibleAppearance);
  const preview = useSyncExternalStore(subscribe, getAppearancePreview);
  const mode = useSyncExternalStore(subscribe, getResolvedTheme);
  const prefs = useSyncExternalStore(subscribeThemeEffects, readThemeEffectsPreferences);
  const desktop = useContext(DesktopContext);
  const pause = useSyncExternalStore(subscribeAppSettings, getPauseWallpaperFullscreen);
  useLayoutEffect(() => { desktop?.setPauseWallpaperFullscreen(pause); }, [desktop, pause]);
  // When the selected wallpaper also belongs to the running theme, use its
  // controller once. Standalone playback never activates the rest of the theme.
  const shared = !preview && !shell && prefs.effectsEnabled && prefs.intensity && theme?.id === id;
  const session = useMemo(() => scope && !shared ? { scope } : undefined, [scope, shared, selected]);
  return <WallpaperChoice.Provider value={id}>
    {children}
    {session && selected && (selected.effectSource
      ? <NativeEffectLayer key={selected.id} profile={selected} mode={mode} overlay="WindowOverlay" wallpaperScope={session} />
      : selected.wallpaper && <MediaBackground profile={selected} />)}
  </WallpaperChoice.Provider>;
}
