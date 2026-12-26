import type { WidgetWorkspace } from '../lib/widget-workspace';
import { localWidgetSpeechSource } from '../lib/native-widget-speech';
import { themeNotifications } from './NotificationHost';
import { useRendererRecovery } from './RendererRecovery';
import {
  widgetSideBulgeBounds,
  widgetDragInstances,
  WIDGET_DOCKS,
  widgetTransferSize,
  type WidgetBounds,
  layoutHeaderWidgets,
  WIDGET_ARRANGEMENT_EVENT,
  OPEN_WIDGET_SETTINGS_EVENT,
  reportWidgetArrangement,
  setWidgetArrangement,
  widgetArrangementActive,
} from "../lib/widget-arrangement";
import { createWidgetMotion } from "../lib/widget-motion";
import { openWidgetDragWindow } from "../lib/widget-drag-window";
import { resolveWidgetShapeSize, WIDGET_MIN_SIZE } from "../../main/widget-shape";
import { widgetFont, widgetShellState } from "../lib/widget-shell-state";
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
import { DragMonitor, dragPointer, outsideDrop } from "./ChatWindows";
import { WindowChoices } from "./ChatWindowPicker";
import { isWidgetPane, widgetPaneId } from "../lib/chat-windows";
import { EmbeddedWidget } from "./EmbeddedWidget";
import { useWidgets } from "../lib/widgets";
import { useAuth } from "../lib/auth";
import { THEME_CHANGE_EVENT } from "../lib/theme";
import { APPEARANCE_STYLE_EVENT } from "../lib/appearance-runtime";
import type { WidgetInstance } from "../../main/widgets";
import type { AppearanceProfile } from "../lib/appearance-schema";
import type { AppearanceShellState } from "../../main/appearance-shell-types";
import s from "./WidgetsHost.module.scss";
import native from '../NativeWidgetApp.module.scss';
import { WidgetPreviewController } from "./WidgetPreview";
import { WidgetUpdateButton } from './WidgetUpdateButton';
import { openWidgetPreview } from '../lib/widget-preview';
import { WidgetCaptureController } from './WidgetCaptureController';
import { DesktopWidgets, type DesktopSlot } from './DesktopWidgets';
import { WidgetWorkspaceContext } from "../lib/widget-workspace-context";
import { createPaneHost } from './PaneSlot';
import { mountThemeWidget, useThemeWidgetSlots } from '../lib/theme-widget-slots';

type WidgetHostProps = { bridge?: WidgetWorkspace; loadWidgets?: boolean };
type WidgetDragPoint = { x: number; y: number; screen?: { x: number; y: number } };
type Pickup = { x: number; y: number; width: number; height: number; offsetX: number; offsetY: number; zoom: number };

export function WidgetsHost({ bridge, loadWidgets = true }: WidgetHostProps = {}) {
  const recovery = useRendererRecovery();
  const widgets = useWidgets(loadWidgets && recovery.ready && !recovery.safeMode);
  if (!recovery.ready || recovery.safeMode) return null;
  const hasEmbedded = widgets.data?.instances.some(item => !item.overlayOnly && !['tray', 'taskbar'].includes(item.placement) && (item.placement !== 'desktop' || !item.collapsed));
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
    instance => !instance.overlayOnly && instance.placement !== "desktop" && instance.placement !== "tray" && instance.placement !== "taskbar",
  );
  const desktop = widgets.data?.instances.filter(i => !i.overlayOnly && i.placement === "desktop" && !i.collapsed) ?? [];
  const [desktopSlots, setDesktopSlots] = useState(new Map<string, HTMLElement>());
  const onSlot = useCallback<DesktopSlot>((id, element) => {
    setDesktopSlots(prev => {
      const next = new Map(prev);
      if (element) next.set(id, element);
      else next.delete(id);
      return next;
    });
  }, []);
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
      const choose = (name: string) =>
        Array.from(
          document.querySelectorAll('[data-widget-dock="' + name + '"]'),
        ).find((node) => node.getClientRects().length > 0) ?? null;
      const next = Object.fromEntries(
        WIDGET_DOCKS.map((name) => [
          name,
          choose(name),
        ]),
      );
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
    const size = instance.shape && instance.shape !== "auto"
      ? resolveWidgetShapeSize(instance, instance.shape, { width: Math.max(32, innerWidth - 32), height: Math.max(32, innerHeight - 140) })
      : instance;
    place({
      placement: "floating",
      x: Math.max(0, center.x - (fromPane ? size.width / 2 : startPoint.current.offsetX)),
      y: Math.max(42, center.y - (fromPane ? size.height / 2 : startPoint.current.offsetY)),
      ...(!fromPane && instance.placement !== "floating" && widgetTransferSize(startPoint.current, instance.shape)),
    });
  };
  const render = (items: WidgetInstance[]) =>
    [...items, ...desktop].map((instance) => {
      const profile = widgets.data?.profiles.find(
        (p) => p.id === instance.projectId,
      );
      const widget = workspace.widgets.get(widgetPaneId(instance.id));
      const outside = instance.placement === "desktop";
      return (
        profile && (
          <WidgetWindow
            key={widgets.scope + ":" + instance.id}
            instance={instance}
            host={outside ? desktopSlots.get(instance.id) : widget?.host}
            themeSlot={outside ? undefined : themeSlots.get(instance.id)?.child}
            pane={!outside && inPane(instance.id)}
            onDock={() => workspace.dockTool(widgetPaneId(instance.id))}
            pickup={startPoint.current}
            previewDock={!!over && instance.id === dragged?.id && !inPane(instance.id)}
            onDetach={point => {
              const grip = startPoint.current;
              workspace.releaseWidget(widgetPaneId(instance.id), {
                placement: "desktop", ...widgetTransferSize(grip, instance.shape, grip.zoom),
              }, { ...point, offset: { x: grip.offsetX * grip.zoom, y: grip.offsetY * grip.zoom } });
            }}
            profile={profile}
            pending={!!widget?.pending}
            scope={widgets.scope}
            anchors={anchors.current}
            editing={editing}
            dragging={dragging}
            dragMotion={instance.id === dragged?.id && !inPane(instance.id) ? dragPoint : undefined}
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
        // The toolbar grip can be above or beside the widget. Its offset is signed.
        startPoint.current = {
          x, y, width: rect.width, height: rect.height, offsetX: x - rect.left, offsetY: y - rect.top,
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
      {desktop.length > 0 && window.electronAPI.platform === "win32" &&
        <DesktopWidgets key={widgets.scope} widgets={widgets} onSlot={onSlot} />}
      {/* Dock refs must be attached before a window measures its anchor in a layout effect. */}
      {render(over && dragged && !inPane(dragged.id) ? previewInstances : instances)}
      {error && (
        <div className={s.error} role="alert" onClick={() => setError("")}>
          {error}
        </div>
      )}
    </>,
    document.body,
  );
}
function WidgetWindow({
  instance, host, pane: workspacePane, themeSlot, onDock, onDetach,
  profile,
  pending,
  scope,
  editing,
  dragging,
  change,
  onRemove,
  pickup,
  previewDock,
  dragMotion,
  anchors,
}: {
  instance: WidgetInstance;
  host?: HTMLElement;
  pane: boolean;
  themeSlot?: Window;
  onDock: () => void;
  pickup: Pickup;
  previewDock: boolean;
  onDetach: (point: { x: number; y: number }) => void;
  profile: AppearanceProfile;
  pending: boolean;
  scope: string;
  editing: boolean;
  dragging: boolean;
  change: (patch: object) => void;
  onRemove: () => void;
  dragMotion?: MotionValue<WidgetDragPoint>;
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
  const desktop = instance.placement === "desktop";
  const pane = desktop || workspacePane || !!themeSlot;
  const inPanel = !pane && !dragMotion && instance.placement === "panel";
  const preview = useRef<ReturnType<typeof openWidgetDragWindow>>(undefined);
  const closePreview = () => {
    preview.current?.close();
    preview.current = undefined;
  };
  useLayoutEffect(() => () => {
    closePreview();
    surface.remove();
  }, [surface]);
  useLayoutEffect(() => {
    if (themeSlot && !themeSlot.closed) return mountThemeWidget(themeSlot, surface);
    const parent = pane ? host : inPanel ? anchors.get(instance.id) : document.body;
    // Keep the live card in the drag window while the first desktop slot opens.
    if (!parent) return;
    if (surface.parentElement !== parent) parent.appendChild(surface);
    if (!dragMotion) closePreview();
  }, [surface, themeSlot, pane, host, inPanel, anchors, instance.id, dragMotion]);
  // The grip stays in Chatter with the active pointer sensor. Only the live
  // portal target follows the pointer across the window boundary.
  useLayoutEffect(() => {
    if (!dragMotion || pane || previewDock || window.electronAPI.platform !== "win32") return;
    const { width, height, offsetX, offsetY, zoom } = pickup;
    const move = ({ x, y, screen }: WidgetDragPoint) => {
      const left = x - offsetX, top = y - offsetY;
      if (!screen || (left >= 0 && top >= 0 && left + width <= innerWidth && top + height <= innerHeight))
        return closePreview();
      preview.current ??= openWidgetDragWindow(surface);
      preview.current?.move({
        x: screen.x - offsetX * zoom, y: screen.y - offsetY * zoom,
        width: width * zoom, height: height * zoom,
      });
    };
    move(dragMotion.get());
    return dragMotion.on("change", move);
  }, [dragMotion, surface, pane, previewDock, pickup]);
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
    [toolbar, setToolbar] = useState({ top: 0, left: 0, edge: "top", width: 0 }),
    enter = useRef<ReturnType<typeof setTimeout>>(undefined),
    leave = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [settling, setSettling] = useState(false);
  const inset = !editing && instance.placement === "floating";
  const positionToolbar = useCallback(() => {
    const bounds = box.current?.getBoundingClientRect();
    if (!bounds) return;
    if (inset) {
      setToolbar({ left: bounds.left, top: bounds.top, width: bounds.width, edge: "inside" });
      return;
    }
    const toolbarWidth = toolbarBox.current?.offsetWidth ?? 36;
    const toolbarHeight = toolbarBox.current?.offsetHeight ?? 24;
    const leftSide = instance.placement === "composer-left";
    const rightSide = instance.placement === "composer-right";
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
      edge, width: 0,
    };
    setToolbar((old) =>
      old.top === next.top && old.left === next.left && old.edge === next.edge ? old : next,
    );
  }, [instance.placement, inset]);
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
    if (dragging || settling || hovered) return;
    clearTimeout(enter.current);
    enter.current = setTimeout(() => setHovered(true), source === "surface" ? 220 : 0);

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
    if (desktop && !host) return;
    const Observer = node.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
    const observer = new Observer(([entry]) => {
      if (!entry || (desktop && !entry.contentRect.width)) return;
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
  }, [instance.collapsed, themeSlot, host]);
  useEffect(() => {
    const update = () => {
      setViewport({ width: innerWidth, height: innerHeight });
      const style = getComputedStyle(document.documentElement);
      setPalette(
        Object.fromEntries(
          [
            "--bg-primary",
            "--text-primary",
            "--text-muted",
            "--accent",
            "--border-light",
            "--bg-secondary",
            "--bg-input",
            "--bg-modal-hover",
            "--text-secondary",
            "--border-medium",
            "--border-input",
            "--accent-contrast",
            "--accent-icon",
            "--appearance-radius",
            "--appearance-ui-scale",
            "--appearance-density",
          ]
            .map((key) => [
              key,
              style.getPropertyValue(
                inline && key === "--bg-primary" ? "--bg-secondary" : key,
              ),
            ])
            .concat([["--font-ui", widgetFont()]]),
        ),
      );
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
  const docked = !pane && (previewDock || (!dragMotion && instance.placement !== "floating"));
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
  const { width, height } = resolveWidgetShapeSize(instance, instance.shape, {
    width: Math.max(WIDGET_MIN_SIZE.width, viewport.width - 32),
    height: Math.max(WIDGET_MIN_SIZE.height, viewport.height - 140),
  });
  const x = Math.max(
      0,
      Math.min(instance.x, Math.max(0, viewport.width - width - 16)),
    ),
    y = Math.max(
      42,
      Math.min(instance.y, Math.max(42, viewport.height - height - 16)),
    );
  const anchor = docked ? anchorBounds : null;
  const positioned = !pane && (!docked || !!anchor || !!dragMotion);
  const base = anchor ?? {
    left: x,
    top: y,
    width,
    height: instance.collapsed ? 36 : height,
    ...(dragMotion && { width: pickup.width, height: pickup.height }),
  };
  const reduced = useReducedMotion();
  const movement = useRef<ReturnType<typeof createWidgetMotion>>(undefined);
  const wasPreviewing = useRef(false);
  useLayoutEffect(() => {
    // A hidden dock has no starting position. Seed the spring from its first measured box.
    if (!box.current || !positioned) return;
    const node = box.current;
    movement.current = createWidgetMotion(node, base, () =>
      setSettling(false),
    );
    return () => {
      movement.current?.stop();
      node.style.transform = "";
      movement.current = undefined;
    };
  }, [positioned]);
  useLayoutEffect(() => {
    if (previewDock && !anchor) return;
    const move = (animateDock: boolean) => {
      const center = dragMotion?.get();
      const target =
        !anchor && center
          ? {
              ...base,
              left: center.x - pickup.offsetX,
              top: center.y - pickup.offsetY,
            }
          : base;
      return (
        movement.current?.move(base, target, !!reduced || inPanel || (!!dragMotion && !animateDock), !!dragMotion) ?? false
      );
    };
    // Animate both directions at a dock, but track the grip exactly during free movement.
    setSettling(move(previewDock || wasPreviewing.current));
    wasPreviewing.current = previewDock;
    if (dragMotion && !anchor) return dragMotion.on("change", () => move(false));
  }, [
    dragMotion, positioned, inPanel, pickup, previewDock,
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
      () => widgetShellState(scope, pane && !desktop ? { ...instance, placement: "workspace", shape: "auto" } : instance,
        measured, palette, bridge?.state, notifications),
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
  return (
    <>
      {createPortal(<section
        ref={box}
        data-widget-pane={pane && !desktop || undefined}
        data-widget-desktop={desktop || undefined}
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
        onContextMenu={themeSlot || desktop ? undefined : widgetContextMenu}
        tabIndex={0}
        aria-label={instance.name}
        onKeyDown={themeSlot || desktop ? undefined : widgetMenuKeyDown}
        onFocus={event => { if (event.target.matches(":focus-visible")) hover(true, "focus"); }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget) && !toolbarBox.current?.contains(event.relatedTarget))
            hover(false, "focus");
        }}
        style={desktop ? { zoom: window.electronAPI.getZoomFactor() } : pane ? undefined : {
          ...(dragMotion && { "--widget-drag-scale": pickup.zoom }),
          display: positioned ? "flex" : "none",
          ...(inPanel ? { width: "100%", height: "100%" } : base),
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
            !docked && !pane &&
            box.current &&
            !instance.collapsed
          ) {
            const rect = box.current.getBoundingClientRect();
            if (
              Math.abs(rect.width - width) > 1 ||
              Math.abs(rect.height - height) > 1
            )
              change({ width: rect.width, height: rect.height, sizing: "fixed", shape: "auto" });
          }
        }}
      >
        {!instance.collapsed && (
          <div ref={contentBox} className={s.content}>
            {error ? (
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
            )}
          </div>
        )}
      </section>, surface)}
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
            (hovered || editing || !!dragMotion) && (
              <motion.div
                key={instance.id}
                ref={toolbarBox}
                data-native-overlay={dragging || settling ? undefined : true}
                className={s.hoverToolbar}
                data-edge={toolbar.edge}
                data-compact={!inset && !editing && !canMoveToDesktop && !pending || undefined}
                style={{
                  top: toolbar.top,
                  left: toolbar.left,
                  width: inset ? toolbar.width : undefined,
                  pointerEvents: inset || dragging || settling ? "none" : "auto",
                }}
                initial={{ opacity: 0 }}
                animate={{ opacity: dragging || settling ? 0 : 1 }}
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
                <WidgetGrip inset={inset} detach={canMoveToDesktop ? onDetach : undefined} id={instance.id} label={t("widgets.drag")} />
                {pending && <WidgetUpdateButton onClick={() => openWidgetPreview({ scope, projectId: instance.projectId })} />}
                {canMoveToDesktop && <button
                  type="button"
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
              </motion.div>
            )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

// The sensor measures the stationary grip. Its deltas stay independent of the
// size and position of the animated surface, including during keyboard drags.
function WidgetGrip({ id, label, inset, detach }: { id: string; label: string; inset: boolean; detach?: (point: { x: number; y: number }) => void }) {
  const { setNodeRef, setActivatorNodeRef, listeners, attributes } =
    useDraggable({ id, data: { paneId: widgetPaneId(id), floating: true, detach } });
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
      className={inset ? native.drag : s.grip}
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
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      if (placement !== "top") {
        const target = Array.from(element.children).find(
          child => (child as HTMLElement).dataset.widgetDockItem === activeId,
        );
        const item = target?.getBoundingClientRect() ?? rect;
        const chat = element.closest("[data-chat-composer-dock]")?.parentElement?.getBoundingClientRect();
        const area = chat ?? { left: 0, top: 0, width: innerWidth, height: innerHeight };
        const bounds = widgetSideBulgeBounds(item, area);
        const next = { ...bounds, left: bounds.left - rect.left, top: bounds.top - rect.top };
        setSideBulge(previous => previous && Object.keys(next).every(
          key => previous[key as keyof WidgetBounds] === next[key as keyof WidgetBounds],
        ) ? previous : next);
        return;
      }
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
        <motion.div
          data-widget-bulge
          aria-hidden="true"
          className={s.dockBulge}
          style={sideBulge ? {
            left: sideBulge.left,
            top: sideBulge.top,
            width: sideBulge.width,
            height: sideBulge.height,
            transformOrigin: placement === "composer-left" ? "100% 50%" : "0% 50%",
          } : undefined}
          initial={false}
          animate={{ opacity: hovering && sideBulge ? 1 : 0, scaleX: hovering ? 1 : 0 }}
          transition={reduced ? { duration: 0 } : { duration: 0.16, ease: "easeOut" }}
        >
          <svg viewBox="0 0 100 200" preserveAspectRatio="none">
            <path d={placement === "composer-left"
              ? "M100 0C88 0 86 8 72 8H12Q0 8 0 26V174Q0 192 12 192H72C86 192 88 200 100 200Z"
              : "M0 0C12 0 14 8 28 8H88Q100 8 100 26V174Q100 192 88 192H28C14 192 12 200 0 200Z"}
            />
          </svg>
        </motion.div>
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
