import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ScreenDisplay } from '../../main/effect-desktop';
import { desktopGripVisible, desktopWidgetArea } from '../../main/widget-shape';
import type { NativeBounds, NativeWidgetState } from '../../main/native-widget-windows';
import type { DesktopWidgetRect } from '../../main/widget-native-tools-types';
import type { useWidgets } from '../lib/widgets';
import { widgetCollisionTargets, widgetTransferSize } from '../lib/widget-arrangement';
import type { WidgetInstance } from '../../main/widgets';
import { WIDGET_DOCKS } from '../../main/widget-placements';
import { DesktopContext } from './DesktopLayer';
import { syncAppearance } from './DetachedWindow';
import { DesktopWidget, type DesktopContent } from './DesktopWidget';
import { useWidgetPlacementMenu } from './WidgetWindowControls';

type Position = { rect: NativeBounds; display: ScreenDisplay };
type Surface = { child: Window; dispose: () => void; shape?: string };

// Use global DIP, including negative origins. Only clamp the final landing
// rectangle to the chosen display, or a resize to its current display.
function position(displays: ScreenDisplay[], rect: NativeBounds, source?: ScreenDisplay): Position {
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  const distance = ({ workArea: a }: ScreenDisplay) =>
    Math.max(0, a.x - x, x - a.x - a.width) ** 2 + Math.max(0, a.y - y, y - a.y - a.height) ** 2;
  const display = source ?? displays.reduce((a, b) => distance(a) <= distance(b) ? a : b);
  const area = display.workArea;
  const width = Math.min(Math.round(rect.width), area.width), height = Math.min(Math.round(rect.height), area.height);
  return { display, rect: { width, height, manualSize: rect.manualSize,
    x: Math.max(area.x, Math.min(Math.round(rect.x), area.x + area.width - width)),
    y: Math.max(area.y, Math.min(Math.round(rect.y), area.y + area.height - height)) } };
}

// The native hit test has already checked that this is the topmost Chatter
// window and projected the cursor into its CSS space.
function workspaceDrop(point: { x: number; y: number }, offset: { x: number; y: number },
  rect: Pick<NativeBounds, 'width' | 'height'>, shape: WidgetInstance['shape']) {
  const slots = WIDGET_DOCKS.flatMap(placement => {
    const rect = document.querySelector('[data-widget-dock="' + placement + '"]')?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return [];
    return [{ id: 'dock-' + placement, placement, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }];
  });
  const hit = widgetCollisionTargets(point, slots)[0];
  const slot = hit && slots.find(s => s.id === hit.id);
  if (!slot) {
    const zoom = window.electronAPI.getZoomFactor();
    return {
      placement: 'floating', ...widgetTransferSize(rect, shape, 1 / zoom),
      x: Math.max(0, Math.round(point.x - offset.x / zoom)), y: Math.max(42, Math.round(point.y - offset.y / zoom)),
    };
  }
  if (slot.placement !== 'top') return { placement: slot.placement };
  return { placement: 'top', dockPosition: Math.max(0, Math.min(1, (point.x - slot.left) / (slot.right - slot.left))) };
}

type Props = { widgets: ReturnType<typeof useWidgets>; native?: never; standalone?: never; onSlot: DesktopSlot }
  | { widgets?: never; native: NativeWidgetState; standalone: DesktopContent; onSlot?: never };

export type DesktopSlot = (id: string, host: HTMLElement | null) => void;

export function DesktopWidgets({ widgets, native, standalone, onSlot }: Props) {
  const runtime = useContext(DesktopContext);
  const { t } = useTranslation();
  const menu = useWidgetPlacementMenu();
  const scope = (widgets ?? native).scope;
  const data = widgets ? widgets.data : native;
  const [fallback, setDisplays] = useState<ScreenDisplay[]>([]);
  const surface = native?.surface;
  const displays = surface?.displays ?? fallback;
  const shared = useMemo(() => {
    const area = surface?.area ?? desktopWidgetArea(displays);
    return area && { ...displays[0], rect: area, workArea: area };
  }, [surface, displays]);
  const [layout, setLayout] = useState(new Map<string, Position>());
  const [order, setOrder] = useState<string[]>([]);
  const surfaces = useRef(new Map<number, Surface>());
  const hosts = useRef(new Map<string, HTMLElement>());
  const instances = useMemo(() => new Map(data?.instances.filter(i => i.placement === 'desktop' && !i.collapsed &&
    data.profiles.some(p => p.id === i.projectId && p.shell)).map(item => [item.id, item])), [data?.instances, data?.profiles]);
  const report = () => toast.error(t('workspace.windowFailed'));

  useLayoutEffect(() => {
    if (!widgets) return;
    return window.electronAPI.onDesktopWidgetReturn(event => {
      if (event.scope !== scope || !instances.has(event.id)) return;
      const patch = workspaceDrop(event.point, event.offset, event, instances.get(event.id)?.shape);
      void widgets.command('layout', { id: event.id, patch }).catch(report);
    });
  }, [scope, widgets, instances]);

  useLayoutEffect(() => {
    if (!runtime || native) return;
    let signature = '';
    const disconnect = runtime.connect({
      controllerToken: 'widgets',
      setScreens(state) {
        if (!state) return;
        const key = JSON.stringify(state.displays);
        if (key !== signature) { signature = key; setDisplays(state.displays); }
      },
    }, false);
    return () => {
      for (const surface of surfaces.current.values()) surface.dispose();
      surfaces.current.clear();
      disconnect?.();
    };
  }, [runtime]);

  useLayoutEffect(() => {
    if (!displays.length) {
      setLayout(previous => previous.size ? new Map() : previous);
      return;
    }
    let stale = false;
    void Promise.all([...instances.values()].map(async item => {
      const bounds = await window.electronAPI.desktopWidgetBounds(scope, item.id);
      if (bounds) return [item.id, position(displays, bounds, shared)] as const;
    })).then(entries => {
      if (stale) return;
      const next = new Map(entries.filter(entry => !!entry));
      setLayout(next);
      setOrder(previous => [...previous.filter(id => next.has(id)), ...[...next.keys()].filter(id => !previous.includes(id))]);
    }).catch(() => { if (!stale) report(); });
    return () => { stale = true; };
  }, [scope, instances, displays, shared, widgets?.dataUpdatedAt]);

  useLayoutEffect(() => {
    if (!runtime && !shared) return;
    const groups = new Map<number, DesktopWidgetRect[]>();
    for (const id of order) {
      const entry = layout.get(id), host = hosts.current.get(id);
      if (!entry || !instances.has(id)) continue;
      const { display, rect } = entry;
      const group = groups.get(display.id) ?? [];
      group.push({ id, rect: { x: rect.x - display.workArea.x, y: rect.y - display.workArea.y,
        width: rect.width, height: rect.height } });
      groups.set(display.id, group);
      if (!runtime || !host) continue;
      let surface = surfaces.current.get(display.id);
      if (!surface || surface.child.closed) {
        const child = runtime.openSurface('widget', display);
        if (!child) { report(); continue; }
        const unsubscribe = syncAppearance(child);
        // syncAppearance mirrors changing root attributes, including inline styles.
        const style = child.document.createElement('style');
        style.textContent = 'html,body{background:transparent!important;overflow:hidden!important}';
        child.document.head.append(style);
        surface = { child, dispose() { unsubscribe(); if (!child.closed) child.close(); } };
        surfaces.current.set(display.id, surface);
      }
      const body = surface.child.document.body;
      if (host.parentNode !== body) body.appendChild(host);
    }
    if (native && shared) {
      const group = groups.get(shared.id);
      void window.electronAPI.desktopWidgetRects('', 'desktop', group ?? []).catch(report);
      return;
    }
    if (!runtime) return;
    for (const [id, host] of hosts.current) {
      if (!layout.has(id) || !instances.has(id)) { host.remove(); hosts.current.delete(id); }
    }
    for (const [id, surface] of surfaces.current) {
      const group = groups.get(id);
      if (!group) { surface.dispose(); surfaces.current.delete(id); continue; }
      const shape = JSON.stringify(group);
      if (shape === surface.shape) continue;
      surface.shape = shape;
      void runtime.updateWidgets(surface.child, group).then(ok => {
        if (!ok && !surface.child.closed && shape === surface.shape) { surface.shape = undefined; report(); }
      }).catch(report);
    }
  }, [layout, order, runtime, instances, shared]);

  if (!displays.length) return null;
  return order.map((id, stack) => {
    const item = instances.get(id);
    const profile = data?.profiles.find(p => p.id === item?.projectId);
    const entry = layout.get(id);
    if (!entry || !item || !profile?.shell) return null;
    const widget = <DesktopWidget key={id} standalone={standalone} onSlot={onSlot} shared={!!shared} instance={item} profile={profile} scope={scope}
      rect={entry.rect} manualSize={entry.rect.manualSize} display={entry.display} displays={displays} stack={stack}
      pending={data?.projects?.some(p => p.id === profile.id && p.pending)}
      onReturn={(point, offset) => void (widgets ? widgets.command('layout', { id, patch: workspaceDrop(point, offset, entry.rect, item.shape) })
        : window.electronAPI.desktopWidgetAction({ type: 'return', id, point, offset, width: entry.rect.width, height: entry.rect.height })).catch(report)}
      onMenu={() => void menu(id)}
      onUpdate={() => void window.electronAPI.reviewNativeWidgetUpdate(id).catch(report)}
      onReset={() => void (widgets ? widgets.command('layout', { id, patch: { shape: entry.rect.manualSize ? 'auto' : item.shape ?? 'auto' } })
        : window.electronAPI.desktopWidgetAction({ id, type: 'reset' })).catch(report)}
      onClose={() => void (widgets ? widgets.command('layout', { id, patch: { collapsed: true } })
        : window.electronAPI.desktopWidgetAction({ id, type: 'close' })).catch(report)}
      onRaise={() => setOrder(previous => previous.at(-1) === id ? previous : [...previous.filter(k => k !== id), id])}
      onBounds={(rect, manualSize, final) => {
        const next = position(displays, { ...rect, manualSize: manualSize ?? entry.rect.manualSize },
          final && (shared ? !desktopGripVisible(displays, rect) : manualSize === undefined) ? undefined : entry.display);
        if (shared) next.display = shared;
        setLayout(previous => new Map(previous).set(id, next));
        if (final) void window.electronAPI.desktopWidgetBounds(scope, id, next.rect).catch(report);
      }} />;
    if (native) return widget;
    let host = hosts.current.get(id);
    if (!host) {
      host = document.createElement('div');
      host.style.display = 'contents';
      hosts.current.set(id, host);
    }
    return createPortal(widget, host, id);
  });
}
