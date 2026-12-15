import * as React from 'react';
import { useChatterState } from './chatter-state';
import { measureSurface } from './surface-geometry';
import type { ToolKind, ThemeToolPlacement } from '../main/tool-surfaces-types';
export type { ToolKind, ToolInstance, ThemeToolsState } from '../main/tool-surfaces-types';
const api = () => (window as any).chatter;
/** Catalog and live instances; opening does not mount or impose any window markup. */
export function useTools() {
  const state = useChatterState({ select: s => ({ tools: s.tools }) });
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
  const appearance = useChatterState({ select: s => ({ scopeId: s.scopeId, conversation: s.conversation, activeChatId: s.activeChatId }) });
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
        const { occluded, ...geometry } = measureSurface(el, ctx.enabled && !ctx.instance.minimized,
          ctx.tools.instances, ctx.instance.order);
        setCovered(previous => previous === occluded ? previous : occluded);
        const p: ThemeToolPlacement = { scopeId: ctx.tools.scopeId!, id, ...geometry };
        const key = JSON.stringify(p) + devicePixelRatio;
        if (key !== last) {
          last = key;
          api().placeToolSurface(p);
        }
      } else if (last) {
        last = '';
        if (ctx.instance?.presentation === 'theme') api().placeToolSurface({
          scopeId: ctx.tools.scopeId!,
          id,
          visible: false,
          bounds: { x: 0, y: 0, width: 0, height: 0 },
          clip: { x: 0, y: 0, width: 0, height: 0 },
        });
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
  }, [id, tools.scopeId, appearance?.scopeId, appearance?.conversation?.viewId, appearance?.conversation?.chatId, appearance?.activeChatId]);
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
