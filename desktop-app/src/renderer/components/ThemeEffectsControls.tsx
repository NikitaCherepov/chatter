import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  readThemeEffectsPreferences,
  subscribeThemeEffects,
} from '../lib/theme-effects-preferences';
import { saveAppLocalSetting } from '../lib/app-settings';
import Slider from './Slider';
import rows from './RestrictionsSettings.module.scss';
import switches from './MemoryPopover.module.scss';
import s from './ThemeEffectsControls.module.scss';

const controls = [
  ['themeEffectsEnabled', 'effectsEnabled', 'enabled', 'themeEffectIntensity', 'intensity'],
  ['themeSoundEnabled', 'soundEnabled', 'soundEnabled', 'themeSoundVolume', 'soundVolume'],
  ['themeMusicEnabled', 'musicEnabled', 'musicEnabled', 'themeMusicVolume', 'musicVolume'],
] as const;

export function ThemeEffectsControls({ visualOnly = false }: { visualOnly?: boolean } = {}) {
  const { t } = useTranslation(),
    prefs = useSyncExternalStore(subscribeThemeEffects, readThemeEffectsPreferences);
  return (
    <section className={`${rows.group} ${s.section}`}>
      {!visualOnly && <>
        <h3>{t('themeEffects.title')}</h3>
        <p className={s.help}>{t('themeEffects.help')}</p>
      </>}
      {controls.slice(0, visualOnly ? 1 : controls.length).map(([field, key, label, levelField, levelKey]) => {
        const enabled = prefs[key];
        const percent = Math.round(prefs[levelKey] * 100);
        return <div key={field} className={s.row}>
          <label className={rows.label} htmlFor={field}>{t('themeEffects.' + label)}</label>
          <button id={field} type="button" role="switch" aria-checked={enabled}
            className={`${switches.toggle} ${enabled ? switches.toggleActive : ''}`}
            onClick={() => saveAppLocalSetting(field, !enabled)}>
            <span />
          </button>
          <div className={s.level} data-disabled={!enabled}>
            <Slider mode="numeric" layout="standalone" min={0} max={100} step={1}
              label={t('themeEffects.' + levelKey)} value={percent} disabled={!enabled}
              onChange={value => saveAppLocalSetting(levelField, (value ?? 0) / 100)} />
            <span aria-hidden="true">{percent}%</span>
          </div>
        </div>;
      })}
    </section>
  );
}
