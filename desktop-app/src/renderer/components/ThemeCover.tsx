import { modeBackground } from '../lib/appearance-schema';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { coverOptions, savedCoverOptions } from '../lib/theme-thumbnail';
import { useTranslation } from 'react-i18next';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { getResolvedTheme, THEME_CHANGE_EVENT } from '../lib/theme';
import s from './ThemeCover.module.scss';

const subscribeMode = (listener: () => void) => {
  window.addEventListener(THEME_CHANGE_EVENT, listener);
  return () => window.removeEventListener(THEME_CHANGE_EVENT, listener);
};

function canLoadCovers() {
  return !!window.electronAPI?.interactiveCreate && !!window.electronAPI?.localAppearance;
}

export function SavedCover({ profile, children }: CoverProps) {
  const mode = useSyncExternalStore(subscribeMode, getResolvedTheme);
  const { data } = useQuery({ ...savedCoverOptions(profile, mode), enabled: canLoadCovers() });
  return data ? <img src={data} alt="" decoding="async" /> : <>{children}</>;
}

type CoverProps = { profile: AppearanceProfile; children: ReactNode };
export function ThemeCover(props: CoverProps) {
  if (!canLoadCovers()) return <div className={s.cover}>{props.children}</div>;
  return <CachedCover {...props} />;
}

function CachedCover({ profile, children }: CoverProps) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(false);
  const mode = useSyncExternalStore(subscribeMode, getResolvedTheme);
  const client = useQueryClient();
  const [unavailable, setUnavailable] = useState('');
  const bg = modeBackground(profile, mode);
  const video = !profile.wallpaper && bg.type === 'video' && unavailable !== bg.image;
  // Use an already cached image on the first render. Only new reads need visibility.
  const { data: image, isFetching, isError } = useQuery({ ...coverOptions(profile, mode), enabled: nearby && !video });
  useEffect(() => {
    if (!root.current) return;
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), { rootMargin: '320px 0px' });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  if (video) return <div ref={root} className={s.cover}>
    {nearby && <video src={bg.image} muted playsInline preload="metadata" disablePictureInPicture
      style={{ objectPosition: bg.position }} aria-label={t('appearance.coverAlt', { name: profile.name })}
      onError={() => setUnavailable(bg.image)} />}
  </div>;
  return <div ref={root} className={s.cover}>
    {image ? <img src={image} alt={t('appearance.coverAlt', { name: profile.name })} decoding="async" />
      : nearby && children}
    <button className={s.refresh} type="button" disabled={isFetching}
      title={t(isError ? 'appearance.coverRetry' : 'appearance.coverRefresh')}
      aria-label={t(isError ? 'appearance.coverRetry' : 'appearance.coverRefresh')}
      onClick={() => { void client.prefetchQuery(coverOptions(profile, mode, true)); }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 5v5h-5M20 10a8 8 0 1 0 0 5" />
      </svg>
    </button>
  </div>;
}
