import { useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { holdWallpaperFrame } from '../lib/wallpaper-frame';
import { useAppearance } from '../lib/appearance-service';
import { APPEARANCE_STYLE_EVENT, getAppearancePreview, visibleAppearance } from '../lib/appearance-runtime';
import { readThemeEffectsPreferences, subscribeThemeEffects } from '../lib/theme-effects-preferences';
import { getResolvedTheme } from '../lib/theme';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { DesktopContext, DesktopLayer } from './DesktopLayer';
import { parseVisibility } from '../../main/desktop-visibility';
import { getDesktopVisibility, getPauseWallpaperFullscreen, subscribeAppSettings } from '../lib/app-settings';
import { useMonitors, wallpaperFor } from '../lib/wallpaper-layout';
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
  const choice = useContext(WallpaperChoice);
  const monitors = useMemo(() => choice.screens && [...choice.screens].filter(([,id]) => id === profile.id).map(([key]) => key), [choice.screens, profile.id]);
  return <DesktopLayer monitors={monitors} span={choice.span} client={client} desktop layers={wallpaper}>{() =>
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
  const separate = !!scope && workspace?.wallpaperMode === 'separate' && window.electronAPI?.platform === 'win32';
  const monitors = useMonitors(separate);
  const choice = useMemo(() => ({ id, span: workspace?.wallpaperMode === 'span',
    screens: separate ? new Map(monitors.map(d => [Number(d.display_id), wallpaperFor(workspace, d.display_id)])) : undefined,
  }), [workspace, id, separate, monitors]);
  const ids = new Set(choice.screens ? choice.screens.values() : [id]);
  const theme = useSyncExternalStore(subscribe, visibleAppearance);
  const preview = useSyncExternalStore(subscribe, getAppearancePreview);
  const mode = useSyncExternalStore(subscribe, getResolvedTheme);
  const prefs = useSyncExternalStore(subscribeThemeEffects, readThemeEffectsPreferences);
  const desktop = useContext(DesktopContext);
  const visibility = useSyncExternalStore(subscribeAppSettings, getDesktopVisibility);
  useLayoutEffect(() => {
    if (desktop && window.electronAPI?.platform === 'win32') window.electronAPI.effectVisibility?.(parseVisibility(visibility));
  }, [desktop, visibility]);
  const pause = useSyncExternalStore(subscribeAppSettings, getPauseWallpaperFullscreen);
  useLayoutEffect(() => { desktop?.setPauseWallpaperFullscreen(pause); }, [desktop, pause]);
  // When the selected wallpaper also belongs to the running theme, use its
  // controller once. Standalone playback never activates the rest of the theme.
  const shared = !preview && !shell && prefs.effectsEnabled && prefs.intensity ? theme?.id : null;
  return <WallpaperChoice.Provider value={choice}>
    {children}
    {scope && data?.profiles.filter(p => ids.has(p.id) && p.id !== shared).map(profile =>
      <SelectedWallpaper key={profile.id} profile={profile} mode={mode} scope={scope} />)}
  </WallpaperChoice.Provider>;
}

function SelectedWallpaper({ profile, mode, scope }: { profile: AppearanceProfile; mode: 'light' | 'dark'; scope: string }) {
  const session = useMemo(() => ({ scope }), [scope, profile]);
  return profile.effectSource
    ? <NativeEffectLayer profile={profile} mode={mode} overlay="WindowOverlay" wallpaperScope={session} />
    : profile.wallpaper && <MediaBackground profile={profile} />;
}
