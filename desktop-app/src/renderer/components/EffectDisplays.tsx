import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { subscribePermissions, type ThemeAccess } from '../lib/theme-permissions';
import type { ScreenDisplay } from '../../main/effect-desktop';
import { APPEARANCE_STYLE_EVENT, getAppearancePreview } from '../lib/appearance-runtime';
import type { DesktopClient, DisplayLayer } from '../lib/desktop-runtime';
import { DesktopContext, DesktopLayer } from './DesktopLayer';

// undefined follows the active extensions, null leaves Windows in charge.
type Choice = string | null | undefined;
export const WallpaperChoice = createContext<{ id?: Choice; span?: boolean; screens?: Map<number, Choice> }>({});

function subscribe(listener: () => void) {
  window.addEventListener(APPEARANCE_STYLE_EVENT, listener);
  return () => window.removeEventListener(APPEARANCE_STYLE_EVENT, listener);
}

export function EffectDisplays({ runtime, desktop, layers, access, children, widget, name, id, standalone }: {
  id: string; name: string; standalone?: boolean;
  runtime: DesktopClient; desktop: boolean; layers: string[]; widget?: boolean; access: ThemeAccess;
  children: (display: ScreenDisplay, layer: DisplayLayer) => ReactNode;
}) {
  const allowed = useSyncExternalStore(subscribePermissions, () => access.allowed('desktop'));
  const denied = useSyncExternalStore(subscribePermissions, () => access.denied('desktop'));
  const preview = useSyncExternalStore(subscribe, getAppearancePreview) && !widget && !standalone;
  const workspace = useContext(DesktopContext)!;
  const choice = useContext(WallpaperChoice);
  const offers = !preview && layers.includes('DesktopWallpaper');
  useLayoutEffect(() => {
    if (offers) return workspace.offerWallpaper({ client: runtime, name, widget: !!widget, standalone, denied, selected: false });
  }, [workspace, runtime, offers, name, widget, standalone]);
  const winner = useSyncExternalStore(workspace.subscribe, () =>
    workspace.wallpaperSources().find(item => !item.denied && !item.standalone)?.client === runtime);
  const matches = (value: Choice) => value === undefined ? winner : !widget && value === id;
  const monitors = useMemo(() => offers && choice.screens
    ? [...choice.screens].filter(([, value]) => matches(value)).map(([key]) => key)
    : undefined, [offers, choice.screens, winner, widget, id]);
  const selected = offers && (monitors ? monitors.length > 0 : matches(choice.id));
  useLayoutEffect(() => {
    if (offers) workspace.updateWallpaper(runtime, denied, selected);
  }, [workspace, runtime, offers, denied, selected, name, widget, standalone]);
  const visible = useMemo(() => layers.filter(layer => layer === 'DesktopWallpaper' ? selected : !standalone),
    [layers, selected, standalone]);
  const needsDesktop = desktop && visible.some(layer => layer === 'DesktopWallpaper' || layer === 'DesktopOverlay');
  // An independently selected background only needs monitor geometry. Window
  // movements must not invalidate its simulation or expose unrelated surfaces.
  const client = useMemo<DesktopClient>(() => {
    if (!standalone) return runtime;
    let displays: ScreenDisplay[] | undefined;
    return { controllerToken: runtime.controllerToken, setScreens(state) {
      const next = state?.desktop ? state.displays : undefined;
      if (next === displays) return;
      displays = next;
      runtime.setScreens(state?.desktop ? { token: state.token, desktop: true, displays: state.displays,
        windows: [], slots: {}, widgets: {}, tracking: false } : undefined, false);
    } };
  }, [standalone, runtime]);
  useEffect(() => {
    if (!preview && needsDesktop && window.electronAPI?.platform === 'win32') void access.request('desktop');
  }, [access, needsDesktop, preview]);
  if (preview) return null;
  return <DesktopLayer monitors={monitors} span={choice.span} client={client} desktop={needsDesktop && allowed} layers={visible}>{children}</DesktopLayer>;
}
