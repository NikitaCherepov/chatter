import type { WidgetWorkspace } from '../lib/widget-workspace';
import { themeNotifications } from './NotificationHost';
import { useRendererRecovery } from './RendererRecovery';
import {
  widgetCollisionTargets,
  widgetDragInstances,
  WIDGET_DRAG_SIZE,
  type WidgetBounds,
  layoutHeaderWidgets,
  WIDGET_ARRANGEMENT_EVENT,
  OPEN_WIDGET_SETTINGS_EVENT,
  reportWidgetArrangement,
  setWidgetArrangement,
  widgetArrangementActive,
} from "../lib/widget-arrangement";
import { createWidgetMotion } from "../lib/widget-motion";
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
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useMotionValue,
  type MotionValue,
} from "framer-motion";
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCenter,
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import { EmbeddedWidget } from "./EmbeddedWidget";
import { useWidgets } from "../lib/widgets";
import { useAuth } from "../lib/auth";
import { THEME_CHANGE_EVENT } from "../lib/theme";
import { APPEARANCE_STYLE_EVENT } from "../lib/appearance-runtime";
import type { WidgetInstance } from "../../main/widgets";
import type { AppearanceProfile } from "../lib/appearance-schema";
import type { AppearanceShellState } from "../../main/appearance-shell-types";
import s from "./WidgetsHost.module.scss";

type WidgetHostProps = { bridge?: WidgetWorkspace; widgets?: ReturnType<typeof useWidgets> };
const WorkspaceContext = React.createContext<WidgetWorkspace | undefined>(undefined);

export function WidgetsHost({ bridge, widgets }: WidgetHostProps = {}) {
  const recovery = useRendererRecovery();
  if (!recovery.ready || recovery.safeMode) return null;
  return <WorkspaceContext.Provider value={bridge}>
    {widgets ? <WidgetsHostContent widgets={widgets} /> : <StandaloneWidgetsHost />}
  </WorkspaceContext.Provider>;
}
function StandaloneWidgetsHost() {
  const widgets = useWidgets();
  return <WidgetsHostContent widgets={widgets} />;
}
function WidgetsHostContent({ widgets }: { widgets: ReturnType<typeof useWidgets> }) {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [editing, setEditing] = useState(widgetArrangementActive),
    [error, setError] = useState(""),
    [over, setOver] = useState<{ placement: string; beforeId?: string } | null>(
      null,
    ),
    [dragged, setDragged] = useState<WidgetInstance | null>(null),
    [slots, setSlots] = useState<Record<string, Element | null>>({});
  const instances = widgets.data?.instances ?? [];
  const anchors = useRef(new Map<string, HTMLElement>());
  const startPoint = useRef({ x: 0, y: 0 });
  const dragPoint = useMotionValue({ x: 0, y: 0 });
  const dragging = !!dragged;
  const previewInstances = widgetDragInstances(
    instances,
    dragged?.id,
    over,
    startPoint.current,
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );
  useEffect(() => {
    const toggle = (event: Event) =>
      setEditing((event as CustomEvent<boolean>).detail === true);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEditing(false);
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
        ["top", "composer-left", "composer-right"].map((name) => [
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
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  const dragEnd = (event: DragEndEvent) => {
    setDragged(null);
    setOver(null);
    const instance = instances.find((i) => i.id === event.active.id);
    if (!instance) return;
    const target = event.over?.data.current;
    const center = {
      x: startPoint.current.x + event.delta.x,
      y: startPoint.current.y + event.delta.y,
    };
    const header =
      target?.placement === "top" ? slots.top?.getBoundingClientRect() : null;
    const beforeId =
      target?.beforeId === instance.id ? over?.beforeId : target?.beforeId;
    if (target?.placement) {
      change(instance.id, {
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
    change(instance.id, {
      placement: "floating",
      x: Math.max(0, center.x - instance.width / 2),
      y: Math.max(42, center.y - instance.height / 2),
    });
  };
  const render = (items: WidgetInstance[]) =>
    items.map((instance) => {
      const profile = widgets.data?.profiles.find(
        (p) => p.id === instance.projectId,
      );
      return (
        profile && (
          <WidgetWindow
            key={widgets.scope + ":" + instance.id}
            instance={instance}
            profile={profile}
            scope={widgets.scope}
            anchors={anchors.current}
            editing={editing}
            dragging={dragging}
            dragMotion={instance.id === dragged?.id ? dragPoint : undefined}
            change={(patch) => change(instance.id, patch)}
          />
        )
      );
    });
  const renderAnchors = (items: WidgetInstance[]) =>
    items.map((instance) => (
      <div
        key={instance.id}
        className={s.anchor}
        ref={(node) => {
          if (node) anchors.current.set(instance.id, node);
          else anchors.current.delete(instance.id);
        }}
        style={
          instance.placement === "panel"
            ? {
                width: instance.width,
                height: instance.collapsed ? 36 : instance.sizing === "fixed" ? instance.height : `var(--widget-content-height, ${instance.height}px)`,
              }
            : undefined
        }
      />
    ));
  if (!user || !instances.length) return null;
  return createPortal(
    <DndContext
      key={widgets.scope}
      sensors={sensors}
      collisionDetection={(args) => {
        const enabled = new Set(
          args.droppableContainers
            .filter((item) => !item.disabled)
            .map((item) => item.id),
        );
        const targets = widgetCollisionTargets(
          args.pointerCoordinates,
          [...args.droppableRects.entries()]
            .filter(([id]) => enabled.has(id))
            .map(([id, r]) => ({ id, ...r })),
        );
        return targets.length
          ? targets
          : args.pointerCoordinates
            ? []
            : closestCenter(args);
      }}
      onDragMove={(event) => {
        dragPoint.set({
          x: startPoint.current.x + event.delta.x,
          y: startPoint.current.y + event.delta.y,
        });
      }}
      onDragStart={(event) => {
        const instance = instances.find((item) => item.id === event.active.id);
        if (!instance) return;
        const rect = document
          .getElementById("widget-surface-" + instance.id)
          ?.getBoundingClientRect();
        if (!rect) return;
        const pointer = event.activatorEvent as PointerEvent;
        startPoint.current =
          typeof pointer.clientX === "number"
            ? { x: pointer.clientX, y: pointer.clientY }
            : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        dragPoint.set(startPoint.current);
        setDragged(instance);
      }}
      onDragOver={(event) => {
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
    >
      {render(previewInstances)}
      <aside className={s.panel}>
        {renderAnchors(previewInstances.filter((i) => i.placement === "panel"))}
      </aside>
      {(["top", "composer-left", "composer-right"] as const).map(
        (placement) =>
          slots[placement] &&
          createPortal(
            <WidgetDock
              placement={placement}
              editing={dragging}
              hovering={over?.placement === placement}
              activeId={dragged?.id}
              point={dragPoint}
              items={previewInstances.filter((i) => i.placement === placement)}
              render={renderAnchors}
            />,
            slots[placement]!,
            placement,
          ),
      )}
      {error && (
        <div className={s.error} role="alert" onClick={() => setError("")}>
          {error}
        </div>
      )}
    </DndContext>,
    document.body,
  );
}
function WidgetWindow({
  instance,
  profile,
  scope,
  editing,
  dragging,
  change,
  dragMotion,
  anchors,
}: {
  instance: WidgetInstance;
  profile: AppearanceProfile;
  scope: string;
  editing: boolean;
  dragging: boolean;
  change: (patch: object) => void;
  dragMotion?: MotionValue<{ x: number; y: number }>;
  anchors: Map<string, HTMLElement>;
}) {
  const { t } = useTranslation(),
    box = useRef<HTMLElement | null>(null),
    toolbarBox = useRef<HTMLDivElement | null>(null),
    contentBox = useRef<HTMLDivElement | null>(null),
    [error, setError] = useState(""),
    [contentHeight, setContentHeight] = useState<number>(),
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
  const inline = ["top", "composer-left", "composer-right"].includes(
    instance.placement,
  );
  const [hovered, setHovered] = useState(false),
    hoverSources = useRef({ surface: false, toolbar: false, native: false }),
    [anchorBounds, setAnchorBounds] = useState<{
      left: number;
      top: number;
      width: number;
      height: number;
    } | null>(null),
    [toolbar, setToolbar] = useState({ top: 0, left: 0 }),
    leave = useRef<ReturnType<typeof setTimeout>>();
  const [settling, setSettling] = useState(false);
  const positionToolbar = useCallback(() => {
    const bounds = box.current?.getBoundingClientRect();
    if (!bounds) return;
    const toolbarWidth = toolbarBox.current?.offsetWidth ?? 112;
    const toolbarHeight = toolbarBox.current?.offsetHeight ?? 28;
    // The toolbar must clear the whole column of native views in a side dock.
    const leftSide = instance.placement === "composer-left";
    const rightSide = instance.placement === "composer-right";
    const left = leftSide
      ? bounds.right + 4
      : rightSide
        ? bounds.left - toolbarWidth - 4
        : bounds.right - toolbarWidth;
    const top =
      leftSide || rightSide
        ? bounds.top + (bounds.height - toolbarHeight) / 2
        : bounds.top >= 80
          ? bounds.top - toolbarHeight - 4
          : bounds.bottom + 4;
    const next = {
      left: Math.max(8, Math.min(innerWidth - toolbarWidth - 8, left)),
      top: Math.max(4, Math.min(innerHeight - toolbarHeight - 4, top)),
    };
    setToolbar((old) =>
      old.top === next.top && old.left === next.left ? old : next,
    );
  }, [instance.placement]);
  const hover = (
    value: boolean,
    source: "surface" | "toolbar" | "native" = "surface",
  ) => {
    hoverSources.current[source] = value;
    clearTimeout(leave.current);
    if (!Object.values(hoverSources.current).some(Boolean)) {
      leave.current = setTimeout(() => setHovered(false), 180);
      return;
    }
    if (dragging || settling) return;
    positionToolbar();
    setHovered(true);

  };
  useEffect(() => () => clearTimeout(leave.current), []);
  useLayoutEffect(() => {
    if (dragging || settling || (!editing && !hovered)) return;
    positionToolbar();
    window.addEventListener("resize", positionToolbar);
    return () => window.removeEventListener("resize", positionToolbar);
  }, [
    positionToolbar,
    editing,
    hovered,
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
  useEffect(() => {
    const node = contentBox.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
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
  }, [instance.collapsed]);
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
  const docked = instance.placement !== "floating";
  const freeDrag = !!dragMotion && !docked;
  const visible = !instance.collapsed;
  useLayoutEffect(() => {
    if (!docked) {
      setAnchorBounds(null);
      return;
    }
    let frame = 0;
    let previous: WidgetBounds | null | undefined;
    const measure = () => {
      const rect = anchors.get(instance.id)?.getBoundingClientRect();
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
  }, [anchors, instance.id, docked, instance.placement, !!dragMotion]);
  const fitContent = !inline && instance.sizing !== 'fixed';
  const desiredHeight = fitContent && contentHeight !== undefined ? contentHeight + 2 : instance.height;
  useLayoutEffect(() => {
    if (instance.placement === 'panel' && fitContent) anchors.get(instance.id)?.style.setProperty('--widget-content-height', Math.max(32, Math.min(desiredHeight, viewport.height - 140)) + 'px');
  }, [anchors, instance.id, instance.placement, fitContent, desiredHeight, viewport.height]);
  const width = Math.min(instance.width, Math.max(180, viewport.width - 32)),
    height = Math.min(Math.max(32, desiredHeight), Math.max(32, viewport.height - 140));
  const x = Math.max(
      0,
      Math.min(instance.x, Math.max(0, viewport.width - width - 16)),
    ),
    y = Math.max(
      42,
      Math.min(instance.y, Math.max(42, viewport.height - height - 16)),
    );
  const anchor = docked ? anchorBounds : null;
  const base = anchor ?? {
    left: x,
    top: y,
    width,
    height: instance.collapsed ? 36 : height,
    ...(freeDrag ? WIDGET_DRAG_SIZE : {}),
  };
  const reduced = useReducedMotion();
  const movement = useRef<ReturnType<typeof createWidgetMotion>>();
  useLayoutEffect(() => {
    if (!box.current) return;
    movement.current = createWidgetMotion(box.current, base, () =>
      setSettling(false),
    );
    return () => movement.current?.stop();
  }, []);
  useLayoutEffect(() => {
    const move = () => {
      const center = dragMotion?.get();
      const target =
        !anchor && center
          ? {
              ...base,
              left: center.x - base.width / 2,
              top: Math.max(40, center.y - base.height / 2),
            }
          : base;
      return (
        movement.current?.move(base, target, !!reduced, !!dragMotion) ?? false
      );
    };
    setSettling(move());
    if (dragMotion && !anchor) return dragMotion.on("change", move);
  }, [
    dragMotion,
    !!anchor,
    base.left,
    base.top,
    base.width,
    base.height,
    reduced,
  ]);
  const moving = dragging || settling;
  const bridge = React.useContext(WorkspaceContext);
  const notifications = React.useSyncExternalStore(themeNotifications.subscribe, themeNotifications.getSnapshot).state;
  const state: AppearanceShellState = useMemo(
    () => widgetShellState(scope, instance, freeDrag ? WIDGET_DRAG_SIZE : measured, palette, bridge?.state, notifications),
    [
      scope,
      instance.id,
      instance.projectId,
      instance.placement,
      instance.sizing,
      freeDrag,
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
      <section
        ref={box}
        className={`${s.window} ${docked ? s.docked : ""} ${inline ? s.inline : ""}`}
        id={"widget-surface-" + instance.id}
        data-widget-instance={instance.id}
        data-widget-presentation="live"
        data-widget-held={!!dragMotion}
        data-widget-free-drag={freeDrag || undefined}
        data-editing={editing || hovered}
        onPointerEnter={() => hover(true)}
        onPointerLeave={() => hover(false)}
        style={{
          display: docked && !anchorBounds && !dragMotion ? "none" : "flex",
          ...base,
          zIndex: dragMotion ? 180 : undefined,
          borderRadius: dragMotion && !inline ? 14 : undefined,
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
            !docked &&
            box.current &&
            !instance.collapsed
          ) {
            const rect = box.current.getBoundingClientRect();
            if (
              Math.abs(rect.width - width) > 1 ||
              Math.abs(rect.height - height) > 1
            )
              change({ width: rect.width, height: rect.height, sizing: "fixed" });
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
                  visible={visible}
                  onFailure={setError}
                  fitContent={fitContent}
                  onContentHeight={setContentHeight}
                />
              )
            )}
          </div>
        )}
      </section>
      {createPortal(
        <AnimatePresence>
          {(!docked || !!anchorBounds || !!dragMotion) &&
            (hovered || editing || !!dragMotion) && (
              <motion.div
                key={instance.id}
                ref={toolbarBox}
                data-native-overlay={dragging || settling ? undefined : true}
                className={s.hoverToolbar}
                style={{
                  ...toolbar,
                  pointerEvents: dragging || settling ? "none" : "auto",
                }}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: dragging || settling ? 0 : 1, y: 0 }}
                exit={{ opacity: 0, y: 3 }}
                transition={{ duration: 0.12 }}
                onPointerEnter={() => hover(true, "toolbar")}
                onPointerLeave={() => hover(false, "toolbar")}
              >
                <WidgetGrip id={instance.id} label={t("widgets.drag")} />
                <span>{instance.name}</span>
                <button
                  aria-label={t("widgets.configure")}
                  title={t("widgets.configure")}
                  onClick={() =>
                    window.dispatchEvent(new Event(OPEN_WIDGET_SETTINGS_EVENT))
                  }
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
                </button>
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
function WidgetGrip({ id, label }: { id: string; label: string }) {
  const { setNodeRef, setActivatorNodeRef, listeners, attributes } =
    useDraggable({ id });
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
      className={s.grip}
      aria-label={label}
      title={label}
    >
      <svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor">
        <circle cx="6" cy="4" r="1" />
        <circle cx="12" cy="4" r="1" />
        <circle cx="6" cy="9" r="1" />
        <circle cx="12" cy="9" r="1" />
        <circle cx="6" cy="14" r="1" />
        <circle cx="12" cy="14" r="1" />
      </svg>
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
  placement: "top" | "composer-left" | "composer-right";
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
  useEffect(() => {
    const element = node.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setAvailable(entry.contentRect.width),
    );
    observer.observe(element);
    setAvailable(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const element = node.current;
    if (!hovering || !element) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      const { x, y } = point.get();
      const value =
        placement === "top"
          ? (x - rect.left) / Math.max(1, rect.width)
          : (y - rect.top) / Math.max(1, rect.height);
      setOffset(Math.max(0, Math.min(1, value)));
    };
    update();
    const unsubscribe = point.on("change", () => {
      if (!frame) frame = requestAnimationFrame(update);
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [point, hovering, placement, available]);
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
      <motion.svg
        aria-hidden="true"
        className={s.dockBulge}
        viewBox={placement === "top" ? "0 0 320 24" : "0 0 100 200"}
        preserveAspectRatio="none"
        initial={false}
        animate={{
          x: placement === "top" ? (activePosition?.left ?? 0) - 24 : 0,
          width:
            placement === "top" ? (activePosition?.width ?? 160) + 48 : "100%",
          ...(placement !== "top" && {
            top: `${Math.max(0, Math.min(0.45, offset - 0.275)) * 100}%`,
          }),
          opacity: hovering ? 1 : 0,
          scaleY: hovering ? 1 : 0,
        }}
        transition={
          reduced
            ? { duration: 0 }
            : { type: "spring", stiffness: 440, damping: 32, mass: 0.55 }
        }
      >
        <path
          d={
            placement === "top"
              ? "M0 0H320C278 0 286 24 240 24H80C34 24 42 0 0 0Z"
              : placement === "composer-left"
                ? "M112 0C112 32 0 20 0 70V130C0 180 112 168 112 200Z"
                : "M-12 0C-12 32 100 20 100 70V130C100 180 -12 168 -12 200Z"
          }
        />
      </motion.svg>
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
