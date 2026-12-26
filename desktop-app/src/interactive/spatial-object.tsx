import * as React from 'react';
import type { Point, Scene } from '../renderer/lib/native-effect-scene';
import type { Interaction } from '../renderer/lib/native-effect-interaction';
import type { ScreenView } from '../main/effect-desktop';
import type { layerEvents } from './layer-events';

type Props = React.PropsWithChildren<{
  id?: string;
  position?: Point & { width?: number; height?: number };
  anchor?: number | { id?: number; windowId?: number; rect: Point } | null;
  elevation?: 'auto' | 'attached' | 'floating' | 'interactive';
  draggable?: boolean;
  onInteraction?: (event: Interaction & { position: Point }) => void;
}>;
type Placement = Point & { windowId?: number; raised: boolean; hidden: boolean };
type Gesture = { origin: Point; delta: Point; held: boolean; hover: boolean; moved: boolean };
type Binding = { id: number; offset: Point };
const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const zero: NonNullable<Props['position']> = { x: 0, y: 0 };

// The WindowOverlay controller owns placement. Other windows only project its
// last pose and forward input through the extension's existing event queue.
export function spatialObject({
  events, controller, desktop, useScene, useInteraction, toScreen, fromScreen, control, AttachedWindow,
}: {
  events?: ReturnType<typeof layerEvents>; controller: boolean; desktop: boolean;
  useScene(): Scene;
  useInteraction(target: React.RefObject<Element | null>, handler: (event: Interaction) => void): void;
  toScreen(p: Point): Point; fromScreen(p: Point): Point;
  control?: {
    windows(): ScreenView[];
    windowAt(x: number, y: number): ScreenView | undefined;
    useAnchor(id?: number): { windowId?: number; rect: Point } | undefined;
  };
  AttachedWindow: React.ComponentType<React.PropsWithChildren<{ windowId?: number; x: number; y: number; raised?: boolean }>>;
}) {
  return function SpatialObject({ id = 'default', position = zero, anchor,
    elevation = 'auto', draggable = false, onInteraction, children }: Props) {
    const scene = useScene();
    const owner = controller || !events;
    const channel = 'chatter:spatial:' + id;
    const handle = React.useRef<HTMLDivElement>(null);
    const [remote, setRemote] = React.useState<Placement>();
    const [, redraw] = React.useReducer(n => n + 1, 0);
    const gesture = React.useRef<Gesture>({ origin: zero, delta: zero, held: false, hover: false, moved: false }).current;
    const placed = React.useRef<Binding | null | undefined>(undefined);
    // undefined follows the initial anchor, null is a free drop, a binding
    // follows the recipient window independently of its position on screen.
    const binding = placed.current;
    const anchorId = typeof anchor === 'number' ? anchor : anchor?.id;
    const current = control?.useAnchor(binding === undefined ? anchorId : undefined);
    const target = anchorId != null && control ? current : typeof anchor === 'object' ? anchor : null;
    const windowId = binding === undefined ? target?.windowId : binding?.id;
    const win = windowId == null ? undefined : control?.windows().find(w => w.id === windowId);
    const base = binding && win ? add(win.rect, binding.offset) : binding === undefined && target ? target.rect : zero;
    const origin = add(base, position);
    const point = gesture.held ? add(gesture.origin, gesture.delta) : add(origin, gesture.delta);
    const raised = elevation === 'floating' || (elevation !== 'attached' && (gesture.held || gesture.hover));
    const local = !!win && elevation !== 'floating' && !(gesture.held && elevation !== 'attached');
    const hidden = !gesture.held && ((binding === undefined && anchorId != null && !target)
      || (windowId != null && (!win || !win.visible)));
    const offset = local ? sub(point, win.rect) : point;
    const pose = React.useMemo<Placement>(() => ({
      x: offset.x, y: offset.y, windowId: local ? windowId : undefined, raised, hidden,
    }), [offset.x, offset.y, local, windowId, raised, hidden]);

    function input(event: Interaction) {
      const g = gesture;
      if (event.type === 'enter' || event.type === 'leave') g.hover = event.type === 'enter';
      if (draggable && event.type === 'down') {
        g.origin = add(origin, g.delta);
        g.held = true;
        g.moved = false;
        g.delta = zero;
      }
      if (g.held && event.type === 'drag') g.moved = true;
      if (g.held && g.moved && (event.type === 'drag' || event.type === 'up'))
        g.delta = { x: event.dx, y: event.dy };
      const next = g.held ? add(g.origin, event.type === 'cancel' ? zero : g.delta) : add(origin, g.delta);
      if (g.held && (event.type === 'up' || event.type === 'cancel')) {
        g.held = false;
        if (event.type === 'up' && g.moved && elevation === 'auto' && scene.desktop) {
          const hit = control?.windowAt(event.x, event.y);
          placed.current = hit && (hit.kind === 'main' || hit.kind === 'chat')
            ? { id: hit.id, offset: sub(sub(next, position), hit.rect) } : null;
          g.delta = placed.current ? zero : sub(next, position);
        } else g.delta = sub(next, origin);
      }
      redraw();
      onInteraction?.({ ...event, position: next });
    }
    events?.useEvent(channel, (value, source) => {
      if (owner) {
        if (value === null) void events.emit(channel, pose, source);
        else input(value as Interaction);
      } else if (source.layer === 'WindowOverlay') setRemote(value as Placement);
    });
    React.useLayoutEffect(() => {
      if (events && owner) void events.emit(channel, pose);
    }, [channel, pose, owner]);
    React.useLayoutEffect(() => {
      if (events && !owner) void events.emit(channel);
    }, [channel, owner]);
    useInteraction(handle, event => {
      const scale = scene.view?.scale ?? 1;
      const data = { ...event, ...toScreen({ x: event.x, y: event.y }), dx: event.dx * scale, dy: event.dy * scale };
      if (owner) input(data);
      else void events?.emit(channel, data);
    });
    const view = owner ? pose : remote;
    if (!view || view.hidden || (!desktop && scene.desktop) || (desktop && !events)) return null;
    const bound = view.windowId != null;
    const pos = bound ? view : fromScreen(view);
    return <AttachedWindow windowId={view.windowId} x={pos.x} y={pos.y} raised={view.raised}>
      <div ref={draggable || onInteraction || elevation === 'interactive' || elevation === 'auto' ? handle : undefined}
        style={{ position: 'absolute', width: position.width ?? 'max-content', height: position.height,
          transformOrigin: '0 0', transform: bound ? undefined :
            `translate3d(${pos.x}px,${pos.y}px,0) scale(${1 / (scene.view?.scale ?? 1)})` }}>
        {children}
      </div>
    </AttachedWindow>;
  };
}
