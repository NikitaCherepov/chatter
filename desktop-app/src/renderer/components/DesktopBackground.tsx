import { useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { holdWallpaperFrame } from '../lib/wallpaper-frame';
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
  const client = useMemo(() => ({ controllerToken: 'effect:' + crypto.randomUUID(), setScreens() {} }), []);
  return <DesktopLayer client={client} desktop layers={wallpaper}>{() =>
    <MediaDisplay key={profile.background.image} profile={profile} />}</DesktopLayer>;
}

function MediaDisplay({ profile }: { profile: AppearanceProfile }) {
  const { t } = useTranslation();
  const desktop = useContext(DesktopContext)!;
  const paused = useSyncExternalStore(desktop.subscribe, desktop.wallpaperPaused);
  const video = useRef<HTMLVideoElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const { image, position, type } = profile.background;
  useLayoutEffect(() => {
    // A paused video already holds its exact decoded frame, including on seek.
    if (video.current) {
      if (paused) video.current.pause();
      else void video.current.play().catch(() => {});
      return;
    }
    const img = picture.current;
    if (!paused || !img) return;
    let release: (() => void) | undefined;
    const hold = () => { release = holdWallpaperFrame(img); };
    if (img.complete) hold();
    else img.addEventListener('load', hold, { once: true });
    return () => { img.removeEventListener('load', hold); release?.(); };
  }, [paused, type, position]);
  const props = {
    src: image, style: { display: 'block', width: '100%', height: '100%', objectFit: 'cover' as const, objectPosition: position },
    onError: () => toast.error(t('desktopWallpaper.mediaError'), { id: 'desktop-media' }),
  };
  return type === 'video'
    ? <video ref={video} {...props} muted preload="auto" loop playsInline disablePictureInPicture />
    : <img ref={picture} {...props} alt="" />;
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
