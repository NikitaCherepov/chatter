import { modeBackground } from '../lib/appearance-schema';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { coverOptions, warmThemeCovers } from '../lib/theme-thumbnail';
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

export function useWarmThemeCovers(profiles: AppearanceProfile[], standard?: AppearanceProfile) {
  const client = useQueryClient();
  const mode = useSyncExternalStore(subscribeMode, getResolvedTheme);
  useEffect(() => {
    if (!canLoadCovers()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void warmThemeCovers(client, standard ? [standard, ...profiles] : profiles, mode, controller.signal);
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [client, profiles, standard, mode]);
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
  const query = useQuery({ ...coverOptions(profile, mode), enabled: nearby });
  useEffect(() => {
    if (!root.current) return;
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), { rootMargin: '320px 0px' });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const image = nearby && query.data;
  const [unavailable, setUnavailable] = useState('');
  const bg = modeBackground(profile, mode);
  if (bg.type === 'video' && unavailable !== bg.image) return <div ref={root} className={s.cover}>
    {nearby && <video src={bg.image} muted playsInline preload="metadata" disablePictureInPicture
      style={{ objectPosition: bg.position }} aria-label={t('appearance.coverAlt', { name: profile.name })}
      onError={() => setUnavailable(bg.image)} />}
  </div>;
  return <div ref={root} className={s.cover}>
    {image ? <img src={image} alt={t('appearance.coverAlt', { name: profile.name })} decoding="async" />
      : nearby && children}
    <button className={s.refresh} type="button" disabled={query.isFetching}
      title={t(query.isError ? 'appearance.coverRetry' : 'appearance.coverRefresh')}
      aria-label={t(query.isError ? 'appearance.coverRetry' : 'appearance.coverRefresh')}
      onClick={() => { void client.prefetchQuery(coverOptions(profile, mode, true)); }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 5v5h-5M20 10a8 8 0 1 0 0 5" />
      </svg>
    </button>
  </div>;
}
