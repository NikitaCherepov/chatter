import { useTranslation } from 'react-i18next';
import { union, type Monitor, type WallpaperMode } from '../lib/wallpaper-layout';
import s from './MonitorLayout.module.scss';

export function MonitorLayout({ screens, current, mode, select, change }: {
  screens: Monitor[]; current?: Monitor; mode: WallpaperMode;
  select: (id: string) => void; change: (mode: WallpaperMode) => void;
}) {
  const { t } = useTranslation();
  if (!current || (screens.length < 2 && mode === 'mirror')) return null;
  const area = union(screens.map(d => d.bounds));
  const separate = mode === 'separate';
  return <section className={s.monitors} data-monitor-layout>
    <div className={s.modes}>
      {(['mirror','separate','span'] as const).map(key =>
        <button type="button" key={key} data-placement={key} aria-pressed={mode === key}
          onClick={() => change(key)}>{t('desktopWallpaper.' + key)}</button>)}
    </div>
    <div className={s.map} style={{ aspectRatio: area.width / area.height, maxWidth: 112 * area.width / area.height }}>
      {screens.map(({ display_id, bounds, pixel_size, name }, index) =>
        <button type="button" key={display_id} data-display={display_id}
          aria-pressed={!separate || display_id === current.display_id}
          title={name + ' · ' + pixel_size.width + ' × ' + pixel_size.height}
          onClick={() => { select(display_id); if (!separate) change('separate'); }}
          style={{ left: (bounds.x - area.x) / area.width * 100 + '%', top: (bounds.y - area.y) / area.height * 100 + '%',
            width: bounds.width / area.width * 100 + '%', height: bounds.height / area.height * 100 + '%' }}>
          {index + 1}
        </button>)}
    </div>
    <div>{separate ? (screens.indexOf(current) + 1) + ' · ' + current.name + ' · ' + current.pixel_size.width + ' × ' + current.pixel_size.height + ' · ' + Math.round(current.scale_factor * 100) + '%'
      : t(mode === 'span' ? 'desktopWallpaper.spanHelp' : 'desktopWallpaper.mirrorHelp')}</div>
  </section>;
}
