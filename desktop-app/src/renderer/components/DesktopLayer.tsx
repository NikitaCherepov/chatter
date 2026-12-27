import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ScreenDisplay } from '../../main/effect-desktop';
import type { DesktopClient, DesktopRuntime, DisplayLayer } from '../lib/desktop-runtime';

export const DesktopContext = createContext<DesktopRuntime | null>(null);

export function DesktopLayer({ client, desktop, layers, children }: {
  client: DesktopClient; desktop: boolean; layers: string[]; children: (display: ScreenDisplay, layer: DisplayLayer) => ReactNode;
}) {
  const runtime = useContext(DesktopContext)!;
  // Changing the background must keep the client's overlay and pointer capture alive.
  useLayoutEffect(() => { runtime.connect(client, desktop, layers); }, [runtime, client, desktop, layers]);
  useLayoutEffect(() => () => runtime.disconnect(client), [runtime, client]);
  const surfaces = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  return desktop && surfaces.map(({ display, host, layer }) =>
    layers.includes(layer) && createPortal(children(display, layer), host, layer + display.id));
}
