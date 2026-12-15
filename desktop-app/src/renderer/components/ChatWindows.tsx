import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensors, useSensor, pointerWithin, useDndContext, useDndMonitor, useDraggable, useDroppable, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { useReducedMotion } from 'framer-motion';
import { createWidgetMotion } from '../lib/widget-motion';
import { useTranslation } from 'react-i18next';
import { clampRatio, dockPane, panes, removePane, replaceNode, swapPanes, windowAreas, type DockTarget, type SnapZone, type PaneId, type Placement, type WindowChoice, type WindowLayout } from '../lib/chat-windows';
import { WindowGrip, WindowMenuButton } from './ChatWindowPicker';
import { Icon } from './Icon';
import s from './ChatWindows.module.scss';

type Dock = (id: PaneId, placement: Placement) => void;
const SharedDrag = createContext(false);

export function ChatWindowDrag({ dock, addWindow, children }: {
  dock: Dock; addWindow: (choice: WindowChoice, placement: Placement) => void; children: ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor));
  return <SharedDrag.Provider value={true}>
    <DndContext sensors={sensors} collisionDetection={args => {
      if (!args.pointerCoordinates) return closestCenter(args);
      const hits = pointerWithin(args);
      const workspace = hits.find(hit => hit.data?.droppableContainer.data.current?.paneId === 'workspace');
      // Floating tools keep free movement in the middle, even above a split.
      if (args.active.data.current?.floating) return workspace ? [workspace] : hits.filter(hit => hit.data?.droppableContainer.data.current?.edge === 'fill');
      if (!workspace) return hits;
      // Adding from the library can still split a specific pane. Moving its
      // title, or aiming for a corner, always addresses the whole workspace.
      if ((args.active.data.current?.chatId || args.active.data.current?.choice) && !workspace.data?.droppableContainer.data.current?.edge.includes('-')) {
        const local = hits.filter(hit => {
          const zone = hit.data?.droppableContainer.data.current;
          return hit !== workspace && !(zone?.paneId === 'main' && zone.edge === 'fill');
        });
        if (local.length) return local;
      }
      return [workspace];
    }}
      onDragEnd={({ active, over }) => {
        const source = active.data.current, target = over?.data.current;
        if (!target?.edge || !source) return;
        const placement = { target: target.paneId, edge: target.edge };
        if (source.choice) addWindow(source.choice, placement);
        else if (source.paneId || source.chatId) dock(source.paneId ?? source.chatId, placement);
      }}>
      {children}
    </DndContext>
  </SharedDrag.Provider>;
}

// A standalone library (including a preview) still handles its own folder drags.
type LibraryEvents = { onDragStart: (event: DragStartEvent) => void; onDragEnd: (event: DragEndEvent) => void; onDragCancel: () => void };
function DragMonitor(events: LibraryEvents) {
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

// Preview the same tree that will be committed on release. The live chat panes
// keep their sizes (and scroll positions) while the pointer moves between zones.
function DockPreview({ tree, mainId, frame }: {
  tree: WindowLayout; mainId: number | null; frame: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const { active, over } = useDndContext();
  const source = active?.data.current;
  const target = over?.data.current;
  // Only preview the geometry. A new chat gets its real ID after a successful drop.
  const choice = source?.choice === 'new' ? -1 : source?.choice;
  const item = choice ?? source?.paneId ?? source?.chatId;
  const id = typeof item === 'number' && (!mainId || item === mainId) ? 'main' : item;
  const edge = target?.edge, pane = target?.paneId;
  const preview = useMemo(() => {
    const node = frame.current;
    if (!node || !id || !edge || pane === id) return;
    const next = dockPane(tree, id, pane, edge, !mainId);
    if (tree === next) return;
    return windowAreas(next, node.clientWidth, node.clientHeight).windows.get(id);
  }, [tree, id, pane, edge, frame, mainId]);
  if (!id) return null;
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
  if (!pane) return children;
  const { drag, close, maximize, maximized } = pane;
  const size = t(maximized ? 'chatWindows.restore' : pane.panel ? 'chatWindows.maximizePanel' : 'chatWindows.maximize');
  const closeLabel = t(pane.panel ? 'chatWindows.closePanel' : 'chatWindows.close');
  return <div className={s.controls} data-tool-controls={actions ? true : undefined}>
    <div className={s.caption} {...drag.listeners}>
      <button type="button" ref={drag.setActivatorNodeRef} {...drag.attributes}
        title={t('chatWindows.move')} aria-label={t('chatWindows.move')} className={s.grip}>
        <WindowGrip />
      </button>
      {children}
    </div>
    {onDock ? <button type="button" title={t('chatWindows.dockTool')} onClick={onDock}><Icon name="split" size={16} /></button>
      : <WindowMenuButton source={pane.id} />}
    {actions}
    {maximize && <button type="button" title={size} aria-label={size} aria-pressed={maximized} onClick={onRestore ?? maximize}><Icon name="expand" size={14} /></button>}
    <button type="button" onClick={close} title={closeLabel} aria-label={closeLabel}><Icon name="close" size={15} /></button>
  </div>;
}

type Props = {
  tree: WindowLayout;
  mainId: number | null;
  update: (change: (tree: WindowLayout) => WindowLayout) => void;
  close: (id: PaneId) => void;
  children: ReactNode;
  empty: ReactNode;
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

function paneBounds(surface: HTMLElement) {
  const { left, top, width, height } = surface.parentElement!.getBoundingClientRect();
  return { left, top, width, height };
}

function ChatPane({ id, split, style, short, close, maximize, maximized, children }: PaneProps) {
  // dnd-kit measures the stationary pane. Only its live contents follow the spring.
  const drag = useDraggable({ id: 'pane-' + id, data: { paneId: id }, disabled: id === 'empty' });
  const surface = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const movement = useRef<ReturnType<typeof createWidgetMotion> | null>(null);
  const [settling, setSettling] = useState(false);
  const move = useRef<((dx: number, dy: number) => void) | null>(null);
  useDndMonitor({
    onDragStart({ active, activatorEvent }) {
      const node = surface.current;
      if (active.data.current?.paneId !== id || !node) return;
      const base = paneBounds(node);
      const bounds = node.closest('[data-chat-windows]')!.getBoundingClientRect();
      const pointer = activatorEvent as PointerEvent;
      const x = pointer.clientX ?? base.left + base.width / 2;
      const y = pointer.clientY ?? base.top + base.height / 2;
      const scale = Math.min(244 / base.width, 184 / base.height, .6);
      const width = base.width * scale, height = base.height * scale;
      node.style.setProperty('--mini-scale', String(1 / scale));
      node.dataset.dragTitle = node.querySelector('h1')?.textContent ?? '';
      const spring = movement.current ??= createWidgetMotion(node, base, () => {
        if (!move.current) { movement.current = null; setSettling(false); }
      });
      move.current = (dx, dy) => {
        spring.move(base, {
          width, height,
          left: Math.max(bounds.left + 8, Math.min(bounds.right - width - 8, x + dx - width / 2)),
          top: Math.max(bounds.top + 8, Math.min(bounds.bottom - height - 8, y + dy + 18)),
        }, !!reduced, true);
      };
      move.current(0, 0);
    },
    onDragMove({ delta }) { move.current?.(delta.x, delta.y); },
  });
  useLayoutEffect(() => {
    const spring = movement.current, node = surface.current;
    if (!spring || !node || drag.isDragging) return;
    move.current = null;
    const base = paneBounds(node);
    const moving = spring.move(base, base, !!reduced, false);
    if (!moving) movement.current = null;
    setSettling(moving);
  }, [drag.isDragging, style?.left, style?.top, style?.width, style?.height, reduced]);
  useLayoutEffect(() => () => movement.current?.stop(), []);
  return <div ref={drag.setNodeRef} data-chat-pane={id} className={s.pane}
    hidden={maximized !== null && maximized !== id} data-short={short} style={style}
    data-held={drag.isDragging} data-settling={settling}>
    <div className={s.surface} ref={surface}>
      <PaneContext.Provider value={{
        id, drag, close: () => close(id), maximized: !!maximized, panel: typeof id === 'string' && id !== 'main',
        maximize: split || maximized ? () => maximize(maximized ? null : id) : undefined,
      }}>
        {children}
      </PaneContext.Provider>
    </div>
    {split && (id === 'empty' ? <Drop paneId={id} edge="fill" /> :
      (['top','left','right','bottom'] as const).map(edge => <Drop key={edge} paneId={id} edge={edge} />))}
  </div>;
}

export function ChatWindows({ tree, mainId, update, close, children, empty, renderPane, maximized, maximize }: Props) {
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
  // Pointer moves only change geometry. Keep chat subtrees out of the resize loop.
  const contents = useMemo(() => new Map(ids.map(id => [id, id === 'main' ? children : id === 'empty' ? empty : renderPane(id)])),
    [ids, children, empty, renderPane]);
  const split = ids.length > 1 && !maximized;
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node || !split) return;
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [split]);
  const { windows, handles, width, height, space } = windowAreas(layout, size.width, size.height);
  const closeVacancy = (id: 'main' | 'empty' | 'space') => (
    <div className={`${s.controls} ${s.vacancyControls}`}>
      <button type="button" aria-label={t('chatWindows.closePanel')} title={t('chatWindows.closePanel')}
        onClick={() => update(current => removePane(current, id))}>
        <Icon name="close" size={15} />
      </button>
    </div>
  );
  return <div className={s.frame} ref={frame} data-chat-windows data-split={split} data-resizing={!!resizing}>
    <div className={s.canvas} style={split ? { width, height } : undefined}>
      <div className={s.zones}>
        {zones.map(edge => <Drop key={edge} paneId="workspace" edge={edge} />)}
      </div>
      <DockPreview tree={tree} mainId={mainId} frame={frame} />
      {!mainId && tree === 'main' && !maximized && <Drop paneId="main" edge="fill" />}
      {space && !maximized && <div className={s.space}
        style={{ left: space.x, top: space.y, width: space.width, height: space.height }}>
        <button type="button" aria-label={t('chatWindows.pick')} title={t('chatWindows.pick')}
          onClick={() => update(current => swapPanes(current, 'empty', 'space'))}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M10 3v14M3 10h14" />
          </svg>
        </button>
        {closeVacancy('space')}
        <Drop paneId="space" edge="fill" />
      </div>}
      {ids.map(id => {
        const rect = split ? windows.get(id) : undefined;
        return <ChatPane key={id} id={id} split={split} maximized={maximized} maximize={maximize} close={close}
          short={!!rect && rect.height < 500}
          style={rect && { left: rect.x, top: rect.y, width: rect.width, height: rect.height }}>
          {contents.get(id)}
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
  </div>;
}
