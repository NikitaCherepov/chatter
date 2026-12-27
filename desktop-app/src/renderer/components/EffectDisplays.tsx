import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { subscribePermissions, type ThemeAccess } from '../lib/theme-permissions';
import type { ScreenDisplay } from '../../main/effect-desktop';
import { APPEARANCE_STYLE_EVENT, getAppearancePreview } from '../lib/appearance-runtime';
import type { DesktopClient, DisplayLayer } from '../lib/desktop-runtime';
import { DesktopLayer } from './DesktopLayer';

function subscribe(listener: () => void) {
  window.addEventListener(APPEARANCE_STYLE_EVENT, listener);
  return () => window.removeEventListener(APPEARANCE_STYLE_EVENT, listener);
}

export function EffectDisplays({ runtime, desktop, layers, access, children, widget }: {
  runtime: DesktopClient; desktop: boolean; layers: string[]; widget?: boolean; access: ThemeAccess;
  children: (display: ScreenDisplay, layer: DisplayLayer) => ReactNode;
}) {
  const allowed = useSyncExternalStore(subscribePermissions, () => access.allowed('desktop'));
  const preview = useSyncExternalStore(subscribe, getAppearancePreview) && !widget;
  useEffect(() => {
    if (!preview && desktop && window.electronAPI?.platform === 'win32') void access.request('desktop');
  }, [access, desktop, preview]);
  if (preview) return null;
  return <DesktopLayer client={runtime} desktop={desktop && allowed} layers={layers}>{children}</DesktopLayer>;
}
