import { useEffect, useRef, useSyncExternalStore } from 'react';
import { APPEARANCE_STYLE_EVENT, visibleAppearance } from '../lib/appearance-runtime';
import type { AppearanceProfile } from '../lib/appearance-schema';
import s from './VideoWallpaper.module.scss';

function subscribe(listener: () => void) {
  window.addEventListener(APPEARANCE_STYLE_EVENT, listener);
  return () => window.removeEventListener(APPEARANCE_STYLE_EVENT, listener);
}
const background = () => visibleAppearance()?.background;

export function ChatVideoWallpaper() {
  const active = useSyncExternalStore(subscribe, background);
  return active?.type === 'video' ? <VideoWallpaper value={active} /> : null;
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
