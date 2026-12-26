import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ScreenDisplay } from '../../main/effect-desktop';
import type { DesktopClient, DesktopRuntime } from '../lib/desktop-runtime';

export const DesktopContext = createContext<DesktopRuntime | null>(null);

export function DesktopLayer({ client, desktop, children }: {
  client: DesktopClient; desktop: boolean; children: (display: ScreenDisplay) => ReactNode;
}) {
  const runtime = useContext(DesktopContext)!;
  useLayoutEffect(() => runtime.connect(client, desktop), [runtime, client, desktop]);
  const surfaces = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  return desktop && surfaces.map(({ display, host }) => createPortal(children(display), host, display.id));
}
