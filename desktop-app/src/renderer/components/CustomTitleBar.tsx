import { effectSummary } from '../lib/effect-metrics';
import { APPEARANCE_STYLE_EVENT } from '../lib/appearance-runtime';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { APP_SETTINGS_CHANGED, getShowFps } from '../lib/app-settings';
import { THEME_CHANGE_EVENT } from '../lib/theme';
import s from './CustomTitleBar.module.scss';

export function CustomTitleBar() {
  const electronAPI = window.electronAPI;
  const titleBarRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    if (!electronAPI?.setTitleBarOverlay) return;

    const syncColors = () => {
      const rootStyles = getComputedStyle(titleBarRef.current ?? document.documentElement);
      const color = rootStyles.getPropertyValue('--bg-secondary').trim();
      const symbolColor = rootStyles.getPropertyValue('--text-secondary').trim();

      void electronAPI.setTitleBarOverlay({ color, symbolColor });
    };

    syncColors();
    window.addEventListener(THEME_CHANGE_EVENT, syncColors);
    window.addEventListener(APPEARANCE_STYLE_EVENT, syncColors);
    return () => {window.removeEventListener(THEME_CHANGE_EVENT, syncColors);window.removeEventListener(APPEARANCE_STYLE_EVENT, syncColors);};
  }, [electronAPI]);

  if (!electronAPI) return null;

  return (
    <header ref={titleBarRef} className={s.titleBar} aria-label="Chatter">
      <div className={s.safeArea}>
        <span className={s.logo} aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 28 28" fill="none">
            <rect width="28" height="28" rx="7" fill="currentColor" />
            <path
              d="M8 14L12 18L20 10"
              stroke="var(--accent-contrast)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className={s.title}>Chatter</span>
        <div id="workspace-menu" />
        <FpsCounter />
      </div>
    </header>
  );
}

function FpsCounter() {
  const [enabled, setEnabled] = useState(getShowFps);
  const [details, setDetails] = useState('');
  const [fps, setFps] = useState<number | null>(null);
  useEffect(() => {
    const refresh = () => setEnabled(getShowFps());
    window.addEventListener(APP_SETTINGS_CHANGED, refresh);
    return () => window.removeEventListener(APP_SETTINGS_CHANGED, refresh);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let frame = 0, frames = 0, start = 0;
    const sample = (now: number) => {
      if (!start) start = now;
      else frames++;
      if (now - start >= 500) {
        setDetails(effectSummary());
        setFps(Math.round(frames * 1000 / (now - start)));
        start = now;
        frames = 0;
      }
      frame = requestAnimationFrame(sample);
    };
    const reset = () => {
      cancelAnimationFrame(frame);
      frames = start = 0;
      setFps(null);
      if (!document.hidden) frame = requestAnimationFrame(sample);
    };
    reset();
    document.addEventListener('visibilitychange', reset);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', reset);
    };
  }, [enabled]);

  return enabled ? <span title={details} className={s.fps}>{fps ?? '—'} FPS</span> : null;
}
