import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { subscribePermissions, type ThemeAccess } from '../lib/theme-permissions';
import type { ScreenDisplay, ScreenState } from '../../main/effect-desktop';
import { APPEARANCE_STYLE_EVENT, getAppearancePreview } from '../lib/appearance-runtime';
import type { effectRuntime } from '../lib/native-effect-runtime';

type Render = (display: ScreenDisplay) => ReactNode;

function Display({ name, display, children }: { name: string; display: ScreenDisplay; children: Render }) {
  const [host, setHost] = useState<HTMLElement>();
  useEffect(() => {
    const child = window.open('about:blank', name, 'popup');
    if (!child) return;
    child.name = name;
    child.document.body.style.cssText = 'background:transparent;margin:0;height:100vh;overflow:hidden';
    setHost(child.document.body);
    return () => { if (!child.closed) child.close(); };
  }, [name]);
  return host && createPortal(children(display), host);
}

function subscribe(listener: () => void) {
  window.addEventListener(APPEARANCE_STYLE_EVENT, listener);
  return () => window.removeEventListener(APPEARANCE_STYLE_EVENT, listener);
}

export function EffectDisplays({ runtime, desktop, access, children }: {
  runtime: ReturnType<typeof effectRuntime>; desktop: boolean; access: ThemeAccess; children: Render;
}) {
  const allowed = useSyncExternalStore(subscribePermissions, () => access.allowed('desktop'));
  const preview = useSyncExternalStore(subscribe, getAppearancePreview);
  const [token, setToken] = useState<string>();
  const [displays, setDisplays] = useState<ScreenDisplay[]>([]);
  useEffect(() => {
    const api = window.electronAPI;
    if (preview || !api?.effectScreenSession) return;
    const token = crypto.randomUUID();
    let last = '[]';
    const unsubscribe = api.onEffectScreens((state: ScreenState) => {
      if (state.token !== token) return;
      runtime.setScreens(state);
      const next = state.desktop ? state.displays : [];
      const signature = JSON.stringify(next);
      if (signature !== last) { last = signature; setDisplays(next); }
    });
    setToken(token);
    if (desktop && api.platform === 'win32') void access.request('desktop');
    return () => {
      unsubscribe();
      runtime.setScreens();
      setToken(undefined);
      setDisplays([]);
      void api.effectScreenSession(token, 'stop');
    };
  }, [runtime, desktop, preview, access]);
  useEffect(() => {
    if (token && !preview) void window.electronAPI.effectScreenSession(token, desktop && allowed ? 'desktop' : 'workspace');
  }, [token, preview, desktop, allowed]);
  if (!token || preview) return null;
  return <>
    {displays.map(display => <Display key={display.id} display={display}
      name={'chatter-effect-display-' + token + '-' + display.id}>{children}</Display>)}
  </>;
}
