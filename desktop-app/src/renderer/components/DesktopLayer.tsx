import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { union } from '../lib/wallpaper-layout';
import { createPortal } from 'react-dom';
import type { ScreenDisplay } from '../../main/effect-desktop';
import type { DesktopClient, DesktopRuntime, DisplayLayer } from '../lib/desktop-runtime';

export const DesktopContext = createContext<DesktopRuntime | null>(null);

export function DesktopLayer({ client, desktop, layers, children, monitors, span }: {
  monitors?: number[]; span?: boolean; client: DesktopClient; desktop: boolean; layers: string[]; children: (display: ScreenDisplay, layer: DisplayLayer) => ReactNode;
}) {
  const runtime = useContext(DesktopContext)!;
  // Changing the background must keep the client's overlay and pointer capture alive.
  useLayoutEffect(() => { runtime.connect(client, desktop, layers, monitors); }, [runtime, client, desktop, layers, monitors]);
  useLayoutEffect(() => () => runtime.disconnect(client), [runtime, client]);
  const surfaces = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  if (!desktop) return null;
  const panorama = span && surfaces.length ? union(surfaces.map(s => s.display.rect)) : undefined;
  return surfaces.map(({ display, host, layer }) => {
    if (!layers.includes(layer)) return null;
    if (layer !== 'DesktopWallpaper') return createPortal(children(display, layer), host, layer + display.id);
    if (monitors && !monitors.includes(display.id)) return null;
    const rect = display.rect;
    const area = panorama ?? rect;
    const style = {
      left: (area.x - rect.x) * 100 / rect.width + '%', top: (area.y - rect.y) * 100 / rect.height + '%',
      width: area.width * 100 / rect.width + '%', height: area.height * 100 / rect.height + '%',
    };
    return createPortal(<div style={{ position: 'absolute', ...style }}>
      {children(panorama ? { ...display, rect: panorama } : display, layer)}
    </div>, host, layer + display.id);
  });
}
