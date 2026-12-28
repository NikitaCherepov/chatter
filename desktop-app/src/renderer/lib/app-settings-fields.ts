import { SUPPORTED_LANGUAGES, getDetectedSystemLanguage, getLanguageDisplayName } from '../i18n';
import { ANIMATION_OPTIONS, type AnimationField } from './animation-preferences';
import type { SettingValue, ThemeSettingField } from '../../main/settings-shell-types';
import { WALLPAPER_FPS, ZOOM_MAX_PCT, ZOOM_MIN_PCT, ZOOM_STEP_PCT } from './app-settings';

type Translate = (key: string, ...args: [] | [options: Record<string, unknown>]) => string;
export const APP_SETTING_KEYS: Record<string, string> = {
  language: 'settings.app.interfaceLanguage', theme: 'settings.app.theme', lightFrom: 'settings.app.themeLightFrom', darkFrom: 'settings.app.themeDarkFrom',
  zoom: 'settings.app.zoom',
  wallpaperFps: 'desktopWallpaper.fps', pauseWallpaperFullscreen: 'desktopWallpaper.pauseFullscreen',
  modalAnimation: 'settings.app.animations.modal', sendAnimation: 'settings.app.animations.send',
  renderPerf: 'settings.app.layout.history', showFps: 'settings.app.showFps', showTokens: 'settings.app.showTokens', diceRoll: 'settings.app.diceMode',
  themeEffectsEnabled:'themeEffects.enabled',themeEffectIntensity:'themeEffects.intensity',themeSoundEnabled:'themeEffects.soundEnabled',themeMusicEnabled:'themeEffects.musicEnabled',themeSoundVolume:'themeEffects.soundVolume',themeMusicVolume:'themeEffects.musicVolume',
};
export function wallpaperFpsOptions(t: Translate) {
  return WALLPAPER_FPS.map(value => ({ value, label: value === '0' ? t('desktopWallpaper.unlimited') : value + ' FPS' }));
}
export function animationOptions(field: AnimationField, t: Translate) {
  const key = APP_SETTING_KEYS[field];
  return ANIMATION_OPTIONS[field].map(value => ({ value, label: t(key + (value === 'standard' ? 'Standard' : 'Effect')) }));
}

export function appSettingsFields(draft: Record<string, SettingValue>, saved: Record<string, SettingValue>, t: Translate): ThemeSettingField[] {
  if (!Object.keys(saved).length) return [];
  const options: Record<string, { value: string; label: string }[]> = {
    language: [{ value: 'system', label: t('settings.language.systemWithLanguage', { language: getLanguageDisplayName(getDetectedSystemLanguage()) }) },
      ...SUPPORTED_LANGUAGES.map(value => ({ value, label: getLanguageDisplayName(value) }))],
    theme: ['system', 'light', 'dark', 'schedule'].map(value => ({ value, label: t('settings.app.theme' + value[0].toUpperCase() + value.slice(1)) })),
    wallpaperFps: wallpaperFpsOptions(t),
    modalAnimation: animationOptions('modalAnimation', t),
    sendAnimation: animationOptions('sendAnimation', t),
    renderPerf: ['low', 'medium', 'high', 'ultra'].map(value => ({ value, label: t('settings.app.renderPerf' + value[0].toUpperCase() + value.slice(1)) })),
  };
  return Object.entries(APP_SETTING_KEYS).map(([id, key]) => {
    const effectNumber=['themeEffectIntensity','themeSoundVolume','themeMusicVolume'].includes(id);
    const type = options[id] ? 'select' : id === 'zoom'||effectNumber ? 'number' : id.endsWith('From') ? 'time' : 'toggle';
    const value = draft[id], numeric = typeof value === 'string' && value.trim() ? Number(value) : value;
    const valid = type === 'select' ? options[id].some(option => option.value === value)
      : type === 'number' ? typeof numeric === 'number' && Number.isFinite(numeric) && (effectNumber?numeric>=0&&numeric<=1:numeric >= ZOOM_MIN_PCT && numeric <= ZOOM_MAX_PCT && (numeric === saved[id] || numeric % ZOOM_STEP_PCT === 0))
      : type === 'time' ? typeof value === 'string' && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value) : typeof value === 'boolean';
    const helpKey = id.endsWith('From') ? 'settings.app.themeScheduleHelp' : id === 'renderPerf' ? 'settings.app.layout.renderHelp'
      : id === 'showFps' ? 'settings.app.showFpsHelp' : id === 'showTokens' ? 'settings.app.layout.tokensHelp' : id === 'diceRoll' ? 'settings.app.diceHelp' : null;
    return { id, groupId: id in ANIMATION_OPTIONS ? 'animations' : ['renderPerf', 'showFps', 'showTokens', 'diceRoll'].includes(id) ? 'chat' : 'appearance', type, label: t(key),
      help: helpKey ? t(helpKey) : '', value, savedValue: saved[id], dirty: (type === 'number' && valid ? numeric : value) !== saved[id], error: valid ? null : t('themeSettings.invalid', { field: t(key) }),
      visible: !id.endsWith('From') || draft.theme === 'schedule', ...(options[id] ? { options: options[id] } : {}),
      ...(id === 'zoom' ? { min: ZOOM_MIN_PCT, max: ZOOM_MAX_PCT, step: ZOOM_STEP_PCT } : effectNumber ? {min:0,max:1,step:.05} : {}) };

  });
}
