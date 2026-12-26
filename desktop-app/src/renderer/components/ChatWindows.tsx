import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensors, useSensor, pointerWithin, useDndContext, useDndMonitor, useDraggable, useDroppable, type DragEndEvent, type CollisionDetection, type DndMonitorListener } from '@dnd-kit/core';
import { AnimatePresence } from 'framer-motion';
import { widgetCollisionTargets } from '../lib/widget-arrangement';
import { ChatWindowContext } from '../lib/chat-window-context';
import { createPortal } from 'react-dom';
import { toolKind } from '../../main/tool-surfaces-types';
import { createPaneHost, PaneSlot } from './PaneSlot';
import { DetachedWindow } from './DetachedWindow';
import { createWidgetMotion } from '../lib/widget-motion';
import { useTranslation } from 'react-i18next';
import { clampRatio, dockPane, isWidgetPane, widgetWindowHit, panes, removePane, replaceNode, swapPanes, windowAreas, type DockTarget, type SnapZone, type PaneId, type Placement, type WindowChoice, type WindowLayout } from '../lib/chat-windows';
import { WindowChoices, WindowGrip, WindowMenuButton, WindowPicker } from './ChatWindowPicker';
import { PopoverSurface } from './PopoverSurface';
import { Icon } from './Icon';
import s from './ChatWindows.module.scss';

type Dock = (id: PaneId, placement: Placement) => void;
type SpatialPreview = { id: PaneId; placement?: Placement };
const SharedDrag = createContext<((preview?: SpatialPreview) => void) | null>(null);
const WindowPreview = createContext<SpatialPreview | undefined>(undefined);

// The spatial runtime owns pointer capture across displays. Use the same
// registered Drop nodes as dnd-kit, without starting a second pointer sensor.
export function useWindowDrops() {
  const { droppableContainers } = useDndContext();
  const preview = useContext(SharedDrag);
  const measure = () => droppableContainers.getEnabled().flatMap(({ data, node }) => {
    const zone = data.current;
    if (!node.current || !zone || (zone.paneId !== 'workspace' && zone.edge !== 'fill') || zone.edge === 'center') return [];
    const rect = node.current.getBoundingClientRect();
    const placement: Placement = { target: zone.paneId, edge: zone.edge };
    return rect.width && rect.height ? [{ placement, rect }] : [];
  });
  return { preview, measure };
}

const detachLabel = (id: PaneId) => isWidgetPane(id) ? 'widgets.moveToDesktop' : 'widget.external';

// dnd-kit keeps the original event, but its delta is in CSS pixels and can
// include scrolling. Share the actual screen point with all drop monitors.
const widgetPointers = new WeakMap<PointerEvent, PointerEvent>();

type DragCoordinates = Pick<DragEndEvent, 'active' | 'activatorEvent' | 'delta'>;
export function dragPointer({ activatorEvent, delta }: DragCoordinates) {
  if (!(activatorEvent instanceof PointerEvent)) return;
  const pointer = widgetPointers.get(activatorEvent);
  return {
    x: pointer?.clientX ?? activatorEvent.clientX + delta.x,
    y: pointer?.clientY ?? activatorEvent.clientY + delta.y,
    screen: {
      x: pointer?.screenX ?? activatorEvent.screenX + delta.x,
      y: pointer?.screenY ?? activatorEvent.screenY + delta.y,
    },
  };
}

// Leave room for the eight edge targets before treating a drag as a pop-out.
export function outsideDrop(event: DragCoordinates) {
  if (!event.active.data.current?.detach) return;
  const pointer = dragPointer(event);
  if (!pointer) return;
  const { x, y } = pointer;
  if (x >= -12 && y >= -12 && x <= window.innerWidth + 12 && y <= window.innerHeight + 12) return;
  return pointer.screen;
}

// Only widget grips and docked widget headers can land in composer/header slots.
const collisions: CollisionDetection = args => {
  const item = args.active.data.current;
  const widget = isWidgetPane(item?.paneId);
  if (widget) {
    const slots = args.droppableContainers.filter(c => !c.disabled && c.data.current?.placement);
    const targets = widgetCollisionTargets(args.pointerCoordinates, slots.flatMap(c => {
      const rect = args.droppableRects.get(c.id);
      return rect ? [{ id: c.id, ...rect }] : [];
    }));
    if (targets.length) return targets;
  }
  const canvas = { ...args, droppableContainers: args.droppableContainers.filter(c =>
    !c.data.current?.placement || (widget && !args.pointerCoordinates)) };
  if (!args.pointerCoordinates) return closestCenter(canvas);
  const hits = pointerWithin(canvas);
  const workspace = hits.find(hit => hit.data?.droppableContainer.data.current?.paneId === 'workspace');
  if (item?.floating && widget) {
    return hits.filter(hit => {
      const zone = hit.data?.droppableContainer.data.current;
      const rect = args.droppableRects.get(hit.id);
      return zone && rect && widgetWindowHit(args.pointerCoordinates!, { target: zone.paneId, edge: zone.edge }, rect);
    });
  }
  if (item?.floating || widget) {
    return workspace ? [workspace] : hits.filter(hit => hit.data?.droppableContainer.data.current?.edge === 'fill');
  }
  if (!workspace) return hits;
  if ((item?.chatId || item?.choice) && !workspace.data?.droppableContainer.data.current?.edge.includes('-')) {
    const local = hits.filter(hit => {
      const zone = hit.data?.droppableContainer.data.current;
      return hit !== workspace && !(zone?.paneId === 'main' && zone.edge === 'fill');
    });
    if (local.length) return local;
  }
  return [workspace];
};

export function ChatWindowDrag({ dock, addWindow, children }: {
  dock: Dock; addWindow: (choice: WindowChoice, placement: Placement) => void; children: ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor));
  const tracking = useRef<AbortController>(undefined);
  const stopTracking = () => tracking.current?.abort();
  useLayoutEffect(() => stopTracking, []);
  const [preview, setPreview] = useState<SpatialPreview>();
  return <SharedDrag.Provider value={setPreview}>
    <WindowPreview.Provider value={preview}>
    <DndContext sensors={sensors} collisionDetection={collisions}
      onDragStart={({ active, activatorEvent }) => {
        stopTracking();
        if (!isWidgetPane(active.data.current?.paneId) || !(activatorEvent instanceof PointerEvent)) return;
        const controller = tracking.current = new AbortController();
        const sample = (event: PointerEvent) => {
          if (event.pointerId === activatorEvent.pointerId) widgetPointers.set(activatorEvent, event);
        };
        window.addEventListener('pointermove', sample, { capture: true, signal: controller.signal });
        window.addEventListener('pointerup', sample, { capture: true, signal: controller.signal });
      }}
      onDragCancel={stopTracking}
      onDragEnd={event => {
        stopTracking();
        const { active, over } = event;
        const point = outsideDrop(event);
        if (point) return active.data.current?.detach(point);
        const source = active.data.current, target = over?.data.current;
        if (!target?.edge || !source) return;
        if (target.edge === 'center') {
          if (target.ready) source.maximize?.();
          return;
        }
        const placement = { target: target.paneId, edge: target.edge };
        if (source.choice) addWindow(source.choice, placement);
        else if (source.paneId || source.chatId) dock(source.paneId ?? source.chatId, placement);
      }}>
      {children}
    </DndContext>
    </WindowPreview.Provider>
  </SharedDrag.Provider>;
}

// A standalone library (including a preview) still handles its own folder drags.
type LibraryEvents = { onDragEnd: (event: DragEndEvent) => void };
export function DragMonitor(events: DndMonitorListener) {
  useDndMonitor(events);
  return null;
}
export function LibraryDrag({ children, ...events }: LibraryEvents & { children: ReactNode }) {
  return useContext(SharedDrag) ? <><DragMonitor {...events} />{children}</>
    : <DndContext {...events} collisionDetection={args => args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)}>{children}</DndContext>;
}

const zones = ['top-left', 'top', 'top-right', 'left', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const;

function Drop({ paneId, edge }: { paneId: DockTarget; edge: SnapZone | 'fill' }) {
  const { setNodeRef } = useDroppable({ id: 'window-' + paneId + '-' + edge, data: { paneId, edge } });
  return paneId === 'workspace'
    ? <div ref={setNodeRef} style={{ gridArea: edge }} />
    : <div ref={setNodeRef} className={s.zone} data-edge={edge} />;
}

// Stay outside the scrollable canvas so the target doesn't move with the panes.
function MaximizeDrop() {
  const { t } = useTranslation();
  const { active, activatorEvent } = useDndContext();
  const source = active?.data.current;
  // A single pane still previews its full-size landing, without creating a split to restore.
  const enabled = !!source?.paneId && !source.floating && activatorEvent instanceof PointerEvent;
  const [ready, setReady] = useState(false);
  const { setNodeRef, isOver } = useDroppable({
    id: 'window-workspace-center', disabled: !enabled,
    data: { paneId: 'workspace', edge: 'center', ready },
  });
  useLayoutEffect(() => {
    if (!isOver || !enabled) return;
    const timer = window.setTimeout(() => setReady(true), 150);
    return () => {
      window.clearTimeout(timer);
      setReady(false);
    };
  }, [isOver, enabled]);
  if (!enabled) return null;
  return <>
    <div ref={setNodeRef} className={s.center} />
    {isOver && ready && <div className={s.preview} data-edge="center" data-over="true">
      <span>{t('chat.sidebar.expand')}</span>
    </div>}
  </>;
}

// Preview the same tree that will be committed on release. The live chat panes
// keep their sizes (and scroll positions) while the pointer moves between zones.
function DockPreview({ tree, mainId, frame }: {
  tree: WindowLayout; mainId: number | null; frame: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const { active, over } = useDndContext();
  const spatial = useContext(WindowPreview);
  const [outside, setOutside] = useState(false);
  useDndMonitor({
    onDragMove(event) {
      // dnd-kit dispatches moves from an effect. Only schedule updates on boundary crossings.
      const next = !!outsideDrop(event);
      if (next !== outside) setOutside(next);
    },
    onDragEnd: () => setOutside(false),
    onDragCancel: () => setOutside(false),
  });
  const source = active?.data.current;
  const target = over?.data.current;
  // Only preview the geometry. A new chat gets its real ID after a successful drop.
  const choice = source?.choice === 'new' ? -1 : source?.choice;
  const item = spatial?.id ?? choice ?? source?.paneId ?? source?.chatId;
  const id = typeof item === 'number' && (!mainId || item === mainId) ? 'main' : item;
  const edge = spatial?.placement?.edge ?? target?.edge, pane = spatial?.placement?.target ?? target?.paneId;
  const preview = useMemo(() => {
    const node = frame.current;
    if (!node || !id || !edge || edge === 'center' || pane === id) return;
    const next = dockPane(tree, id, pane, edge, !mainId);
    if (tree === next) return;
    return windowAreas(next, node.clientWidth, node.clientHeight).windows.get(id);
  }, [tree, id, pane, edge, frame, mainId]);
  if (!id) return null;
  if (outside) return <div className={s.detachHint} data-native-overlay>
    <Icon name={isWidgetPane(id) ? "monitor" : "external"} size={15} />{t(detachLabel(id))}
  </div>;
  return <>
    <div className={`${s.zones} ${s.guides}`} data-native-overlay>
      {zones.map(zone => <i key={zone} style={{ gridArea: zone }} data-zone={zone} data-active={zone === edge} />)}
    </div>
    {preview && <div className={s.preview} data-edge={edge} data-over="true"
      style={{ left: preview.x, top: preview.y, width: preview.width, height: preview.height }}>
      {edge !== 'fill' && <span>{t('chatWindows.' + edge)}</span>}
    </div>}
  </>;
}

type Controls = {
  id: PaneId;
  panel: boolean;
  detach?: (point?: { x: number; y: number }) => void;
  drag: ReturnType<typeof useDraggable>;
  close: () => void;
  maximize?: () => void;
  maximized: boolean;
};

const PaneContext = createContext<Controls | null>(null);

export function PaneControls({ children, actions, onDock, onRestore }: {
  children: ReactNode; actions?: ReactNode; onDock?: () => void; onRestore?: () => void;
}) {
  const pane = useContext(PaneContext);
  const { t } = useTranslation();
  const external = useContext(ChatWindowContext);
  if (external || !pane) return external ? <div className={s.controls}>
    <button type="button" data-guide-dock title={t('workspace.dockChat')} aria-label={t('workspace.dockChat')} onClick={external.dock}>
      <Icon name="sidebar" size={16} />
    </button>
    {children}
  </div> : children;
  const { drag, close, maximize, maximized } = pane;
  const size = t(maximized ? 'chatWindows.restore' : pane.panel ? 'chatWindows.maximizePanel' : 'chatWindows.maximize');
  const closeLabel = t(pane.panel ? 'chatWindows.closePanel' : 'chatWindows.close');
  return <div className={s.controls} data-tool-controls={actions ? true : undefined}>
    <div className={s.caption} {...drag.listeners}>
      <button type="button" ref={drag.setActivatorNodeRef} {...drag.attributes}
        title={t('chatWindows.move')} aria-label={t('chatWindows.move')} data-guide-move className={s.grip}>
        <WindowGrip />
      </button>
      {children}
    </div>
    {onDock ? <button type="button" title={t('chatWindows.dockTool')} onClick={onDock}><Icon name="split" size={16} /></button>
      : <WindowMenuButton source={pane.id} />}
    {actions}
    {pane.detach && <button type="button" data-guide-detach={typeof pane.id === "number" || pane.id === "main" || undefined} title={t(detachLabel(pane.id))} aria-label={t(detachLabel(pane.id))}
      onClick={() => pane.detach?.()}><Icon name={isWidgetPane(pane.id) ? "monitor" : "external"} size={15} /></button>}
    {maximize && <button type="button" title={size} aria-label={size} aria-pressed={maximized} onClick={onRestore ?? maximize}><Icon name="expand" size={14} /></button>}
    <button type="button" onClick={close} title={closeLabel} aria-label={closeLabel}><Icon name="close" size={15} /></button>
  </div>;
}

type Props = {
  tree: WindowLayout;
  practice?: boolean;
  mainId: number | null;
  update: (change: (tree: WindowLayout) => WindowLayout) => void;
  close: (id: PaneId) => void;
  children: ReactNode;
  renderPane: (id: Exclude<PaneId, 'main' | 'empty'>) => ReactNode;
  maximized: PaneId | null;
  maximize: (id: PaneId | null) => void;
};

type PaneProps = Pick<Props, 'close' | 'maximize' | 'maximized' | 'children'> & {
  id: PaneId;
  split: boolean;
  style?: CSSProperties;
  short: boolean;
};

const landing = { stiffness: 270, damping: 28, clamp: true };

function paneBounds(surface: HTMLElement) {
  const { left, top } = surface.parentElement!.getBoundingClientRect();
  return {
    left: left + surface.offsetLeft, top: top + surface.offsetTop,
    width: surface.offsetWidth, height: surface.offsetHeight,
  };
}

function ChatPane({ id, split, style, short, close, maximize, maximized, children }: PaneProps) {
  const workspace = useContext(WindowChoices);
  const external = workspace?.external(id);
  const surface = useRef<HTMLDivElement>(null);
  const source = id === 'main' ? workspace?.mainId : id;
  const canDetach = !isWidgetPane(id) || window.electronAPI?.platform === 'win32';
  const detach = source && source !== 'empty' && workspace && !external && canDetach
    ? (point?: { x: number; y: number }) => workspace.detach(source, surface.current?.querySelector('h1')?.textContent || 'Chatter', point)
    : undefined;
  // Keep the content and its effects mounted when the slot moves to another document.
  const [host] = useState(() => typeof id === 'string' && id !== 'main' && id !== 'empty' && !toolKind(id) && !isWidgetPane(id)
    ? createPaneHost() : null);
  const toggleMaximize = () => maximize(maximized ? null : id);
  const dragId = 'pane-' + id;
  const drag = useDraggable({ id: dragId, disabled: !!external || id === 'empty',
    data: { paneId: id, detach, maximize: split ? toggleMaximize : undefined } });
  const [reducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)'));
  const movement = useRef<ReturnType<typeof createWidgetMotion> | null>(null);
  const [moving, setMoving] = useState(false);
  const move = useRef<((dx: number, dy: number) => void) | null>(null);
  useDndMonitor({
    onDragStart({ active, activatorEvent }) {
      const node = surface.current;
      if (active.id !== dragId || !node) return;
      const reduced = reducedMotion.matches;
      const base = paneBounds(node);
      const bounds = node.closest('[data-chat-windows]')!.getBoundingClientRect();
      const pointer = activatorEvent as PointerEvent;
      const x = pointer.clientX ?? base.left + base.width / 2;
      const y = pointer.clientY ?? base.top + base.height / 2;
      const scale = Math.min(244 / base.width, 184 / base.height, .6);
      const width = base.width * scale, height = base.height * scale;
      node.style.setProperty('--mini-scale', String(1 / scale));
      const title = node.querySelector<HTMLElement>(`.${s.caption} h1`);
      setMoving(true);
      const spring = movement.current ??= createWidgetMotion(node, base, () => {
        if (!move.current) { movement.current = null; setMoving(false); }
      }, (sx, sy, width) => {
        // Keep the actual heading readable, even when docking changes the aspect ratio.
        if (!title) return;
        const size = Math.max(.75, Math.min(sx, sy));
        title.style.setProperty('--title-scale', `${size / sx}, ${size / sy}`);
        title.style.setProperty('--title-limit', `${width * .84 / size}px`);
      });
      move.current = (dx, dy) => {
        spring.move(base, {
          width, height,
          left: Math.max(bounds.left + 8, Math.min(bounds.right - width - 8, x + dx - width / 2)),
          top: Math.max(bounds.top + 8, Math.min(bounds.bottom - height - 8, y + dy + 18)),
        }, reduced, true);
      };
      move.current(0, 0);
    },
    onDragMove({ delta }) { move.current?.(delta.x, delta.y); },
  });
  useLayoutEffect(() => {
    const spring = movement.current, node = surface.current;
    if (!spring || drag.isDragging) return;
    move.current = null;
    if (!node) {
      spring.stop();
      movement.current = null;
      setMoving(false);
      return;
    }
    const base = paneBounds(node);
    if (!spring.move(base, base, reducedMotion.matches, false, landing)) {
      movement.current = null;
      setMoving(false);
    }
  }, [drag.isDragging, style?.left, style?.top, style?.width, style?.height, reducedMotion]);
  useLayoutEffect(() => () => movement.current?.stop(), []);
  const content = <PaneContext.Provider value={{
    id, drag, detach, close: () => close(id), maximized: !!maximized, panel: typeof id === 'string' && id !== 'main',
    maximize: split || maximized ? toggleMaximize : undefined,
  }}>{children}</PaneContext.Provider>;
  return <>
    {host && createPortal(<ChatWindowContext.Provider value={external ?? null}>{content}</ChatWindowContext.Provider>, host)}
    {external && host ? <DetachedWindow id={id} {...external}><PaneSlot host={host} /></DetachedWindow> :
      <div ref={drag.setNodeRef} data-chat-pane={id} className={s.pane}
        hidden={maximized !== null && maximized !== id} data-short={short} style={style}
        data-held={drag.isDragging} data-settling={moving && !drag.isDragging}>
        <div className={s.surface} ref={surface}>{host ? <PaneSlot host={host} /> : content}</div>
        {split && (id === 'empty' ? <Drop paneId={id} edge="fill" /> :
          (['top','left','right','bottom'] as const).map(edge => <Drop key={edge} paneId={id} edge={edge} />))}
      </div>}
  </>;
}

function Vacancy({ open, onOpen, onCollapse }: { open: boolean; onOpen: () => void; onCollapse: () => void }) {
  const { t } = useTranslation();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) menu.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [open]);
  const collapse = () => {
    onCollapse();
    trigger.current?.focus({ preventScroll: true });
  };
  return <>
    <button type="button" ref={trigger} className={s.pick} aria-expanded={open} tabIndex={open ? -1 : 0}
      aria-label={t('chatWindows.pick')} title={t('chatWindows.pick')} onClick={onOpen}>
      <Icon name="plus" size={20} />
    </button>
    <AnimatePresence initial={false}>
      {open && <PopoverSurface ref={menu} className={s.picker} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.currentTarget.querySelector('[data-dragging="true"]')) return;
        event.stopPropagation();
        collapse();
      }}>
        <WindowPicker source="empty" onCollapse={collapse} />
      </PopoverSurface>}
    </AnimatePresence>
  </>;
}

export function ChatWindows({ tree, practice, mainId, update, close, children, renderPane, maximized, maximize }: Props) {
  const { t } = useTranslation();
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [resizing, setResizing] = useState<WindowLayout>();
  const layout = resizing ?? tree;
  // Expanded sidebar tools share the canvas without changing the saved split.
  const ids = useMemo(() => {
    const items = panes(tree);
    if (maximized && !items.includes(maximized)) items.push(maximized);
    return items.includes('main') ? ['main' as const, ...items.filter(id => id !== 'main')] : items;
  }, [tree, maximized]);
  const split = ids.length > 1 && !maximized;
  const detached = useContext(WindowChoices)?.detached;
  const mounted = useMemo(() => [...ids, ...(detached ?? []).filter(id => typeof id === 'string' && !ids.includes(id))], [ids, detached]);
  // Pointer moves only change geometry. Keep chat subtrees out of the resize loop.
  const contents = useMemo(() => new Map(mounted.map(id => [id, id === 'main' ? children : id === 'empty' ? null : renderPane(id)])),
    [mounted, children, renderPane]);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node || !split) return;
    // clientWidth/Height round fractional pixels, which can toggle both scrollbars every frame.
    const measure = ({ width, height }: DOMRectReadOnly) => setSize({ width, height });
    measure(node.getBoundingClientRect());
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect));
    observer.observe(node);
    return () => observer.disconnect();
  }, [split]);
  const { windows, handles, width, height, space } = windowAreas(layout, size.width, size.height, practice ? { x: 260, y: 220 } : undefined);
  // When one slot is filled, 'space' becomes 'empty'. Never move the old menu's exit there.
  const vacancies = space ? 2 : ids.includes('empty') ? 1 : 0;
  const [pickerFor, setPickerFor] = useState<number>();
  useLayoutEffect(() => setPickerFor(undefined), [vacancies]);
  const collapse = () => setPickerFor(undefined);
  const reveal = () => setPickerFor(vacancies);
  const closeVacancy = (id: 'main' | 'empty' | 'space') => (
    <div className={`${s.controls} ${s.vacancyControls}`}>
      <button type="button" aria-label={t('chatWindows.closePanel')} title={t('chatWindows.closePanel')}
        onClick={() => update(current => removePane(current, id))}>
        <Icon name="close" size={15} />
      </button>
    </div>
  );
  const canvas = (
    <div className={s.canvas} style={split ? { width, height } : undefined}>
      <div className={s.zones}>
        {zones.map(edge => <Drop key={edge} paneId="workspace" edge={edge} />)}
      </div>
      <DockPreview tree={tree} mainId={mainId} frame={frame} />
      {!mainId && tree === 'main' && !maximized && <Drop paneId="main" edge="fill" />}
      {space && !maximized && <div className={s.space}
        style={{ left: space.x, top: space.y, width: space.width, height: space.height }}>
        <Vacancy open={false} onCollapse={collapse} onOpen={() => {
          update(current => swapPanes(current, 'empty', 'space'));
          reveal();
        }} />
        {closeVacancy('space')}
        <Drop paneId="space" edge="fill" />
      </div>}
      {mounted.map(id => {
        const rect = split ? windows.get(id) : undefined;
        return <ChatPane key={id} id={id} split={split} maximized={maximized} maximize={maximize} close={close}
          short={!!rect && rect.height < 500}
          style={rect && { left: rect.x, top: rect.y, width: rect.width, height: rect.height }}>
          {id === 'empty'
            ? <Vacancy key={vacancies} open={pickerFor === vacancies} onCollapse={collapse} onOpen={reveal} />
            : contents.get(id)}
          {split && (id === 'empty' || (id === 'main' && !mainId)) && closeVacancy(id)}
        </ChatPane>;
      })}
      {!maximized && handles.map(({ area, split: node, offset, min, max }, index) => {
        const x = node.axis === 'x', length = x ? area.width : area.height;
        const style = x ? { left: area.x + offset - 4, top: area.y, height: area.height, width: 8 }
          : { top: area.y + offset - 4, left: area.x, width: area.width, height: 8 };
        const resize = (position: number) => {
          const ratio = clampRatio(Math.max(min, Math.min(max, position)) / length);
          return replaceNode(layout, node, { ...node, ratio });
        };
        return <div key={index} role="separator" aria-label={t('chatWindows.resize')} tabIndex={0}
          aria-orientation={x ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(100 * offset / length)}
          className={s.handle} style={{ ...style, zIndex: 5 + handles.length - index }}
          onPointerDown={e => { if (!e.button) e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={e => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const rect = e.currentTarget.parentElement!.getBoundingClientRect();
            setResizing(resize(x ? e.clientX - rect.left - area.x : e.clientY - rect.top - area.y));
          }}
          onLostPointerCapture={() => {
            if (resizing) update(() => resizing);
            setResizing(undefined);
          }}
          onDoubleClick={() => update(() => resize(length / 2))}
          onKeyDown={e => {
            const delta = e.key === (x ? 'ArrowLeft' : 'ArrowUp') ? -24 : e.key === (x ? 'ArrowRight' : 'ArrowDown') ? 24 : 0;
            if (delta) { e.preventDefault(); update(() => resize(offset + delta)); }
          }} />;
      })}
    </div>
  );
  return <div className={s.workspace}>
    <div className={s.frame} ref={frame} data-chat-windows data-split={split} data-resizing={!!resizing}>
      {canvas}
    </div>
    <MaximizeDrop />
  </div>;
}
