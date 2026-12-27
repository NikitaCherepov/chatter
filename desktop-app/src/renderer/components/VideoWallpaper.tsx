import { modeBackground } from '../lib/appearance-schema';
import { getResolvedTheme } from '../lib/theme';
import { WallpaperEffects } from './WallpaperEffects';
import { NativeEffectLayer } from './NativeEffectLayer';
import type { EffectOverlay } from '../lib/native-effect-scene';
import { WidgetEffects } from '../lib/widget-effects';
import { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { APPEARANCE_STYLE_EVENT, visibleAppearance } from '../lib/appearance-runtime';
import type { AppearanceProfile } from '../lib/appearance-schema';
import s from './VideoWallpaper.module.scss';

function subscribe(listener: () => void) {
  window.addEventListener(APPEARANCE_STYLE_EVENT, listener);
  return () => window.removeEventListener(APPEARANCE_STYLE_EVENT, listener);
}
export function ChatVideoWallpaper({ overlay, chatId, widgetsOnly }: { overlay?: EffectOverlay; chatId?: number; widgetsOnly?: boolean } = {}) {
  const appearance = useSyncExternalStore(subscribe, visibleAppearance);
  const mode = useSyncExternalStore(subscribe, getResolvedTheme);
  const widgets = useContext(WidgetEffects);
  const profile = widgets[0]?.preview ? undefined : appearance;
  const bg = profile && !overlay && modeBackground(profile, mode);
  return <>
    {bg && bg.type === 'video' && <VideoWallpaper value={bg} />}
    {profile && !overlay && !!profile.effects?.length && <WallpaperEffects profile={profile} mode={mode} />}
    {!widgetsOnly && profile?.effectSource && <NativeEffectLayer profile={profile} mode={mode} overlay={overlay} chatId={chatId} />}
    {widgets.map(widget => <NativeEffectLayer key={widget.instanceId} widget={widget}
      profile={widget.profile} mode={widget.mode ?? mode} overlay={overlay} chatId={chatId} />)}
  </>;
}

export function VideoWallpaper({ value, overlay, onError }: {
  value: AppearanceProfile['background']; overlay?: string; onError?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let visible = false, windowVisible = true;
    const update = () => {
      if (visible && windowVisible && !document.hidden) void video.play().catch(() => {});
      else video.pause();
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer.observe(video);
    const unsubscribe = window.electronAPI?.onWindowVisibility?.(value => {
      windowVisible = value;
      update();
    });
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      unsubscribe?.();
      document.removeEventListener('visibilitychange', update);
      video.pause();
    };
  }, [value.image]);
  return <div className={s.wallpaper} data-video-wallpaper aria-hidden="true">
    <video ref={ref} muted playsInline loop disablePictureInPicture preload="none" src={value.image}
      style={{ objectPosition: value.position }} onError={onError} />
    {overlay && <div style={{ backgroundImage: overlay }} />}
  </div>;
}
