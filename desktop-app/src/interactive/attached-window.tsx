import * as React from 'react';
import { visibleParts, type WindowPlane } from '../renderer/lib/window-attachment';
import type { Point, Scene } from '../renderer/lib/native-effect-scene';

type Props = React.PropsWithChildren<{
  windowId?: number; x?: number; y?: number; raised?: boolean;
  initialPlane?: WindowPlane; absolute?: boolean;
  width?: number; height?: number;
}>;

// Share one subscription per window within a projection. Desktop frames receive
// just geometry, never window handles, names, chat IDs or controller state.
export function windowAttachments(port: MessagePort, desktop: boolean, useScene: () => Scene,
  fromScreen: (point: Point) => Point) {
  const watches = new Map<number, { plane?: WindowPlane | null; listeners: Set<() => void> }>();
  function AttachedWindow({ windowId, x = 0, y = 0, width: w, height: h, raised = false, initialPlane, absolute, children }: Props) {
    const { view, width, height } = useScene();
    const subscribe = React.useCallback((fn: () => void) => {
      if (!desktop || windowId == null) return () => {};
      let watch = watches.get(windowId);
      if (!watch) {
        watches.set(windowId, watch = { listeners: new Set() });
        port.postMessage({ attachWindow: windowId, enabled: true });
      }
      watch.listeners.add(fn);
      return () => {
        watch.listeners.delete(fn);
        if (!watch.listeners.size) {
          watches.delete(windowId);
          port.postMessage({ attachWindow: windowId, enabled: false });
        }
      };
    }, [windowId]);
    // A snapshot accompanies a change of plane. Paint it while subscribing,
    // but never resurrect a window after an explicit null from the host.
    const live = React.useSyncExternalStore(subscribe, () =>
      windowId == null ? null : watches.get(windowId)?.plane);
    const plane = live === undefined ? initialPlane : live;
    const scale = view?.scale ?? 1;
    const visible = windowId == null || (desktop ? !!plane : view?.id === windowId);
    const clipPath = React.useMemo(() => {
      if (!plane?.covers.length || !view) return;
      const bounds = { x: view.x, y: view.y, width: width * scale, height: height * scale };
      const parts = visibleParts(bounds, plane.covers);
      if (parts[0] === bounds) return;
      if (!parts.length) return 'inset(100%)';
      return 'path("' + parts.map(r =>
        'M' + (r.x - view.x) / scale + ' ' + (r.y - view.y) / scale +
        'h' + r.width / scale + 'v' + r.height / scale + 'h-' + r.width / scale + 'Z').join('') + '")';
    }, [plane, view, width, height, scale]);
    // The overlay can start below the window title bar. Use the same origin
    // and zoom as the rest of the SDK, including when projecting into the owner.
    const owner = absolute ? undefined : plane?.rect ?? view;
    const local = fromScreen({ x: (owner?.x ?? 0) + x, y: (owner?.y ?? 0) + y });
    // The decoration can overflow its owner in any direction. Only cull a
    // projection with declared paint bounds. Keep its CSS timeline alive.
    const offscreen = desktop && plane && w != null && w > 0 && h != null && h > 0 &&
      (local.x >= width || local.y >= height || local.x + w / scale <= 0 || local.y + h / scale <= 0);
    return <div data-effect-window={raised ? undefined : windowId} style={{ position: 'absolute', inset: 0,
      visibility: offscreen ? 'hidden' : undefined,
      clipPath: raised ? undefined : clipPath, zIndex: raised ? 1 : undefined, display: visible ? undefined : 'none' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0',
        transform: windowId == null ? undefined : `translate3d(${local.x}px,${local.y}px,0) scale(${1 / scale})` }}>
        {children}
      </div>
    </div>;
  }
  function receive({ id, plane }: { id: number; plane: WindowPlane | null }) {
    const watch = watches.get(id);
    if (!watch) return;
    watch.plane = plane;
    for (const notify of watch.listeners) notify();
  }
  return { AttachedWindow, receive };
}
