import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { getResolvedTheme, THEME_CHANGE_EVENT, type ResolvedTheme } from '../lib/theme';
import s from './ThemeCover.module.scss';

// Each capture creates a renderer. Let visible cards share one capture slot.
let captureQueue: Promise<void> = Promise.resolve();
const images = new WeakMap<AppearanceProfile, Partial<Record<ResolvedTheme, string>>>();
const subscribeMode = (listener: () => void) => {
  window.addEventListener(THEME_CHANGE_EVENT, listener);
  return () => window.removeEventListener(THEME_CHANGE_EVENT, listener);
};

export function ThemeCover({ profile, children }: { profile: AppearanceProfile; children: ReactNode }) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const requestedRefresh = useRef(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const mode = useSyncExternalStore(subscribeMode, getResolvedTheme);
  const image = images.get(profile)?.[mode];
  const available = !!window.electronAPI?.interactiveCreate && !!window.electronAPI?.localAppearance;

  useEffect(() => {
    const element = root.current;
    if (!element || !available) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, [available]);

  useEffect(() => {
    if (!available || !visible) return;
    let active = true;
    const force = refresh !== requestedRefresh.current;
    setFailed(false);
    if (!force && images.get(profile)?.[mode]) {
      setBusy(false);
      return;
    }
    setBusy(true);
    const load = async () => {
      if (!active) return;
      requestedRefresh.current = refresh;
      try {
        if (force || !images.get(profile)?.[mode]) {
          const { loadThemeThumbnail } = await import('../lib/theme-thumbnail');
          if (!active) return;
          const thumbnail = await loadThemeThumbnail(profile, mode, force);
          const cached = images.get(profile) ?? {};
          cached[mode] = thumbnail;
          images.set(profile, cached);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setBusy(false);
      }
    };
    captureQueue = captureQueue.then(load, load);
    return () => { active = false; };
  }, [available, profile, mode, visible, refresh]);

  return <div ref={root} className={s.cover}>
    {image ? <img src={image} alt={t('appearance.coverAlt', { name: profile.name })} decoding="async" />
      : (visible || !available) && children}
    {available && <button className={s.refresh} type="button" disabled={busy}
      title={t(failed ? 'appearance.coverRetry' : 'appearance.coverRefresh')}
      aria-label={t(failed ? 'appearance.coverRetry' : 'appearance.coverRefresh')}
      onClick={() => setRefresh(n => n + 1)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 5v5h-5M20 10a8 8 0 1 0 0 5" />
      </svg>
    </button>}
  </div>;
}
