import type { WidgetWorkspace } from '../lib/widget-workspace';
import { localWidgetSpeechSource } from '../lib/native-widget-speech';
import { themeNotifications } from './NotificationHost';
import { useRendererRecovery } from './RendererRecovery';
import {
  floatingWidgetSize,
  visibleWidgetDock,
  widgetSideBulgeBounds,
  widgetDragInstances,
  WIDGET_DOCKS,
  widgetLayoutSize, workspaceDrop, measureWidgetDocks, widgetDropTarget,
  type WidgetBounds,
  layoutHeaderWidgets,
  WIDGET_ARRANGEMENT_EVENT,
  OPEN_WIDGET_SETTINGS_EVENT,
  reportWidgetArrangement,
  setWidgetArrangement,
  widgetArrangementActive,
} from "../lib/widget-arrangement";
import { createWidgetMotion } from "../lib/widget-motion";
import { DesktopContext } from './DesktopLayer';
import { useWidgetPlacementMenu } from './WidgetWindowControls';
import { type Box } from '../../interactive/spatial';
import type { PositionedSurface } from '../lib/desktop-runtime';
import { resolveWidgetShapeSize } from "../../main/widget-shape";
import { widgetPalette, widgetShellState } from "../lib/widget-shell-state";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { WidgetPlacementMenu, type WidgetMenuAnchor } from "./WidgetPlacementMenu";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useMotionValue,
  type MotionValue,
} from "framer-motion";
import {
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import { DragMonitor, dragPointer, outsideDrop, useWindowDrops } from "./ChatWindows";
import { WindowChoices } from "./ChatWindowPicker";
import { isWidgetPane, widgetPaneId, widgetWindowHit, type Placement } from "../lib/chat-windows";
import { EmbeddedWidget } from "./EmbeddedWidget";
import { useWidgets } from "../lib/widgets";
import { useAuth } from "../lib/auth";
import { THEME_CHANGE_EVENT } from "../lib/theme";
import { APPEARANCE_STYLE_EVENT } from "../lib/appearance-runtime";
import type { WidgetInstance } from "../../main/widgets";
import type { AppearanceProfile } from "../lib/appearance-schema";
import type { AppearanceShellState } from "../../main/appearance-shell-types";
import s from "./WidgetsHost.module.scss";
import desktop from "./DesktopWidget.module.scss";
import native from "../NativeWidgetApp.module.scss";
import { WidgetPreviewController } from "./WidgetPreview";
import { WidgetUpdateButton } from './WidgetUpdateButton';
import { openWidgetPreview } from '../lib/widget-preview';
import { WidgetCaptureController } from './WidgetCaptureController';
import { WidgetWorkspaceContext } from "../lib/widget-workspace-context";
import { createPaneHost } from './PaneSlot';
import { mountThemeWidget, useThemeWidgetSlots } from '../lib/theme-widget-slots';

// Slow the change of shape, leaving free pointer tracking immediate.
const dockSpring = { stiffness: 160, damping: 22, clamp: true };
const expandSpring = { stiffness: 245, damping: 27, clamp: true };

type WidgetHostProps = { bridge?: WidgetWorkspace; loadWidgets?: boolean };
type WidgetDragPoint = { x: number; y: number; screen?: { x: number; y: number } };
type Pickup = { x: number; y: number; width: number; height: number; offsetX: number; offsetY: number; zoom: number };

export function WidgetsHost({ bridge, loadWidgets = true }: WidgetHostProps = {}) {
  const recovery = useRendererRecovery();
  const widgets = useWidgets(loadWidgets && recovery.ready && !recovery.safeMode);

  if (!recovery.ready || recovery.safeMode) return null;
  const hasEmbedded = widgets.data?.instances.some(item => !item.overlayOnly && !['tray', 'taskbar'].includes(item.placement));
  return <WidgetWorkspaceContext.Provider value={bridge}>
    {hasEmbedded && <WidgetsHostContent loadWidgets={false} />}
    <WidgetPreviewController />
    <WidgetCaptureController />
  </WidgetWorkspaceContext.Provider>;
}
function WidgetsHostContent({ loadWidgets }: { loadWidgets: boolean }) {
  // Read the optimistic layout in the same render that removes the drag preview.
  const widgets = useWidgets(loadWidgets);
  const workspace = React.useContext(WindowChoices)!;
  const themeSlots = useThemeWidgetSlots();
  const windowDrops = useWindowDrops();
  const inPane = (id: string) => workspace.openIds.includes(widgetPaneId(id));
  const { user } = useAuth();
  const { t } = useTranslation();
  const [editing, setEditing] = useState(widgetArrangementActive),
    [error, setError] = useState(""),
    [over, setOver] = useState<{ placement: string; beforeId?: string } | null>(
      null,
    ),
    [dragged, setDragged] = useState<WidgetInstance | null>(null),
    [slots, setSlots] = useState<Record<string, Element | null>>({});
  const instances = (widgets.data?.instances ?? []).filter(
    instance => !instance.overlayOnly && instance.placement !== "tray" && instance.placement !== "taskbar",
  );
  const anchors = useRef(new Map<string, HTMLElement>());
  const startPoint = useRef<Pickup>({ x: 0, y: 0, width: 0, height: 0, offsetX: 0, offsetY: 0, zoom: 1 });
  const dragPoint = useMotionValue<WidgetDragPoint>({ x: 0, y: 0 });
  const dragging = !!dragged;
  const previewInstances = widgetDragInstances(
    instances,
    dragged?.id,
    over,
    startPoint.current,
  );
  useEffect(() => {
    const toggle = (event: Event) =>
      setEditing((event as CustomEvent<boolean>).detail === true);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setEditing(false);
      }
    };
    window.addEventListener(WIDGET_ARRANGEMENT_EVENT, toggle);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener(WIDGET_ARRANGEMENT_EVENT, toggle);
      window.removeEventListener("keydown", escape);
    };
  }, []);
  useEffect(() => reportWidgetArrangement(editing), [editing]);
  useEffect(() => {
    setDragged(null);
    setOver(null);
  }, [widgets.scope]);
  const change = (id: string, patch: object) =>
    void widgets
      .command("layout", { id, patch })
      .catch((e) => setError(String(e)));
  useEffect(() => {
    const update = () => {
      const next = Object.fromEntries(WIDGET_DOCKS.map(name => [name, visibleWidgetDock(name)]));
      setSlots((old) =>
        Object.keys(next).every((key) => old[key] === next[key]) ? old : next,
      );
    };
    update();
    const observer = new MutationObserver(update);
    // The composer may reveal a gutter after the window resize event, without adding any nodes.
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-widget-left", "data-widget-right"],
    });
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  const dragEnd = (event: DragEndEvent) => {
    setDragged(null);
    setOver(null);
    const pane = event.active.data.current?.paneId;
    const target = event.over?.data.current;
    if (!isWidgetPane(pane) || target?.edge || outsideDrop(event)) return;
    const instance = workspace.widgets.get(pane)?.instance;
    if (!instance) return;
    const fromPane = inPane(instance.id);
    if (fromPane && !target?.placement && !(event.activatorEvent instanceof PointerEvent)) return;
    const place = (patch: object) => fromPane ? workspace.releaseWidget(pane, patch) : change(instance.id, patch);
    const origin = fromPane ? { x: (event.activatorEvent as PointerEvent).clientX, y: (event.activatorEvent as PointerEvent).clientY } : startPoint.current;
    const center = dragPointer(event) ?? {
      x: (origin.x ?? 0) + event.delta.x,
      y: (origin.y ?? 0) + event.delta.y,
    };
    const header =
      target?.placement === "top" ? slots.top?.getBoundingClientRect() : null;
    const beforeId =
      target?.beforeId === instance.id ? over?.beforeId : target?.beforeId;
    if (target?.placement) {
      place({
        placement: target.placement,
        ...(header
          ? {
              dockPosition: Math.max(
                0,
                Math.min(
                  1,
                  (center.x - header.left) / Math.max(1, header.width),
                ),
              ),
            }
          : {}),
        ...(target.placement !== "top" && beforeId ? { beforeId } : {}),
      });
      return;
    }
    const size = fromPane ? floatingWidgetSize(instance, { width: innerWidth, height: innerHeight }) : null;
    place({
      placement: "floating",
      x: Math.max(0, center.x - (size ? size.width / 2 : startPoint.current.offsetX)),
      y: Math.max(42, center.y - (size ? size.height / 2 : startPoint.current.offsetY)),
    });
  };
  const render = (items: WidgetInstance[]) =>
    items.map((instance) => {
      const profile = widgets.data?.profiles.find(
        (p) => p.id === instance.projectId,
      );
      const widget = workspace.widgets.get(widgetPaneId(instance.id));
      const outside = instances.some(i => i.id === instance.id && i.placement === "desktop");
      const slot = themeSlots.get(instance.id)?.child;
      return (
        profile && (widget || outside) && (
          <WidgetWindow
            key={widgets.scope + ":" + instance.id}
            instance={instance}
            host={inPane(instance.id) ? widget?.host : undefined}
            themeSlot={slot && !slot.closed ? slot.document.body : undefined}
            pane={inPane(instance.id)}
            windowDrops={windowDrops}
            onDock={async placement => {
              const id = widgetPaneId(instance.id);
              if (!placement) return workspace.dockTool(id);
              // Desktop instances join the workspace catalogue once returned.
              if (outside) await widgets.command('layout', { id: instance.id, patch: { placement: 'floating' } });
              workspace.addWindow(id, placement);
            }}
            pickup={startPoint.current}
            previewDock={!!over && instance.id === dragged?.id && !inPane(instance.id)}
            onPlace={(patch, dropPoint) => void widgets.command('layout', {
              id: instance.id, patch, dropAtCursor: !!dropPoint, dropPoint,
            }).catch(() => setError(t('workspace.storageError')))}
            onSpatialMove={(start, target, beforeId) => {
              if (!start) { setDragged(null); setOver(null); return; }
              startPoint.current = start;
              setDragged(instance);
              setOver(previous => previous?.placement === target && (beforeId === instance.id || previous?.beforeId === beforeId)
                ? previous : target ? { placement: target, beforeId } : null);
            }}
            profile={profile}
            pending={!!widget?.pending}
            scope={widgets.scope}
            anchors={anchors.current}
            editing={editing}
            dragging={dragging}
            dragPoint={dragPoint}
            held={instance.id === dragged?.id && !inPane(instance.id)}
            change={(patch) => inPane(instance.id) && 'placement' in patch
              ? workspace.releaseWidget(widgetPaneId(instance.id), patch) : change(instance.id, patch)}
            onRemove={() => { void widgets.command('remove', { id: instance.id }).catch(e => setError(String(e))); }}
          />
        )
      );
    });
  const renderAnchors = (items: WidgetInstance[]) => items.map((instance) => {
    const size = resolveWidgetShapeSize(instance, instance.shape);
    return <div
      key={instance.id}
      className={s.anchor}
      ref={(node) => {
        if (node) anchors.current.set(instance.id, node);
        else anchors.current.delete(instance.id);
      }}
      style={instance.placement === "panel" ? {
        width: `min(${size.width}px, max(64px, 100vw - 116px))`,
        height: instance.collapsed ? 36 : `min(${size.height}px, max(40px, 100vh - 140px))`,
      } : undefined}
    />;
  });
  if (!user || !instances.length) return null;
  // A window follows its own spring. Only reserve its destination in the inline dock.
  const anchored = previewInstances.filter(item => !inPane(item.id) || (over && item.id === dragged?.id));
  return createPortal(
    <>
    <DragMonitor
      onDragMove={(event) => {
        if (!dragged) return;
        dragPoint.set(dragPointer(event) ?? {
          x: startPoint.current.x + event.delta.x,
          y: startPoint.current.y + event.delta.y,
        });
      }}
      onDragStart={(event) => {
        const pane = event.active.data.current?.paneId;
        if (!isWidgetPane(pane)) return;
        const instance = workspace.widgets.get(pane)?.instance;
        if (!instance) return;
        const rect = document
          .getElementById("widget-surface-" + instance.id)
          ?.getBoundingClientRect();
        if (!rect) return;
        const pointer = event.activatorEvent as PointerEvent;
        const x = pointer.clientX ?? rect.left + rect.width / 2;
        const y = pointer.clientY ?? rect.top + rect.height / 2;
        const undocking = instance.placement !== "floating" && !inPane(instance.id);
        const { width, height } = undocking
          ? floatingWidgetSize(instance, { width: innerWidth, height: innerHeight })
          : rect;
        // Dock grips sit outside the card. Expand under the pointer, within the window.
        // An already floating card keeps the exact point where it was grabbed.
        startPoint.current = {
          x, y, width, height,
          offsetX: undocking ? Math.min(x, Math.max(width / 2, x + width - innerWidth)) : x - rect.left,
          offsetY: undocking ? Math.min(y - 42, Math.max(height / 2, y + height - innerHeight)) : y - rect.top,
          zoom: window.electronAPI.getZoomFactor(),
        };
        dragPoint.set({ x, y });
        setDragged(instance);
      }}
      onDragOver={(event) => {
        if (!isWidgetPane(event.active.data.current?.paneId)) return;
        const data = event.over?.data.current;
        setOver((previous) => {
          if (!data?.placement) return null;
          if (
            data.beforeId === event.active.id &&
            previous?.placement === data.placement
          )
            return previous;
          return { placement: data.placement, beforeId: data.beforeId };
        });
      }}
      onDragCancel={() => {
        setDragged(null);
        setOver(null);
      }}
      onDragEnd={dragEnd}
    />
      <aside className={s.panel}>
        {renderAnchors(anchored.filter((i) => i.placement === "panel"))}
      </aside>
      {WIDGET_DOCKS.map(
        (placement) =>
          slots[placement] &&
          createPortal(
            <WidgetDock
              placement={placement}
              editing={dragging}
              hovering={over?.placement === placement}
              activeId={dragged?.id}
              point={dragPoint}
              items={anchored.filter((i) => i.placement === placement)}
              render={renderAnchors}
            />,
            slots[placement]!,
            placement,
          ),
      )}
      {/* Dock refs must be attached before a window measures its anchor in a layout effect. */}
      {render(dragged && !inPane(dragged.id) ? previewInstances : instances)}
      {error && (
        <div className={s.error} role="alert" onClick={() => setError("")}>
          {error}
        </div>
      )}
    </>,
    document.body,
  );
}
const noSubscription = () => () => {};
function WidgetWindow({
  instance, host, pane: workspacePane, themeSlot, windowDrops, onDock, onPlace, onSpatialMove,
  profile,
  pending,
  scope,
  editing,
  dragging,
  change,
  onRemove,
  pickup,
  previewDock,
  dragPoint,
  held,
  anchors,
}: {
  instance: WidgetInstance;
  host?: HTMLElement;
  pane: boolean;
  themeSlot?: HTMLElement;
  windowDrops: ReturnType<typeof useWindowDrops>;
  onDock: (placement?: Placement) => Promise<void>;
  pickup: Pickup;
  previewDock: boolean;
  onPlace: (patch: object, dropPoint?: { x: number; y: number; offset: { x: number; y: number } }) => void;
  onSpatialMove: (start?: Pickup, target?: string, beforeId?: string) => void;
  profile: AppearanceProfile;
  pending: boolean;
  scope: string;
  editing: boolean;
  dragging: boolean;
  change: (patch: object) => void;
  onRemove: () => void;
  dragPoint: MotionValue<WidgetDragPoint>;
  held: boolean;
  anchors: Map<string, HTMLElement>;
}) {
  const { t } = useTranslation(),
    box = useRef<HTMLElement | null>(null),
    toolbarBox = useRef<HTMLDivElement | null>(null),
    contentBox = useRef<HTMLDivElement | null>(null),
    [error, setError] = useState(""),
    [revision, restart] = useState(0),
    [viewport, setViewport] = useState({
      width: window.innerWidth,
      height: window.innerHeight,
    }),
    [palette, setPalette] = useState<Record<string, string>>({}),
    [measured, setMeasured] = useState({
      width: instance.width,
      height: instance.height,
    });
  // Keep the React portal target independent of both the workspace pane and the theme.
  const [surface] = useState(createPaneHost);
  const dragMotion = held ? dragPoint : undefined;
  const pane = workspacePane || !!themeSlot;
  const inPanel = !pane && !dragMotion && instance.placement === "panel";
  const runtime = React.useContext(DesktopContext);
  const external = instance.placement === 'desktop';
  const [bounds, setBounds] = useState<Box>();
  const [gesture, setGesture] = useState<Box>();
  const stop = useRef<() => void>(undefined);
  const menuFor = useWidgetPlacementMenu();
  const views = React.useSyncExternalStore(runtime?.subscribePlacement ?? noSubscription, () => runtime?.surfacesFor(instance.id));
  const spatial = gesture ?? (external ? bounds : undefined);
  const screenView = !previewDock && spatial ? views?.[0] : undefined;
  const zoom = window.electronAPI.getZoomFactor();
  useLayoutEffect(() => {
    if (!external || instance.collapsed || gesture) return;
    let live = true;
    void window.electronAPI.desktopWidgetBounds(scope, instance.id)
      .then(rect => { if (live && rect) setBounds(rect); })
      .catch(() => { if (live) setError(t('workspace.windowFailed')); });
    return () => { live = false; };
  }, [scope, instance.id, external, instance.collapsed, instance.width, instance.height, instance.shape, zoom, !!gesture]);
  useLayoutEffect(() => () => {
    stop.current?.();
    runtime?.remove(instance.id);
  }, [runtime, instance.id]);
  useLayoutEffect(() => {
    if (spatial && !previewDock && !instance.collapsed && !pane) runtime?.project(instance.id, spatial, !!gesture, !external);
    else runtime?.remove(instance.id);
  }, [runtime, spatial, gesture, external, previewDock, instance.collapsed, pane, instance.id]);
  useLayoutEffect(() => {
    const child = themeSlot?.ownerDocument.defaultView;
    if (child && !child.closed) return mountThemeWidget(child, surface);
    const parent = screenView?.host ?? (workspacePane ? host : inPanel ? anchors.get(instance.id) : document.body);
    parent?.appendChild(surface);
    return () => { if (surface.parentElement === parent) surface.remove(); };
  }, [surface, themeSlot, workspacePane, host, inPanel, anchors, instance.id, screenView?.host]);
  const inline = !pane && (WIDGET_DOCKS as readonly string[]).includes(
    instance.placement,
  );
  const [hovered, setHovered] = useState(false),
    hoverSources = useRef({ surface: false, toolbar: false, focus: false }),
    [anchorBounds, setAnchorBounds] = useState<{
      left: number;
      top: number;
      width: number;
      height: number;
    } | null>(null),
    [toolbar, setToolbar] = useState({ top: 0, left: 0, edge: "top" }),
    enter = useRef<ReturnType<typeof setTimeout>>(undefined),
    leave = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [settling, setSettling] = useState(false);
  // Only a native desktop projection is clipped to the widget rectangle.
  const inside = !!screenView;
  const positionToolbar = useCallback(() => {
    const bounds = box.current?.getBoundingClientRect();
    if (!bounds) return;
    // Floating cards share the dock toolbar. Overlaying the card intercepts
    // clicks on controls such as a game's pause button in the top corner.
    const toolbarWidth = toolbarBox.current?.offsetWidth ?? 36;
    const toolbarHeight = toolbarBox.current?.offsetHeight ?? 24;
    const tall = instance.placement === "floating" && bounds.top < toolbarHeight + 40
      && bounds.bottom + toolbarHeight > innerHeight;
    const leftSide = instance.placement === "composer-left" || (tall && bounds.right + toolbarWidth <= innerWidth);
    const rightSide = instance.placement === "composer-right" || (tall && !leftSide && bounds.left >= toolbarWidth);
    const edge = leftSide ? "right" : rightSide ? "left"
      : instance.placement === "top" || bounds.top < toolbarHeight + 40 ? "bottom" : "top";
    const left = leftSide
      ? bounds.right - 1
      : rightSide
        ? bounds.left - toolbarWidth + 1
        : bounds.left + (bounds.width - toolbarWidth) / 2;
    const top =
      leftSide || rightSide
        ? bounds.top + (bounds.height - toolbarHeight) / 2
        : edge === "top"
          ? bounds.top - toolbarHeight + 1
          : bounds.bottom - 1;
    const next = {
      left: Math.max(0, Math.min(innerWidth - toolbarWidth, left)),
      top: Math.max(0, Math.min(innerHeight - toolbarHeight, top)),
      edge,
    };
    setToolbar((old) =>
      old.top === next.top && old.left === next.left && old.edge === next.edge ? old : next,
    );
  }, [instance.placement]);
  const hover = (
    value: boolean,
    source: "surface" | "toolbar" | "focus" = "surface",
  ) => {
    hoverSources.current[source] = value;
    clearTimeout(leave.current);
    if (!Object.values(hoverSources.current).some(Boolean)) {
      clearTimeout(enter.current);
      leave.current = setTimeout(() => setHovered(false), 180);
      return;
    }
    // The toolbar already stays hidden during movement. Remember entry even
    // while landing, since a stationary pointer won't trigger another enter.
    if (hovered) return;
    clearTimeout(enter.current);
    if (instance.placement === "floating" || external) setHovered(true);
    else enter.current = setTimeout(() => setHovered(true), source === "surface" ? 220 : 0);

  };
  useEffect(() => () => { clearTimeout(enter.current); clearTimeout(leave.current); }, []);
  const openSettings = () => window.dispatchEvent(new CustomEvent(OPEN_WIDGET_SETTINGS_EVENT, {
    detail: { projectId: instance.projectId },
  }));
  const [menu, setMenu] = useState<WidgetMenuAnchor | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  useEffect(() => { if (dragging) closeMenu(); }, [dragging, closeMenu]);
  const widgetMenuKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))) return;
    if (event.target instanceof Element && event.target.matches("input,textarea,select,[contenteditable]:not([contenteditable=false])")) return;
    event.preventDefault();
    const target = event.target instanceof HTMLElement ? event.target : event.currentTarget;
    const bounds = target.getBoundingClientRect();
    setMenu({ x: bounds.left, y: bounds.bottom, target });
  };
  const widgetContextMenu = (event: React.MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.currentTarget.ownerDocument.getSelection()?.toString()) return;
    if (event.nativeEvent.composedPath().some(node => node instanceof Element &&
      node.matches('input,textarea,select,a[href],[contenteditable]:not([contenteditable="false"])'))) return;
    event.preventDefault();
    if (screenView) return menuFor(instance.id);
    setMenu({ x: event.clientX, y: event.clientY, target: box.current ?? event.currentTarget });
  };
  useLayoutEffect(() => {
    if (pane || dragging || settling || (!editing && !hovered)) return;
    positionToolbar();
    window.addEventListener("resize", positionToolbar);
    return () => window.removeEventListener("resize", positionToolbar);
  }, [
    positionToolbar, pane,
    measured.width,
    measured.height,
    toolbar.edge,
    editing,
    hovered,
    pending,
    instance.x,
    instance.y,
    instance.placement,
    dragging,
    settling,
    anchorBounds?.left,
    anchorBounds?.top,
    anchorBounds?.width,
    anchorBounds?.height,
  ]);
  useLayoutEffect(() => {
    const node = contentBox.current;
    if (!node) return;
    // Disconnect before moving between documents, then measure in the destination.
    const Observer = node.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
    const observer = new Observer(([entry]) => {
      if (!entry) return;
      const next = {
        width: Math.round(entry.contentRect.width),
        height: Math.round(entry.contentRect.height),
      };
      setMeasured((old) =>
        old.width === next.width && old.height === next.height ? old : next,
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [instance.collapsed, themeSlot, screenView?.host]);
  useEffect(() => {
    const update = () => {
      setViewport({ width: innerWidth, height: innerHeight });
      const next = widgetPalette();
      if (inline) next['--bg-primary'] = next['--bg-secondary'];
      setPalette(next);
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener(THEME_CHANGE_EVENT, update);
    window.addEventListener(APPEARANCE_STYLE_EVENT, update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener(THEME_CHANGE_EVENT, update);
      window.removeEventListener(APPEARANCE_STYLE_EVENT, update);
    };
  }, [inline]);
  const docked = !external && !pane && (previewDock || (!dragMotion && instance.placement !== "floating"));
  const canMoveToDesktop = window.electronAPI.platform === "win32";
  const visible = !instance.collapsed && (!pane || (measured.width > 0 && measured.height > 0));
  useLayoutEffect(() => {
    if (!docked) {
      setAnchorBounds(null);
      return;
    }
    let frame = 0;
    let previous: WidgetBounds | null | undefined;
    const measure = () => {
      const anchor = anchors.get(instance.id);
      // Ignore the miniature's coordinates until the pane lands. The live widget stays mounted.
      const movingPane = anchor?.closest('[data-chat-pane]:is([data-held="true"], [data-settling="true"])');
      const rect = movingPane ? null : anchor?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        if (
          !previous ||
          rect.left !== previous.left ||
          rect.top !== previous.top ||
          rect.width !== previous.width ||
          rect.height !== previous.height
        ) {
          previous = {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          };
          setAnchorBounds(previous);
        }
      } else if (previous !== null) {
        previous = null;
        setAnchorBounds(null);
      }
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [anchors, instance.id, docked, instance.placement]);
  const { width, height } = floatingWidgetSize(instance, viewport);
  const x = Math.max(
      0,
      Math.min(instance.x, Math.max(0, viewport.width - width - 16)),
    ),
    y = Math.max(
      42,
      Math.min(instance.y, Math.max(42, viewport.height - height - 16)),
    );
  const anchor = docked ? anchorBounds : null;
  const positioned = !pane && (!external || !!screenView) && (!docked || !!anchor || !!dragMotion);
  const base = anchor ?? {
    left: x,
    top: y,
    width,
    height: instance.collapsed ? 36 : height,
    ...(dragMotion && { width: pickup.width, height: pickup.height }),
  };
  const reduced = useReducedMotion();
  const movement = useRef<ReturnType<typeof createWidgetMotion>>(undefined);
  const wasDocked = useRef(false);
  useLayoutEffect(() => {
    // A hidden dock has no starting position. Seed the spring from its first measured box.
    // The same card can straddle the window before reaching a dock. Keep
    // its local spring alive while the desktop plane paints the projection.
    if (!box.current || !positioned) return;
    const node = box.current;
    movement.current = createWidgetMotion(node, base, () =>
      setSettling(false),
    );
    return () => {
      movement.current?.stop();
      node.style.translate = "";
      node.style.transform = "";
      movement.current = undefined;
    };
  }, [positioned]);
  useLayoutEffect(() => {
    if (previewDock && !anchor) return;
    const center = dragMotion?.get();
    const target = !anchor && center
      ? { ...base, left: center.x - pickup.offsetX, top: center.y - pickup.offsetY }
      : base;
    const free = !!dragMotion && !docked && !wasDocked.current;
    const transition = docked === wasDocked.current ? undefined : docked ? dockSpring : expandSpring;
    // A parked desktop card already has its screen position. Its saved
    // workspace coordinates only apply when the card returns to Chatter.
    const snap = !!reduced || inPanel || free || (external && !dragMotion);
    setSettling(movement.current?.move(base, target, snap, !!dragMotion, transition) ?? false);
    wasDocked.current = docked;
    // The drag monitor also drives moves without a spatial pointer capture.
    if (dragMotion && !anchor && !stop.current) return dragMotion.on("change", ({ x, y }) =>
      movement.current?.follow(x - pickup.offsetX, y - pickup.offsetY),
    );
  }, [
    dragMotion, positioned, inPanel, external, pickup, previewDock, docked,
    !!anchor,
    base.left,
    base.top,
    base.width,
    base.height,
    reduced,
  ]);
  const moving = dragging || settling;
  const bridge = React.useContext(WidgetWorkspaceContext);
  const notifications = React.useSyncExternalStore(themeNotifications.subscribe, themeNotifications.getSnapshot).state;
  const state: AppearanceShellState = useMemo(
      () => widgetShellState(scope, pane ? { ...instance, placement: "workspace", shape: "auto" } : instance, measured, palette, bridge?.state, notifications),
    [
      scope,
      instance.id,
      instance.projectId,
      instance.placement,
      instance.sizing,
      instance.shape,
      pane,
      bridge?.state,
      notifications,
      measured,
      palette,
    ],
  );
  const body = profile.shell;
  // Layout/query updates must resize the existing view, not restart its code or polling.
  const project = useMemo(
    () =>
      body
        ? { entry: body.entry, files: body.files, assets: body.assets }
        : undefined,
    [profile.id, profile.revision],
  );
  useEffect(() => setError(""), [profile.revision]);
  const docks = useRef<ReturnType<typeof measureWidgetDocks>>(undefined);
  const zones = useRef<ReturnType<typeof windowDrops.measure>>(undefined);
  useLayoutEffect(() => {
    if (!held) return;
    const measure = () => {
      docks.current = measureWidgetDocks();
      zones.current = windowDrops.measure();
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const name of WIDGET_DOCKS) {
      const slot = visibleWidgetDock(name);
      if (slot) observer.observe(slot);
    }
    window.addEventListener('resize', measure);
    const invalidate = () => { zones.current = undefined; };
    window.addEventListener('scroll', invalidate, true);
    return () => {
      window.removeEventListener('scroll', invalidate, true);
      zones.current = undefined;
      docks.current = undefined;
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [held, instance.placement, previewDock]);
  const startMoving = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!runtime || !box.current || event.button !== 0 || !event.isPrimary || stop.current) return;
    event.preventDefault();
    event.stopPropagation();
    const id = instance.id;
    let lastTarget: string | undefined, projected = !!screenView;
    const end = () => {
      stop.current = undefined;
      docks.current = undefined;
      zones.current = undefined;
      windowDrops.preview?.();
      setGesture(undefined);
      onSpatialMove();
    };
    stop.current = runtime.drag(event.nativeEvent, box.current, screenView, docked ? { width, height, offset: { x: width / 2, y: 12 } } : undefined,
      async (sample, offset) => {
        if (!sample || !offset) return end();
        const { rect: next, position: pos, local, inside: within, released } = sample;
        const start = { ...local, width: next.width / zoom, height: next.height / zoom,
          offsetX: offset.x / zoom, offsetY: offset.y / zoom, zoom };
        // Follow from the first captured sample, before React commits "held".
        // A dock owns the spring until its anchor has been released.
        if (!wasDocked.current) movement.current?.follow(local.x - start.offsetX, local.y - start.offsetY);
        dragPoint.set({ ...local, screen: pos });
        const dest = within ? widgetDropTarget(local, docks.current ??= measureWidgetDocks()) : undefined;
        const placement = within && !dest
          ? (zones.current ??= windowDrops.measure()).find(zone => widgetWindowHit(local, zone.placement, zone.rect))?.placement
          : undefined;
        const target = dest?.id ?? (placement ? placement.target + ':' + placement.edge : within ? 'floating' : 'outside');
        if (target !== lastTarget) {
          lastTarget = target;
          windowDrops.preview?.(within && !dest ? { id: widgetPaneId(id), placement } : undefined);
          onSpatialMove(start, dest?.placement, dest?.beforeId);
        }
        if (sample.projected || projected || released) {
          projected = sample.projected;
          setGesture(projected || released ? next : undefined);
        }
        if (!released) return;
        try {
          const hit = within && external ? await runtime.dropTarget(id, pos) : within && local;
          // The query cache applies the layout synchronously and rolls it back on failure.
          // Release the grip in this event, independently of the persistence round trip.
          if (hit && placement) await onDock(placement);
          else if (hit) onPlace(workspaceDrop(hit, offset, next, instance.shape));
          else if (external) {
            const saved = await window.electronAPI.desktopWidgetBounds(scope, instance.id, next);
            setBounds(saved ?? next);
          } else {
            setBounds(next);
            onPlace({ placement: 'desktop', ...widgetLayoutSize(start, instance.shape) }, { ...pos, offset });
          }
        } catch { setError(t('workspace.windowFailed')); }
        finally { end(); }
      });
  };
  const displayStyle = (v: PositionedSurface) => ({
    zoom, left: v.rect.x / zoom, top: v.rect.y / zoom,
    width: v.rect.width / zoom, height: v.rect.height / zoom, zIndex: gesture ? 180 : 66,
  });
  const renderCard = (projection?: PositionedSurface, replica?: React.ReactNode): React.ReactElement => (
      <section
        ref={projection ? undefined : box}
        data-desktop-widget={screenView ? instance.id : undefined}
        data-widget-pane={pane || undefined}
        className={`${s.window} ${docked ? s.docked : ""} ${inline ? s.inline : ""}`}
        id={"widget-surface-" + instance.id}
        data-widget-instance={instance.id}
        data-widget-presentation="live"
        data-widget-held={!!dragMotion}
        data-widget-update={pending && !moving || undefined}
        data-widget-hovered={hovered || editing || undefined}
        data-editing={editing}
        onPointerEnter={() => !pane && hover(true)}
        onPointerLeave={() => hover(false)}
        onContextMenu={themeSlot ? undefined : widgetContextMenu}
        tabIndex={0}
        aria-label={instance.name}
        onKeyDown={themeSlot ? undefined : widgetMenuKeyDown}
        onFocus={event => { if (event.target.matches(":focus-visible")) hover(true, "focus"); }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget) && !toolbarBox.current?.contains(event.relatedTarget))
            hover(false, "focus");
        }}
        style={pane ? undefined : {
          display: positioned ? "flex" : "none",
          ...(screenView ? displayStyle(projection ?? screenView) : inPanel ? { width: "100%", height: "100%" } : base),
          zIndex: dragMotion ? 180 : undefined,
          resize:
            !moving &&
            (editing || hovered) &&
            !docked &&
            !instance.collapsed
              ? "both"
              : "none",
        }}
        onPointerUp={() => {
          if (
            !moving &&
            (editing || hovered) &&
            !docked && !pane && !projection &&
            box.current &&
            !instance.collapsed
          ) {
            const rect = box.current.getBoundingClientRect();
            if (
              Math.abs(rect.width - (screenView?.rect.width ?? width)) > 1 ||
              Math.abs(rect.height - (screenView?.rect.height ?? height)) > 1
            )
              change({ width: Math.round(rect.width / (screenView ? zoom : 1)),
                height: Math.round(rect.height / (screenView ? zoom : 1)), sizing: "fixed", shape: "auto" });
          }
        }}
      >
        {pending && !moving && !pane && !instance.collapsed &&
          <WidgetUpdateButton className={s.draftButton} onClick={() => openWidgetPreview({ scope, projectId: instance.projectId })} />}
        {!instance.collapsed && (
          <div ref={projection ? undefined : contentBox} className={s.content}>
            {replica ?? (error ? (
              <div role="alert">
                <p>{error}</p>
                <button
                  onClick={() => {
                    setError("");
                    restart((n) => n + 1);
                  }}
                >
                  {t("widgets.restart")}
                </button>
              </div>
            ) : (
              body && project && (
                <EmbeddedWidget
                  key={profile.revision + ":" + revision}
                  projections={screenView && views && views.length > 1 ? view =>
                    views.slice(1).map(v => createPortal(renderCard(v, view), v.host, v.display.id)) : undefined}
                  scope={scope}
                  instanceId={instance.id}
                  project={project}
                  state={state}
                  bridge={bridge}
                  speechSource={localWidgetSpeechSource}
                  onNotificationAction={action => themeNotifications.execute(action)}
                  visible={visible}
                  onFailure={setError}
                  hostSize={measured}
                  fillShape
                />
              )
            ))}
          </div>
        )}
      </section>
  );
  return (
    <>
      {createPortal(renderCard(), surface)}
      <AnimatePresence>{menu && <WidgetPlacementMenu
        anchor={menu}
        placement={pane ? "workspace" : instance.placement}
        onDock={onDock}
        shape={instance.shape ?? "auto"}
        onShape={shape => change({ shape })}
        onChange={placement => change({ placement })}
        onSettings={openSettings}
        onRemove={onRemove}
        onClose={closeMenu}
      />}</AnimatePresence>
      {createPortal(
        <AnimatePresence>
          {positioned &&
            (hovered || editing || !!dragMotion || !!screenView) && (
              <motion.div
                key={instance.id}
                ref={toolbarBox}
                data-native-overlay={dragging || settling ? undefined : true}
                className={inside ? desktop.overlay : s.hoverToolbar}
                data-edge={toolbar.edge}
                data-compact={!inside && !editing && !canMoveToDesktop && !pending || undefined}
                style={{
                  ...(screenView ? { ...displayStyle(screenView), height: undefined, zIndex: 190 } :
                    { top: toolbar.top, left: toolbar.left }),
                  pointerEvents: inside || dragging || settling ? "none" : "auto",
                }}
                initial={{ opacity: 0 }}
                animate={{ opacity: dragging || settling || (screenView && !editing && !hovered) ? 0 : 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reduced ? 0 : 0.12 }}
                onContextMenu={widgetContextMenu}
                onKeyDown={widgetMenuKeyDown}
                onFocus={event => { if (event.target.matches(":focus-visible")) hover(true, "focus"); }}
                onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) hover(false, "focus");
                }}
                onPointerEnter={() => hover(true, "toolbar")}
                onPointerLeave={() => hover(false, "toolbar")}
              >
                <WidgetGrip inside={inside} start={runtime && canMoveToDesktop ? startMoving : undefined} id={instance.id} label={t("widgets.drag")} />
                <div className={inside ? `${native.controls} ${desktop.tools}` : s.actions}>
                {pending && instance.collapsed && <WidgetUpdateButton onClick={() => openWidgetPreview({ scope, projectId: instance.projectId })} />}
                {canMoveToDesktop && !external && <button
                  type="button"
                  className={inside ? native.return : undefined}
                  aria-label={t("widgets.moveToDesktop")}
                  title={t("widgets.moveToDesktop")}
                  onClick={() => change({ placement: "desktop" })}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                    <rect x="1.5" y="2" width="13" height="9.5" rx="1.2" />
                    <path d="M8 11.5v2.5m-3 0h6M8 4v5m-2.5-2.5h5" />
                  </svg>
                </button>}
                {editing && <><span>{instance.name}</span>
                <button
                  className={inside ? native.return : undefined}
                  aria-label={t("widgets.configure")}
                  title={t("widgets.configure")}
                  onClick={openSettings}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  >
                    <path d="M4 7h16M4 17h16" />
                    <circle cx="8" cy="7" r="3" fill="var(--bg-primary)" />
                    <circle cx="16" cy="17" r="3" fill="var(--bg-primary)" />
                  </svg>
                </button></>}
                </div>
              </motion.div>
            )}
        </AnimatePresence>,
        surface,
      )}
    </>
  );
}

// The sensor measures the stationary grip. Its deltas stay independent of the
// size and position of the animated surface, including during keyboard drags.
function WidgetGrip({ id, label, start, inside }: { id: string; label: string; inside: boolean; start?: React.PointerEventHandler<HTMLButtonElement> }) {
  const { setNodeRef, setActivatorNodeRef, listeners, attributes } =
    useDraggable({ id, data: { paneId: widgetPaneId(id), floating: true } });
  const register = useCallback(
    (node: HTMLButtonElement | null) => {
      setNodeRef(node);
      setActivatorNodeRef(node);
    },
    [setNodeRef, setActivatorNodeRef],
  );
  return (
    <button
      ref={register}
      {...listeners}
      {...attributes}
      onPointerDown={start ?? (event => listeners?.onPointerDown?.(event))}
      className={inside ? native.drag : s.grip}
      aria-label={label}
      title={label}
    >
      <i aria-hidden="true" />
    </button>
  );
}

function WidgetDock({
  placement,
  editing,
  hovering,
  activeId,
  point,
  items,
  render,
}: {
  placement: (typeof WIDGET_DOCKS)[number];
  editing: boolean;
  hovering: boolean;
  activeId?: string;
  point: MotionValue<{ x: number; y: number }>;
  items: WidgetInstance[];
  render: (items: WidgetInstance[]) => React.ReactNode;
}) {
  const drop = useDroppable({ id: "dock-" + placement, data: { placement } });
  const reduced = useReducedMotion(),
    node = useRef<HTMLDivElement | null>(null);
  const [available, setAvailable] = useState(0);
  useLayoutEffect(() => {
    const element = node.current;
    if (!element) return;
    // Use the same fractional width on first layout and on subsequent resizes.
    const observer = new ResizeObserver(([entry]) =>
      setAvailable(entry.contentRect.width),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [offset, setOffset] = useState(0);
  const [sideBulge, setSideBulge] = useState<WidgetBounds | null>(null);
  useLayoutEffect(() => {
    const element = node.current;
    if (!hovering || !element) return;
    if (placement !== "top") {
      const target = Array.from(element.children).find(
        child => (child as HTMLElement).dataset.widgetDockItem === activeId,
      );
      const composer = element.closest("[data-chat-composer-dock]")?.querySelector<HTMLElement>('[data-appearance-part="composer"]');
      if (!target || !composer) {
        setSideBulge(null);
        return;
      }
      const measure = () => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(composer);
        const radius = placement === "composer-left" ? style.borderTopLeftRadius : style.borderTopRightRadius;
        const bounds = widgetSideBulgeBounds(target.getBoundingClientRect(), composer.getBoundingClientRect(), parseFloat(radius) || 0);
        const next = bounds && { ...bounds, left: bounds.left - rect.left, top: bounds.top - rect.top };
        setSideBulge(previous => previous && next && previous.left === next.left && previous.top === next.top
          && previous.width === next.width && previous.height === next.height ? previous : next);
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(target);
      observer.observe(composer);
      return () => observer.disconnect();
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      const { x } = point.get();
      const value = (x - rect.left) / Math.max(1, rect.width);
      setOffset(Math.max(0, Math.min(1, value)));
    };
    update();
    const unsubscribe = point.on("change", () => {
      if (!frame) frame = requestAnimationFrame(update);
    });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      unsubscribe();
      observer.disconnect();
      window.removeEventListener("resize", update);
      cancelAnimationFrame(frame);
    };
  }, [point, hovering, placement, available, activeId, items]);
  const positions =
    placement === "top"
      ? layoutHeaderWidgets(
          hovering
            ? items.map((item) =>
                item.id === activeId ? { ...item, dockPosition: offset } : item,
              )
            : items,
          available,
        )
      : [];
  const activePosition = positions.find((item) => item.id === activeId);
  return (
    <div
      ref={(element) => {
        node.current = element;
        drop.setNodeRef(element);
      }}
      className={`${s.dock} ${placement === "top" ? s.headerDock : s.sideDock}`}
      data-dock-active={items.length > 0 || editing}
    >
      {placement === "top" ? (
        <motion.svg
          data-widget-bulge
          aria-hidden="true"
          className={s.dockBulge}
          viewBox="0 0 320 24"
          preserveAspectRatio="none"
          initial={false}
          animate={{
            x: (activePosition?.left ?? 0) - 24,
            width: (activePosition?.width ?? 160) + 48,
            opacity: hovering ? 1 : 0,
            scaleY: hovering ? 1 : 0,
          }}
          transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 440, damping: 32, mass: 0.55 }}
        >
          <path d="M0 0H320C278 0 286 24 240 24H80C34 24 42 0 0 0Z" />
        </motion.svg>
      ) : (
        <motion.svg
          data-widget-bulge
          aria-hidden="true"
          className={s.dockBulge}
          viewBox="0 0 10 100"
          preserveAspectRatio="none"
          style={{ ...sideBulge, transformOrigin: placement === "composer-left" ? "100% 50%" : "0% 50%" }}
          initial={false}
          animate={{ opacity: hovering && sideBulge ? 1 : 0, scaleY: hovering ? 1 : 0, scaleX: hovering ? 1 : 0.5 }}
          transition={reduced ? { duration: 0 } : { duration: 0.16, ease: "easeOut" }}
        >
          <path d="M0 0C4 0 0 25 5 25S6 0 10 0V100C6 100 10 75 5 75S4 100 0 100Z" />
        </motion.svg>
      )}
      {items.map((item) => (
        <DockTarget
          key={item.id}
          id={item.id}
          placement={placement}
          position={
            placement === "top"
              ? positions.find((p) => p.id === item.id)
              : undefined
          }
        >
          {render([item])}
        </DockTarget>
      ))}
    </div>
  );
}
function DockTarget({
  id,
  placement,
  children,
  position,
}: {
  position?: { left: number; width: number };
  id: string;
  placement: string;
  children: React.ReactNode;
}) {
  const drop = useDroppable({
    id: "dock-item-" + id,
    disabled: placement === "top",
    data: { placement, beforeId: id },
  });
  return (
    <div
      ref={drop.setNodeRef}
      className={s.dockItem}
      data-widget-dock-item={id}
      style={
        position
          ? {
              position: "absolute",
              top: 0,
              bottom: 0,
              left: position.left,
              width: position.width,
            }
          : undefined
      }
    >
      {children}
    </div>
  );
}
