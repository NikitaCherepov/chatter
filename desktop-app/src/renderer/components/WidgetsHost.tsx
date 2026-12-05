import {
  widgetCollisionTargets,
  layoutHeaderWidgets,
  WIDGET_ARRANGEMENT_EVENT,
  OPEN_WIDGET_SETTINGS_EVENT,
  reportWidgetArrangement,
  setWidgetArrangement,
  widgetArrangementActive,
} from '../lib/widget-arrangement';
import { widgetFont, widgetShellState } from '../lib/widget-shell-state';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  useReducedMotion,
  type MotionValue,
  useMotionValueEvent,
} from 'framer-motion';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCenter,
  MeasuringStrategy,
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';
import { InteractivePreview } from './InteractivePreview';
import { useWidgets } from '../lib/widgets';
import { useAuth } from '../lib/auth';
import { executeRuntimeService } from '../lib/runtime-services';
import { THEME_CHANGE_EVENT } from '../lib/theme';
import { APPEARANCE_STYLE_EVENT } from '../lib/appearance-runtime';
import type { WidgetInstance } from '../../main/widgets';
import type { AppearanceProfile } from '../lib/appearance-schema';
import type { AppearanceShellState } from '../../main/appearance-shell-types';
import s from './WidgetsHost.module.scss';

export function WidgetsHost() {
  const { user } = useAuth();
  const widgets = useWidgets(),
    { t } = useTranslation();
  const [editing, setEditing] = useState(widgetArrangementActive),
    [dragging, setDragging] = useState(false),
    [error, setError] = useState(''),
    [over, setOver] = useState<{ placement: string; beforeId?: string } | null>(null),
    [dragged, setDragged] = useState<WidgetInstance | null>(null),
    [slots, setSlots] = useState<Record<string, Element | null>>({});
  const instances = widgets.data?.instances ?? [];
  const anchors = useRef(new Map<string, HTMLElement>());
  const pointerX = useMotionValue(0),
    snapshots = useRef(new Map<string, string>()),
    [dragImage, setDragImage] = useState<string | null>(null),
    [dragWidth, setDragWidth] = useState(240);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );
  useEffect(() => {
    const toggle = (event: Event) => setEditing((event as CustomEvent<boolean>).detail === true);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEditing(false);
    };
    window.addEventListener(WIDGET_ARRANGEMENT_EVENT, toggle);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener(WIDGET_ARRANGEMENT_EVENT, toggle);
      window.removeEventListener('keydown', escape);
    };
  }, []);
  useEffect(() => reportWidgetArrangement(editing), [editing]);
  useEffect(() => {
    snapshots.current.clear();
    setDragImage(null);
  }, [widgets.scope]);
  const change = (id: string, patch: object) =>
    void widgets.command('layout', { id, patch }).catch((e) => setError(String(e)));
  useEffect(() => {
    const update = () => {
      const choose = (name: string) =>
        Array.from(document.querySelectorAll('[data-widget-dock="' + name + '"]')).find(
          (node) => node.getClientRects().length > 0,
        ) ?? null;
      const next = Object.fromEntries(
        ['top', 'composer-left', 'composer-right'].map((name) => [name, choose(name)]),
      );
      setSlots((old) => (Object.keys(next).every((key) => old[key] === next[key]) ? old : next));
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);
  const dragEnd = (event: DragEndEvent) => {
    setDragging(false);
    setDragged(null);
    setOver(null);
    const instance = instances.find((i) => i.id === event.active.id);
    if (!instance) return;
    const target = event.over?.data.current;
    if (target?.placement) {
      change(instance.id, {
        placement: target.placement,
        ...(target.placement === 'top' && slots.top
          ? {
              dockPosition: Math.max(
                0,
                Math.min(
                  1,
                  (pointerX.get() - slots.top.getBoundingClientRect().left) /
                    Math.max(1, slots.top.getBoundingClientRect().width),
                ),
              ),
            }
          : {}),
        ...(target.placement !== 'top' && target.beforeId ? { beforeId: target.beforeId } : {}),
      });
      return;
    }
    const rect = event.active.rect.current.initial;
    change(instance.id, {
      placement: 'floating',
      x: (rect?.left ?? instance.x) + event.delta.x,
      y: (rect?.top ?? instance.y) + event.delta.y,
    });
  };
  const render = (items: WidgetInstance[]) =>
    items.map((instance) => {
      const profile = widgets.data?.profiles.find((p) => p.id === instance.projectId);
      return (
        profile && (
          <WidgetWindow
            key={widgets.scope + ':' + instance.id}
            instance={instance}
            profile={profile}
            scope={widgets.scope}
            anchors={anchors.current}
            editing={editing}
            dragging={dragging}
            onSnapshot={(url) => {
              snapshots.current.set(widgets.scope + ':' + instance.id, url);
            }}
            change={(patch) => change(instance.id, patch)}
            remove={() =>
              void widgets.command('remove', { id: instance.id }).catch((e) => setError(String(e)))
            }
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
          instance.placement === 'panel'
            ? { width: instance.width, height: instance.collapsed ? 36 : instance.height }
            : undefined
        }
      />
    ));
  if (!user || !instances.length) return null;
  return createPortal(
    <DndContext
      key={widgets.scope}
      sensors={sensors}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      collisionDetection={(args) => {
        const enabled = new Set(
          args.droppableContainers.filter((item) => !item.disabled).map((item) => item.id),
        );
        const targets = widgetCollisionTargets(
          args.pointerCoordinates,
          [...args.droppableRects.entries()]
            .filter(([id]) => enabled.has(id))
            .map(([id, r]) => ({ id, ...r })),
        );
        return targets.length ? targets : args.pointerCoordinates ? [] : closestCenter(args);
      }}
      onDragMove={(event) => {
        const rect = event.active.rect.current.initial;
        if (rect) pointerX.set(rect.left + rect.width / 2 + event.delta.x);
      }}
      onDragStart={(event) => {
        const instance = instances.find((item) => item.id === event.active.id);
        if (!instance) return;
        setDragged(instance);
        setDragging(true);
        setDragImage(snapshots.current.get(widgets.scope + ':' + String(event.active.id)) ?? null);
        const rect = event.active.rect.current.initial;
        if (rect) {
          pointerX.set(rect.left + rect.width / 2);
          setDragWidth(rect.width);
        }
      }}
      onDragOver={(event) => {
        const data = event.over?.data.current;
        setOver(data?.placement ? { placement: data.placement, beforeId: data.beforeId } : null);
      }}
      onDragCancel={() => {
        setDragging(false);
        setDragged(null);
        setOver(null);
      }}
      onDragEnd={dragEnd}
    >
      {render(instances)}
      <aside className={s.panel}>
        {renderAnchors(instances.filter((i) => i.placement === 'panel'))}
      </aside>
      {(['top', 'composer-left', 'composer-right'] as const).map(
        (placement) =>
          slots[placement] &&
          createPortal(
            <WidgetDock
              placement={placement}
              editing={dragging}
              pointerX={pointerX}
              hovering={over?.placement === placement}
              ghost={dragged}
              beforeId={over?.beforeId}
              items={instances.filter((i) => i.placement === placement)}
              render={renderAnchors}
            />,
            slots[placement]!,
            placement,
          ),
      )}
      <DragOverlay
        dropAnimation={{ duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }}
        zIndex={200}
      >
        {dragged && (
          <div className={s.dragPreview} style={{ width: dragWidth }}>
            {dragImage ? (
              <img src={dragImage} alt="" draggable={false} />
            ) : (
              <span>{dragged.name}</span>
            )}
          </div>
        )}
      </DragOverlay>
      {error && (
        <div className={s.error} role="alert" onClick={() => setError('')}>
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
  remove,
  onSnapshot,
  anchors,
}: {
  instance: WidgetInstance;
  profile: AppearanceProfile;
  scope: string;
  editing: boolean;
  dragging: boolean;
  change: (patch: object) => void;
  remove: () => void;
  onSnapshot: (url: string) => void;
  anchors: Map<string, HTMLElement>;
}) {
  const { t } = useTranslation(),
    box = useRef<HTMLElement | null>(null),
    toolbarBox = useRef<HTMLDivElement | null>(null),
    contentBox = useRef<HTMLDivElement | null>(null),
    [storageId, setStorageId] = useState<string>(),
    [error, setError] = useState(''),
    [revision, restart] = useState(0),
    [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight }),
    [palette, setPalette] = useState<Record<string, string>>({}),
    [measured, setMeasured] = useState({ width: instance.width, height: instance.height });
  const inline = ['top', 'composer-left', 'composer-right'].includes(instance.placement);
  const [hovered, setHovered] = useState(false),
    [thumbnail, setThumbnail] = useState<string | null>(null),
    lastCapture = useRef(0),
    [anchorBounds, setAnchorBounds] = useState<{
      left: number;
      top: number;
      width: number;
      height: number;
    } | null>(null),
    [toolbar, setToolbar] = useState({ top: 0, left: 0 }),
    leave = useRef<ReturnType<typeof setTimeout>>(),
    capture = useRef<(() => Promise<string | null>) | null>(null);
  const hover = (value: boolean) => {
    clearTimeout(leave.current);
    if (!value) {
      leave.current = setTimeout(() => setHovered(false), 180);
      return;
    }
    const bounds = box.current?.getBoundingClientRect();
    if (bounds)
      setToolbar({
        top: bounds.top >= 80 ? bounds.top - 32 : bounds.bottom + 4,
        left: Math.min(innerWidth - (toolbarBox.current?.offsetWidth ?? 112) - 8, Math.max(8, bounds.right - (toolbarBox.current?.offsetWidth ?? 112))),
      });
    setHovered(true);
    if (Date.now() - lastCapture.current > 1000) {
      lastCapture.current = Date.now();
      void capture
        .current?.()
        .then((url) => {
          if (url) {
            setThumbnail(url);
            onSnapshot(url);
          }
        })
        .catch(() => {});
    }
  };
  useEffect(() => () => clearTimeout(leave.current), []);
  useEffect(() => {
    if (!editing && !hovered) return;
    const update = () => {
      const bounds = box.current?.getBoundingClientRect();
      if (bounds)
        setToolbar({
          top: bounds.top >= 80 ? bounds.top - 32 : bounds.bottom + 4,
          left: Math.min(innerWidth - (toolbarBox.current?.offsetWidth ?? 112) - 8, Math.max(8, bounds.right - (toolbarBox.current?.offsetWidth ?? 112))),
        });
    };
    const frame = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
    };
  }, [
    editing,
    hovered,
    instance.x,
    instance.y,
    instance.placement,
    dragging,
    anchorBounds?.left,
    anchorBounds?.top,
    anchorBounds?.width,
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
      setMeasured((old) => (old.width === next.width && old.height === next.height ? old : next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [instance.collapsed]);
  const drag = useDraggable({
    id: instance.id,
    disabled: false,
  });
  useEffect(() => {
    let current = true;
    void window.electronAPI
      .widgetStorageId(scope, instance.id)
      .then((id) => {
        if (current) setStorageId(id);
      })
      .catch((reason) => {
        if (current) setError(String(reason));
      });
    return () => {
      current = false;
    };
  }, [scope, instance.id]);
  useEffect(() => {
    const update = () => {
      setViewport({ width: innerWidth, height: innerHeight });
      const style = getComputedStyle(document.documentElement);
      setPalette(
        Object.fromEntries(
          ['--bg-primary', '--text-primary', '--text-muted', '--accent', '--border-light']
            .map((key) => [
              key,
              style.getPropertyValue(inline && key === '--bg-primary' ? '--bg-secondary' : key),
            ])
            .concat([['--font-ui', widgetFont()]]),
        ),
      );
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener(THEME_CHANGE_EVENT, update);
    window.addEventListener(APPEARANCE_STYLE_EVENT, update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener(THEME_CHANGE_EVENT, update);
      window.removeEventListener(APPEARANCE_STYLE_EVENT, update);
    };
  }, [inline]);
  const docked = instance.placement !== 'floating',
    visible = !instance.collapsed && !dragging && (!docked || !!anchorBounds);
  useEffect(() => {
    if (!docked) {
      setAnchorBounds(null);
      return;
    }
    let frame = 0;
    const measure = () => {
      const anchor = anchors.get(instance.id),
        rect = anchor?.getBoundingClientRect();
      if (rect && anchor?.getClientRects().length && rect.width > 0 && rect.height > 0) {
        const next = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        setAnchorBounds((previous) =>
          previous &&
          Object.keys(next).every(
            (key) => previous[key as keyof typeof next] === next[key as keyof typeof next],
          )
            ? previous
            : next,
        );
      } else setAnchorBounds((previous) => (previous === null ? previous : null));
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [anchors, instance.id, docked, instance.placement]);
  const width = Math.min(instance.width, Math.max(180, viewport.width - 32)),
    height = Math.min(instance.height, Math.max(100, viewport.height - 140));
  const x = Math.min(instance.x, Math.max(0, viewport.width - width - 16)),
    y = Math.max(42, Math.min(instance.y, Math.max(42, viewport.height - height - 16)));
  const state: AppearanceShellState = useMemo(
    () => widgetShellState(scope, instance, measured, palette),
    [scope, instance.id, instance.projectId, instance.placement, measured, palette],
  );
  const body = profile.shell;
  // Layout/query updates must resize the existing view, not restart its code or polling.
  const project = useMemo(
    () => (body ? { entry: body.entry, files: body.files, assets: body.assets } : undefined),
    [profile.id, profile.revision],
  );
  useEffect(() => setError(''), [profile.revision]);
  return (
    <>
      <section
        ref={(node) => {
          box.current = node;
          drag.setNodeRef(node);
        }}
        className={`${s.window} ${docked ? s.docked : ''} ${inline ? s.inline : ''}`}
        data-editing={editing || hovered}
        onPointerEnter={() => hover(true)}
        onPointerLeave={() => hover(false)}
        style={
          docked
            ? {
                display: anchorBounds ? 'flex' : 'none',
                opacity: drag.isDragging ? 0 : 1,
                left: anchorBounds?.left ?? 0,
                top: anchorBounds?.top ?? 0,
                width: anchorBounds?.width ?? 0,
                height: anchorBounds?.height ?? 0,
              }
            : {
                opacity: drag.isDragging ? 0 : 1,
                left: x,
                top: y,
                width: inline ? '100%' : width,
                height: inline ? '100%' : instance.collapsed ? 'auto' : height,
                resize: (editing || hovered) && !instance.collapsed ? 'both' : 'none',
              }
        }
        onPointerUp={() => {
          if ((editing || hovered) && !inline && box.current && !instance.collapsed) {
            const rect = box.current.getBoundingClientRect();
            if (Math.abs(rect.width - width) > 1 || Math.abs(rect.height - height) > 1)
              change({ width: rect.width, height: rect.height });
          }
        }}
      >
        {!instance.collapsed && (
          <div ref={contentBox} className={s.content}>
            {dragging && thumbnail && (
              <img className={s.frozen} src={thumbnail} alt="" draggable={false} />
            )}
            {error ? (
              <div role="alert">
                <p>{error}</p>
                <button
                  onClick={() => {
                    setError('');
                    restart((n) => n + 1);
                  }}
                >
                  {t('widgets.restart')}
                </button>
              </div>
            ) : (
              body &&
              storageId && (
                <InteractivePreview
                  key={profile.revision + ':' + revision}
                  source=""
                  language={body.language}
                  project={project}
                  themeId={storageId}
                  visible={visible}
                  appearance={{
                    state,
                    clipElement: () => anchors.get(instance.id) ?? null,
                    onHover: hover,
                    onReady: () => {
                      setTimeout(() => {
                        if (Date.now() - lastCapture.current > 1000) {
                          lastCapture.current = Date.now();
                          void capture
                            .current?.()
                            .then((url) => {
                              if (url) {
                                setThumbnail(url);
                                onSnapshot(url);
                              }
                            })
                            .catch(() => {});
                        }
                      }, 60);
                    },
                    onCaptureReady: (fn) => {
                      capture.current = fn;
                    },
                    onAction: () => {},
                    onClose: () =>
                      editing ? setWidgetArrangement(false) : change({ collapsed: true }),
                    onFailure: (failure) => setError(failure.detail ?? failure.reason),
                    onReadDocument: (request, context) => {
                      if (request.method !== 'service') throw Error('widget_service_unavailable');
                      return executeRuntimeService(request, context.signal);
                    },
                  }}
                />
              )
            )}
          </div>
        )}
      </section>
      {createPortal(
        <AnimatePresence>
          {(!docked || !!anchorBounds) && (hovered || editing || drag.isDragging) && (
            <motion.div
              key={instance.id}
              ref={toolbarBox}
              data-native-overlay
              className={s.hoverToolbar}
              style={{ ...toolbar, pointerEvents: dragging ? 'none' : 'auto' }}
              initial={{ opacity: 0, y: 3 }}
              animate={{ opacity: dragging ? 0 : 1, y: 0 }}
              exit={{ opacity: 0, y: 3 }}
              transition={{ duration: 0.12 }}
              onPointerEnter={() => hover(true)}
              onPointerLeave={() => hover(false)}
            >
              <button
                ref={drag.setActivatorNodeRef}
                {...drag.listeners}
                {...drag.attributes}
                className={s.grip}
                aria-label={t('widgets.drag')}
                title={t('widgets.drag')}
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
              <span>{instance.name}</span>
              <button
                aria-label={t('widgets.configure')}
                title={t('widgets.configure')}
                onClick={() => window.dispatchEvent(new Event(OPEN_WIDGET_SETTINGS_EVENT))}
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

function WidgetDock({
  placement,
  pointerX,
  editing,
  hovering,
  ghost,
  beforeId,
  items,
  render,
}: {
  placement: 'top' | 'composer-left' | 'composer-right';
  pointerX: MotionValue<number>;
  editing: boolean;
  hovering: boolean;
  ghost: WidgetInstance | null;
  beforeId?: string;
  items: WidgetInstance[];
  render: (items: WidgetInstance[]) => React.ReactNode;
}) {
  const drop = useDroppable({ id: 'dock-' + placement, data: { placement } }),
    { t } = useTranslation();
  const reduced = useReducedMotion();
  const node = useRef<HTMLDivElement | null>(null);
  const bubbleWidth = Math.min(ghost?.width ?? 160, 200);
  const markerX = useSpring(
    useTransform(pointerX, (value) =>
      Math.max(
        0,
        Math.min(
          (node.current?.clientWidth ?? 0) - bubbleWidth,
          value - (node.current?.getBoundingClientRect().left ?? 0) - bubbleWidth / 2,
        ),
      ),
    ),
    { stiffness: 420, damping: 36, mass: 0.45 },
  );
  const [available, setAvailable] = useState(0),
    [hoverPosition, setHoverPosition] = useState(0);
  useEffect(() => {
    const element = node.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    observer.observe(element);
    setAvailable(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  useMotionValueEvent(pointerX, 'change', (value) => {
    if (placement === 'top' && hovering && node.current)
      setHoverPosition(
        Math.max(
          0,
          Math.min(
            1,
            (value - node.current.getBoundingClientRect().left) /
              Math.max(1, node.current.clientWidth),
          ),
        ),
      );
  });
  useEffect(() => {
    if (placement === 'top' && hovering && node.current)
      setHoverPosition(
        Math.max(
          0,
          Math.min(
            1,
            (pointerX.get() - node.current.getBoundingClientRect().left) /
              Math.max(1, node.current.clientWidth),
          ),
        ),
      );
  }, [hovering]);
  const headerItems = items;
  const headerLayout = layoutHeaderWidgets(
    [
      ...headerItems.filter((item) => !hovering || item.id !== ghost?.id),
      ...(hovering && ghost ? [{ ...ghost, dockPosition: hoverPosition }] : []),
    ],
    available,
  );
  const active = items.length > 0 || editing;
  const placeholder = hovering && ghost && ghost.id !== beforeId && (
    <motion.div
      layout
      className={s.placeholder}
      style={{ width: placement === 'top' ? Math.min(ghost.width, 180) : '100%' }}
    >
      <span aria-hidden="true">+</span>
    </motion.div>
  );
  return (
    <motion.div
      ref={(element) => {
        node.current = element;
        drop.setNodeRef(element);
      }}
      className={`${s.dock} ${placement === 'top' ? s.headerDock : s.sideDock} ${hovering ? s.dockOver : ''}`}
      data-dock-active={active}
      initial={false}
      animate={{
        opacity: active ? 1 : 0,
      }}
      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 340, damping: 32 }}
    >
      <motion.div
        aria-hidden="true"
        className={s.dockBulge}
        style={{
          x: placement === 'top' ? markerX : 0,
          width: placement === 'top' ? bubbleWidth : '100%',
        }}
        initial={false}
        animate={{ opacity: hovering ? 0.95 : 0, scaleY: hovering ? 1 : 0.4 }}
        transition={
          reduced ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 28, mass: 0.6 }
        }
      />
      {placement === 'top' ? (
        headerLayout.map((position) => {
          const item = headerItems.find((item) => item.id === position.id);
          return item ? (
            <DockTarget key={item.id} id={item.id} placement={placement} position={position}>
              {render([item])}
              {hovering && item.id === ghost?.id && (
                <div className={s.landingInPlace} aria-hidden="true">
                  +
                </div>
              )}
            </DockTarget>
          ) : (
            <motion.div
              key={'landing-' + position.id}
              className={s.headerPlaceholder}
              initial={false}
              animate={{ x: position.left, width: position.width }}
              transition={
                reduced
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 420, damping: 34, mass: 0.45 }
              }
            >
              <span aria-hidden="true">+</span>
            </motion.div>
          );
        })
      ) : (
        <>
          {items.map((item) => (
            <React.Fragment key={item.id}>
              {beforeId === item.id && placeholder}
              <DockTarget id={item.id} placement={placement}>
                {render([item])}
              </DockTarget>
            </React.Fragment>
          ))}
          {(!beforeId || !items.some((item) => item.id === beforeId)) && placeholder}
        </>
      )}
    </motion.div>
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
    id: 'dock-item-' + id,
    disabled: placement === 'top',
    data: { placement, beforeId: id },
  });
  const reduced = useReducedMotion();
  return (
    <motion.div
      layout={!reduced}
      ref={drop.setNodeRef}
      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 340, damping: 32 }}
      className={s.dockItem}
      style={position ? { position: 'absolute', top: 0, bottom: 0, left: 0 } : undefined}
      animate={position ? { x: position.left, width: position.width } : undefined}
    >
      {children}
    </motion.div>
  );
}
