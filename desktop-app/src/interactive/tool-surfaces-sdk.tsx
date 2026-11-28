import * as React from 'react';
import { useChatterState } from './chatter-state';
import type { ToolKind, ThemeToolPlacement } from '../main/tool-surfaces-types';
export type { ToolKind, ToolInstance, ThemeToolsState } from '../main/tool-surfaces-types';
const api = () => (window as any).chatter;
/** Catalog and live instances; opening does not mount or impose any window markup. */
export function useTools() {
  const state = useChatterState();
  const tools = state?.tools;
  const owns = () => !!tools && api().getToolsState()?.scopeId === tools.scopeId;
  return {
    catalog: tools?.catalog ?? [],
    instances: tools?.instances ?? [],
    ready: !!tools,
    scopeId: tools?.scopeId,
    open: (id: ToolKind, options?: { presentation?: 'theme' | 'native' | 'external' }) =>
      owns() && !!api().openTool(id, options),
    close: (id: ToolKind) => owns() && !!api().closeTool(id),
    minimize: (id: ToolKind) => owns() && !!api().minimizeTool(id),
    restore: (id: ToolKind) => owns() && !!api().restoreTool(id),
    focus: (id: ToolKind) => owns() && !!api().focusTool(id),
  };
}
export function useToolWindow(id: ToolKind) {
  const tools = useTools();
  const instance = tools.instances.find((item) => item.id === id);
  return {
    instance,
    tool: tools.catalog.find((item) => item.id === id),
    open: () => tools.open(id),
    close: () => tools.close(id),
    minimize: () => tools.minimize(id),
    restore: () => tools.restore(id),
    focus: () => tools.focus(id),
    frameProps: {
      'data-chatter-tool-frame': id,
      onPointerDown: () => {
        if (instance) tools.focus(id);
      },
    },
  };
}
/** Registers a rectangular native content slot. Native contents cannot inherit arbitrary theme CSS. */
export function useToolViewport(id: ToolKind, options: { enabled?: boolean } = {}) {
  const tools = useTools(),
    ref = React.useRef<HTMLDivElement>(null);
  const instance = tools.instances.find((item) => item.id === id);
  const [covered, setCovered] = React.useState(false);
  type SurfaceStatus = { id: string; ready: boolean; error?: string };
  const statusCache = React.useRef<SurfaceStatus | undefined>(undefined);
  const status = React.useSyncExternalStore(
    React.useCallback((listener: () => void) => api().subscribeToolSurfaces(listener), []),
    React.useCallback(() => {
      // contextBridge clones returned objects: React must receive a stable snapshot.
      const next = api().getToolSurface(id) as SurfaceStatus | undefined;
      const previous = statusCache.current;
      if (
        next?.id !== previous?.id ||
        next?.ready !== previous?.ready ||
        next?.error !== previous?.error
      )
        statusCache.current = next;
      return statusCache.current;
    }, [id]),
  );
  const live = React.useRef({ tools, instance, enabled: options.enabled !== false });
  live.current = { tools, instance, enabled: options.enabled !== false };
  React.useLayoutEffect(() => {
    let frame = 0,
      last = '';
    const sync = () => {
      const el = ref.current,
        ctx = live.current;
      if (el && ctx.instance?.presentation === 'theme') {
        const rect = el.getBoundingClientRect();
        let left = Math.max(0, rect.left),
          top = Math.max(0, rect.top),
          right = Math.min(innerWidth, rect.right),
          bottom = Math.min(innerHeight, rect.bottom);
        let visible =
          ctx.enabled &&
          !ctx.instance.minimized &&
          el.getClientRects().length > 0 &&
          getComputedStyle(el).visibility !== 'hidden';
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            Number(style.opacity) === 0
          )
            visible = false;
          const b = parent.getBoundingClientRect();
          if (/hidden|clip|scroll|auto/.test(style.overflowX)) {
            left = Math.max(left, b.left + parent.clientLeft);
            right = Math.min(right, b.left + parent.clientLeft + parent.clientWidth);
          }
          if (/hidden|clip|scroll|auto/.test(style.overflowY)) {
            top = Math.max(top, b.top + parent.clientTop);
            bottom = Math.min(bottom, b.top + parent.clientTop + parent.clientHeight);
          }
        }
        // Native child views sit above DOM. Suspend covered slots so menus and window chrome stay clickable.
        const occluded = [
          ...document.querySelectorAll<HTMLElement>(
            '[data-chatter-tool-overlay],[role="dialog"][aria-modal="true"],[role="menu"],[data-chatter-tool-frame]',
          ),
        ].some((layer) => {
          if (layer.contains(el) || !layer.getClientRects().length) return false;
          const other = layer.dataset.chatterToolFrame;
          if (other) {
            const window = ctx.tools.instances.find((item) => item.id === other);
            if (!window || window.order <= ctx.instance!.order || window.minimized) return false;
          }
          const style = getComputedStyle(layer);
          if (style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
          const box = layer.getBoundingClientRect();
          return box.right > left && box.left < right && box.bottom > top && box.top < bottom;
        });
        setCovered((previous) => (previous === occluded ? previous : occluded));
        const p: ThemeToolPlacement = {
          scopeId: tools.scopeId!,
          id,
          bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          clip: {
            x: left,
            y: top,
            width: Math.max(0, right - left),
            height: Math.max(0, bottom - top),
          },
          visible: visible && !occluded && right > left && bottom > top,
        };
        const key = JSON.stringify(p) + devicePixelRatio;
        if (key !== last) {
          last = key;
          api().placeToolSurface(p);
        }
      }
      frame = requestAnimationFrame(sync);
    };
    frame = requestAnimationFrame(sync);
    return () => {
      cancelAnimationFrame(frame);
      api().placeToolSurface({
        scopeId: tools.scopeId!,
        id,
        visible: false,
        bounds: { x: 0, y: 0, width: 0, height: 0 },
        clip: { x: 0, y: 0, width: 0, height: 0 },
      });
    };
  }, [id, tools.scopeId]);
  return { ref, ready: status?.ready === true, error: status?.error ?? null, covered, instance };
}
/** Optional mount only; useToolViewport supplies the same functionality for theme-owned markup. */
export function ToolViewport({
  id,
  enabled = true,
  children,
  ...props
}: Omit<React.HTMLAttributes<HTMLDivElement>, 'id'> & { id: ToolKind; enabled?: boolean }) {
  const slot = useToolViewport(id, { enabled });
  return (
    <div
      {...props}
      ref={slot.ref}
      data-tool-ready={slot.ready}
      data-tool-covered={slot.covered}
      data-tool-error={slot.error || undefined}
    >
      {children}
    </div>
  );
}
