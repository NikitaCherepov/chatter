import { themedArrival } from './theme-arrival';
import { readThemeEffectsPreferences, subscribeThemeEffects } from './theme-effects-preferences';
import { modeBackground } from './appearance-schema';
import { getResolvedTheme } from './theme';
import { appearanceColors, materialColors } from './appearance-colors';
import {
  DEFAULT_APPEARANCE,
  APPEARANCE_MOTION_PRESETS,
  appearanceMotionValues,
  type AppearanceMotion,
  parseAppearanceProfile,
  type AppearanceProfile,
  type AppearanceSettings,
} from './appearance-schema';
export const APPEARANCE_CHANGE_EVENT = 'chatter-appearance-change';
export const APPEARANCE_STYLE_EVENT = 'chatter-appearance-style';
let settings: AppearanceSettings = DEFAULT_APPEARANCE;
let nativeProfile: AppearanceProfile | null = null;
let shellHidden = false;
let preview: { profile: AppearanceProfile; draft?: string; error?: string; runtimeError?:string } | null = null;
let imageUrl = (url: string) => url;
const subscribers = new Set<() => void>();
const applied = new Set<string>();
let measuredSignature = '';
export const getAppearancePreview = () => preview?.profile ?? null;
export const getAppearancePreviewDraft = () => preview?.draft;
export const getAppearancePreviewError = () => preview?.error || preview?.runtimeError || '';
export function setAppearancePreviewError(error: string,source:'validation'|'runtime'='validation') {
  if (preview) { preview = { ...preview, [source==='runtime'?'runtimeError':'error']:error }; for (const fn of subscribers) fn(); }
}
export const subscribeAppearancePreview = (fn: () => void) => {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
};
export const currentAppearance = () =>
  preview?.profile ?? settings.profiles.find((p) => p.id === settings.activeId) ?? null;
// Keep the shell mounted for quick return, but style the native chat independently.
export const visibleAppearance = () => shellHidden && !preview ? nativeProfile : currentAppearance();
export function setShellHidden(hidden: boolean) {
  if (shellHidden === hidden) return;
  shellHidden = hidden;
  refreshAppearance();
}
function updateAnimationState() {
  const prefs = readThemeEffectsPreferences();
  document.documentElement.style.setProperty('--appearance-animation-state',
    prefs.effectsEnabled && prefs.intensity && !document.hidden ? 'running' : 'paused');
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  subscribeThemeEffects(updateAnimationState);
  document.addEventListener('visibilitychange', updateAnimationState);
}
export function refreshAppearance() {
  updateAnimationState();
  const root = document.documentElement;
  for (const key of applied) root.style.removeProperty(key);
  applied.clear();
  const profile = visibleAppearance();
  const mode = getResolvedTheme();
  const styles = document.head.querySelector('style#native-appearance-styles');
  if (!profile?.styles && !profile?.fonts) styles?.remove();
  if (!profile) {
    delete root.dataset.appearance;
    delete root.dataset.appearancePanels;
    delete root.dataset.materialPanels;
    delete root.dataset.materialComposer;
    window.dispatchEvent(new Event(APPEARANCE_STYLE_EVENT));
    if (measuredSignature) {
      measuredSignature = '';
      window.dispatchEvent(new Event(APPEARANCE_CHANGE_EVENT));
    }
    return;
  }
  root.dataset.appearance = profile.id;
  const colors = appearanceColors(profile, mode, imageUrl);
  if (profile.styles || profile.fonts) {
    const sheet = styles ?? document.createElement('style');
    sheet.id = 'native-appearance-styles';
    if (sheet.textContent !== colors.css) sheet.textContent = colors.css;
    if (!styles) document.head.append(sheet);
  }
  const set = (key: string, value: string | number) => {
    root.style.setProperty(key, String(value));
    applied.add(key);
  };
  for (const [key, value] of Object.entries(colors.shell)) set(key, value);
  // Log and reasoning use the regular theme palette, independent of wallpaper tint.
  for (const key of ['text-body', 'text-primary', 'text-muted', 'text-hint', 'text-secondary'])
    set('--log-' + key, colors.shell['--' + key]);
  for (const [key, value] of Object.entries(colors.chat))
    set('--appearance-chat-' + key.slice(2), value);
  const palette = profile[mode];
  const panelMaterial = profile.materials?.panels;
  if (palette.surface || panelMaterial) {
    root.dataset.appearancePanels = 'custom';
    for (const [key, value] of Object.entries(colors.panel))
      set('--appearance-panel-' + key.slice(2), value);
  } else delete root.dataset.appearancePanels;
  for (const region of ['panels', 'composer'] as const) {
    const material = profile.materials?.[region];
    const attribute = region === 'panels' ? 'materialPanels' : 'materialComposer';
    if (!material) {
      delete root.dataset[attribute];
      continue;
    }
    root.dataset[attribute] = 'custom';
    const color =
      region === 'panels'
        ? (palette.surface ?? colors.panel['--bg-secondary'])
        : (palette.surface ?? colors.panel['--bg-input']);
    const result = materialColors(palette, material, color);
    const scope = region === 'panels' ? 'panel' : 'composer';
    for (const [key, value] of Object.entries(result.tokens))
      set('--appearance-' + scope + '-' + key.slice(2), value);
    for (const key of ['fill', 'opaque', 'filter', 'shadow', 'border'] as const)
      set('--material-' + region + '-' + key, result[key]);
    set('--material-' + region + '-radius', (result.radius ?? profile.geometry.radius) + 'px');
  }
  const t = profile.typography;
  set('--appearance-ui-font', colors.fontFamily(t.uiFont) + ', system-ui, sans-serif');
  set('--appearance-message-font', colors.fontFamily(t.messageFont) + ', system-ui, sans-serif');
  set('--appearance-code-font', colors.fontFamily(t.codeFont) + ', monospace');
  set('--appearance-ui-scale', t.uiSize / 14);
  set('--appearance-message-size', t.messageSize + 'px');
  set('--appearance-code-size', t.codeSize + 'px');
  set('--appearance-line-height', t.lineHeight);
  set('--appearance-radius', profile.geometry.radius + 'px');
  set('--appearance-density', profile.geometry.density);
  const b = modeBackground(profile, mode);
  set('--appearance-chat-background', colors.background);
  set('--appearance-chat-position', b.position);
  window.dispatchEvent(new Event(APPEARANCE_STYLE_EVENT));
  const signature = JSON.stringify([profile.typography, profile.geometry, profile.fonts, profile.styles, profile.styles && mode]);
  if (signature !== measuredSignature) {
    measuredSignature = signature;
    window.dispatchEvent(new Event(APPEARANCE_CHANGE_EVENT));
  }
}
export function configureAppearance(
  value: AppearanceSettings,
  resolveImage: (url: string) => string,
  baseId?: string | null,
) {
  // The local store and fetchAppearance already validate these immutable
  // snapshots. Preserve the running theme when only the library changes.
  const before = currentAppearance();
  const base = nativeProfile;
  settings = value;
  nativeProfile = settings.profiles.find(p => p.id === baseId && !p.shell && !p.wallpaper) ?? null;
  if (base === nativeProfile && before === currentAppearance() && resolveImage === imageUrl) return;
  imageUrl = resolveImage;
  refreshAppearance();
}
export function previewAppearance(value: AppearanceProfile | null, draft?: string) {
  if (value?.wallpaper) throw Error('appearance_kind_mismatch');
  preview = value ? { profile: parseAppearanceProfile(value), draft } : null;
  refreshAppearance();
  for (const fn of subscribers) fn();
}
export function animateMessageArrival(
  element: HTMLElement,
  motion: AppearanceMotion = visibleAppearance()?.motion ?? APPEARANCE_MOTION_PRESETS.slide,
  role?: string,
  profile = visibleAppearance(),
) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const spec = role === 'user' ? profile?.animations?.userMessage :
    role === 'assistant' ? profile?.animations?.assistantMessage : undefined;
  if (spec && profile && role) return themedArrival(element, profile, spec, role);
  if (role === 'assistant') return;
  if (motion.preset === 'none' || !motion.duration) return;
  const { distance, scale } = appearanceMotionValues(motion);
  const transform =
    distance === 0 && scale === 1 ? 'none' : `translateY(${distance}px) scale(${scale})`;
  return element.animate(
    [
      { opacity: 0, transform },
      { opacity: 1, transform: 'none' },
    ],
    { duration: motion.duration, easing: motion.easing },
  );
}

export const APPEARANCE_APPLIED_EVENT = 'chatter-appearance-applied';
// A successful application may finish while Settings is still covering the shell.
export const SHELL_RETURN_HINT_EVENT = 'chatter-shell-return-hint';
type ShellApplication = Pick<AppearanceProfile, 'id' | 'revision'>;
let pendingShellReturn: ShellApplication | null = null;
export function queueShellReturnHint(settings: AppearanceSettings) {
  const profile = settings.profiles.find(item => item.id === settings.activeId);
  pendingShellReturn = profile?.shell ? { id: profile.id, revision: profile.revision } : null;
  window.dispatchEvent(new Event(SHELL_RETURN_HINT_EVENT));
}
export function takeShellReturnHint(theme: ShellApplication) {
  if (pendingShellReturn?.id !== theme.id || pendingShellReturn.revision !== theme.revision) return false;
  pendingShellReturn = null;
  return true;
}
export function finishAppearancePreview(profile: AppearanceProfile) {
  previewAppearance(null);
  window.dispatchEvent(
    new CustomEvent(APPEARANCE_APPLIED_EVENT, {
      detail: { id: profile.id, revision: profile.revision },
    }),
  );
}
