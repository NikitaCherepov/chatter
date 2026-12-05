import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { widgetFont, widgetShellState } from '../lib/widget-shell-state';
import { InteractivePreview } from './InteractivePreview';
import { THEME_CHANGE_EVENT } from '../lib/theme';
import { APPEARANCE_STYLE_EVENT } from '../lib/appearance-runtime';
import s from './WidgetsPanel.module.scss';
export function WidgetSample({
  profile,
  mode,
  onFailure,
}: {
  profile: AppearanceProfile;
  mode: 'standard' | 'header' | 'side';
  onFailure: (detail: string) => void;
}) {
  const node = useRef<HTMLDivElement>(null),
    [palette, setPalette] = useState<Record<string, string>>({}),
    [size, setSize] = useState({ width: 340, height: 220 });
  useEffect(() => {
    const update = () => {
      const css = getComputedStyle(document.documentElement);
      setPalette(
        Object.fromEntries(
          ['--bg-primary', '--text-primary', '--text-muted', '--accent', '--border-light']
            .map((key) => [key, css.getPropertyValue(key)])
            .concat([['--font-ui', widgetFont()]]),
        ),
      );
    };
    update();
    window.addEventListener(THEME_CHANGE_EVENT, update);
    window.addEventListener(APPEARANCE_STYLE_EVENT, update);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, update);
      window.removeEventListener(APPEARANCE_STYLE_EVENT, update);
    };
  }, []);
  useEffect(() => {
    if (!node.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: Math.round(entry.contentRect.width),
        height: Math.round(entry.contentRect.height),
      }),
    );
    observer.observe(node.current);
    return () => observer.disconnect();
  }, []);
  const body = profile.shell;
  const project = useMemo(
    () => (body ? { entry: body.entry, files: body.files, assets: body.assets } : undefined),
    [body],
  );
  const state = useMemo(
    () =>
      widgetShellState(
        'widget-sample:' + profile.id,
        {
          id: 'sample-' + profile.id,
          projectId: profile.id,
          placement: mode === 'header' ? 'top' : mode === 'side' ? 'composer-left' : 'floating',
        },
        size,
        palette,
      ),
    [profile.id, mode, size, palette],
  );
  if (!body) return null;
  return (
    <div ref={node} className={s.sampleFrame} data-mode={mode}>
      <InteractivePreview
        source=""
        language={body.language}
        project={project}
        themeId={'sample-' + profile.id}
        visible
        sample
        appearance={{
          state,
          onAction: () => {},
          onClose: () => {},
          onFailure: (failure) => onFailure(failure.detail ?? failure.reason),
        }}
      />
    </div>
  );
}
