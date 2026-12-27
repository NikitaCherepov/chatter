import * as React from 'react';
import type { Point, Scene } from '../renderer/lib/native-effect-scene';
import type { Interaction, Proximity } from '../renderer/lib/native-effect-interaction';
import type { ScreenDisplay, ScreenView } from '../main/effect-desktop';
import { DESKTOP_PLANE, visibleParts, windowPlane } from '../renderer/lib/window-attachment';
import { surfaceSearch, type SurfaceHit } from './surface-search';
import type { Query, WorldAnchor } from './effect-world';
import type { layerEvents } from './layer-events';
import type { Goal } from './route-planner';
import { travel, type MotionControl, type Travel, type TravelResult } from './spatial-travel';

type SpatialHandle = {
  travelTo(goal: Goal, options?: Travel): Promise<TravelResult>;
  stopTravel(): void;
  attach(windowId: number): boolean;
  detach(): void;
  bringToFront(): void;
  resetPosition(): void;
  visibility(): 'visible' | 'partial' | 'hidden';
};
type Props = React.PropsWithChildren<{
  ref?: React.Ref<SpatialHandle>;
  id?: string;
  position?: Point & { width?: number; height?: number };
  anchor?: number | { id?: number; kind?: string; windowId?: number; rect: Point } | null;
  depth?: 'auto' | 'desktop' | 'window' | 'topmost';
  onCollision?: (hit: SurfaceHit) => void;
  collisions?: Pick<Query, 'kind' | 'properties' | 'excludeSelf'>;
  elevation?: 'auto' | 'attached' | 'floating' | 'interactive';
  draggable?: boolean;
  proximity?: number;
  onProximity?: (event: Proximity) => void;
  onInteraction?: (event: Interaction & { position: Point }) => void;
}>;
type Placement = Point & { windowId?: number; raised: boolean; hidden: boolean };
type Gesture = { origin: Point; delta: Point; held: boolean; hover: boolean; moved: boolean };
type Binding = { id?: number; support?: number; offset: Point };
const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const zero: NonNullable<Props['position']> = { x: 0, y: 0 };

// The WindowOverlay controller owns placement. Other windows only project its
// last pose and forward input through the extension's existing event queue.
export function spatialObject({
  events, controller, desktop, useScene, subscribe, useInteraction, toScreen, fromScreen, control, AttachedWindow,
}: {
  events?: ReturnType<typeof layerEvents>; controller: boolean; desktop: boolean;
  useScene(): Scene;
  subscribe(fn: () => void): () => void;
  useInteraction(target: React.RefObject<Element | null>, handler: (event: Interaction) => void,
    proximity?: number, onProximity?: (event: Proximity) => void, passive?: boolean): void;
  toScreen(p: Point): Point; fromScreen(p: Point): Point;
  control?: MotionControl & {
    windows(): ScreenView[];
    displays(): ScreenDisplay[];
    contacts: ReturnType<typeof surfaceSearch>['contacts'];
    getWorld(): WorldAnchor[];
    windowAt(x: number, y: number): ScreenView | undefined;
    useAnchor(id?: number): { windowId?: number; rect: Point } | undefined;
  };
  AttachedWindow: React.ComponentType<React.PropsWithChildren<{ windowId?: number; x: number; y: number; raised?: boolean }>>;
}) {
  return function SpatialObject({ id = 'default', position = zero, anchor, ref, depth = 'auto', onCollision, collisions,
    elevation = 'auto', draggable = false, onInteraction, proximity, onProximity, children }: Props) {
    const scene = useScene();
    const owner = controller || !events;
    const channel = 'chatter:spatial:' + id;
    const handle = React.useRef<HTMLDivElement>(null);
    const [remote, setRemote] = React.useState<Placement>();
    const [, redraw] = React.useReducer(n => n + 1, 0);
    const gesture = React.useRef<Gesture>({ origin: zero, delta: zero, held: false, hover: false, moved: false }).current;
    const placed = React.useRef<Binding | null | undefined>(undefined);
    const journey = React.useRef<(() => void) | undefined>(undefined);
    React.useLayoutEffect(() => () => journey.current?.(), [channel]);
    const front = React.useRef(false);
    const lastPosition = React.useRef(zero);
    const [size, setSize] = React.useState({ width: 0, height: 0 });
    // undefined follows the initial anchor, null is a free drop, a binding
    // follows the recipient window independently of its position on screen.
    const binding = placed.current;
    const explicit = typeof anchor === 'object' && anchor?.kind === 'window' ? anchor : undefined;
    const anchorId = typeof anchor === 'number' ? anchor : explicit ? undefined : anchor?.id;
    const current = control?.useAnchor(binding === undefined ? anchorId : binding?.support);
    const localAnchor = !control && anchorId != null ? scene.anchors.find(a => a.id === anchorId) : undefined;
    const target = localAnchor ? { rect: toScreen(localAnchor.rect), windowId: undefined }
      : anchorId != null && control ? current : typeof anchor === 'object' ? anchor : null;
    const windowId = binding === undefined ? explicit?.windowId ?? target?.windowId : current?.windowId ?? binding?.id;
    const win = windowId == null ? undefined : control?.windows().find(w => w.id === windowId);
    const support = binding?.support != null ? current : win;
    const base = binding && support ? add(support.rect, binding.offset) : binding === undefined && target ? (explicit && win ? win.rect : target.rect) : zero;
    const origin = add(base, position);
    const lost = !!binding && !support;
    const point = gesture.held ? add(gesture.origin, gesture.delta) : lost ? lastPosition.current : add(origin, gesture.delta);
    const moving = !!journey.current;
    const raised = moving || front.current || depth === 'topmost' || elevation === 'floating' ||
      (elevation !== 'attached' && (gesture.held || gesture.hover));
    const lifting = moving || (gesture.held && elevation !== 'attached');
    const local = !!win && depth !== 'desktop' && !lifting;
    const hidden = !moving && !gesture.held && ((binding === undefined && anchorId != null && !target)
      || (windowId != null && !lost && (!win || !win.visible)) || (depth === 'window' && !win && !!control));
    // A free object starts on its Chatter surface if inside it. Once dropped
    // on bare desktop it stays behind windows, even as they move across it.
    const home = !win && binding === undefined && depth === 'auto' && scene.desktop
      ? control?.windows().find(w => w.id === scene.view?.id && w.visible && point.x >= w.rect.x &&
        point.y >= w.rect.y && point.x < w.rect.x + w.rect.width && point.y < w.rect.y + w.rect.height) : undefined;
    const plane = lifting || depth === 'topmost' || front.current || elevation === 'floating' ? undefined
      : local ? win.id : scene.desktop ? home?.id ?? DESKTOP_PLANE : undefined;
    const relative = local ? win : home;
    const offset = plane != null && relative ? sub(point, relative.rect) : point;
    const pose = React.useMemo<Placement>(() => ({
      x: offset.x, y: offset.y, windowId: plane, raised, hidden,
    }), [offset.x, offset.y, plane, raised, hidden]);
    React.useLayoutEffect(() => {
      if (!hidden && !gesture.held) lastPosition.current = point;
      if (lost && !gesture.held) place(point);
    }, [point.x, point.y, hidden, lost, gesture.held]);

    function place(next: Point, recipient?: ScreenView) {
      gesture.held = false;
      front.current = false;
      placed.current = recipient ? { id: recipient.id, offset: sub(sub(next, position), recipient.rect) } : null;
      gesture.delta = recipient ? zero : sub(next, position);
      redraw();
    }
    const bounds = { x: point.x, y: point.y, width: position.width ?? size.width, height: position.height ?? size.height };
    React.useImperativeHandle(owner ? ref : null, () => ({
      travelTo(goal, options = {}) {
        journey.current?.();
        if (!control || gesture.held || hidden || !bounds.width || !bounds.height) return Promise.resolve('unavailable' as const);
        const footprint = { width: bounds.width, height: bounds.height };
        const feet = { x: point.x + footprint.width / 2, y: point.y + footprint.height };
        return new Promise<TravelResult>((resolve, reject) => {
          if (options.signal?.aborted) return resolve('cancelled');
          journey.current = travel(control, feet, goal, { ...options, size: footprint }, (p, arrived) => {
            const next = { x: p.x - footprint.width / 2, y: p.y - footprint.height };
            const anchor = arrived && 'rect' in goal ? goal : undefined;
            if (anchor && anchor.kind !== 'display' && anchor.kind !== 'window') {
              const at = control.getWorld().find(a => a.kind === anchor.kind && (anchor.kind === 'object'
                ? a.owner === anchor.owner && a.objectId === anchor.objectId : a.id === anchor.id));
              if (at) {
                placed.current = { support: at.id, offset: sub(sub(next, position), at.rect) };
                gesture.delta = zero;
                front.current = false;
                redraw();
                return;
              }
            }
            const win = anchor?.kind === 'window' ? control.windows().find(w => w.id === anchor.id)
              : arrived && !anchor && depth === 'auto' ? control.windowAt(p.x, p.y) : undefined;
            place(next, win);
          }, (result, error) => {
            journey.current = undefined;
            redraw();
            if (error !== undefined) reject(error);
            else resolve(result);
          });
        });
      },
      stopTravel() { journey.current?.(); },
      attach(id: number) {
        const recipient = control?.windows().find(w => w.id === id && w.visible && !w.minimized);
        if (!recipient) return false;
        journey.current?.();
        place(point, recipient);
        return true;
      },
      detach() { journey.current?.(); place(point); },
      bringToFront() { front.current = true; redraw(); },
      resetPosition() {
        journey.current?.();
        gesture.held = front.current = false;
        gesture.delta = zero;
        placed.current = undefined;
        redraw();
      },
      visibility() {
        if (hidden) return 'hidden';
        const covers = raised || plane == null ? [] : windowPlane(control?.windows() ?? [], plane)?.covers ?? [];
        const parts = visibleParts(bounds, covers);
        const displays = control?.displays().map(d => d.rect) ?? [];
        const area = (r: typeof bounds) => r.width * r.height;
        const visible = parts.reduce((sum, p) => sum + area(p) - (displays.length
          ? visibleParts(p, displays).reduce((total, off) => total + area(off), 0) : 0), 0);
        return visible <= 0 ? 'hidden' : visible < area(bounds) - .001 ? 'partial' : 'visible';
      },
    }));

    function input(event: Interaction) {
      const g = gesture;
      if (event.type === 'enter' || event.type === 'leave') g.hover = event.type === 'enter';
      if (draggable && event.type === 'down') {
        journey.current?.();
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
          if (depth === 'window' && !hit) g.delta = sub(next, origin);
          else place(next, depth === 'desktop' || depth === 'topmost' ? undefined : hit);
        } else g.delta = sub(next, origin);
      }
      redraw();
      onInteraction?.({ ...event, position: next });
    }
    const nearSource = React.useRef<number | undefined>(undefined);
    events?.useEvent(channel, (value, source) => {
      if (owner) {
        if (value === null) void events.emit(channel, pose, source);
        else if (value && typeof value === 'object' && 'proximity' in value) {
          const event = value.proximity as Proximity;
          if (event.type === 'leave' && nearSource.current !== source.surface) return;
          nearSource.current = event.type === 'leave' ? undefined : source.surface;
          onProximity?.(event);
        }
        else if (value && typeof value === 'object' && 'size' in value) setSize(value.size as typeof size);
        else input(value as Interaction);
      } else if (source.layer === 'WindowOverlay') setRemote(value as Placement);
    });
    React.useLayoutEffect(() => {
      if (events && owner) void events.emit(channel, pose);
    }, [channel, pose, owner]);
    React.useLayoutEffect(() => {
      if (events && !owner) void events.emit(channel);
    }, [channel, owner]);
    const radius = onProximity && proximity != null && Number.isFinite(proximity) && proximity > 0 ? proximity : undefined;
    const interactive = !!(draggable || onInteraction || elevation === 'interactive' || (elevation === 'auto' && !onProximity));
    useInteraction(handle, event => {
      const scale = scene.view?.scale ?? 1;
      const data = { ...event, ...toScreen({ x: event.x, y: event.y }), dx: event.dx * scale, dy: event.dy * scale };
      if (owner) input(data);
      else void events?.emit(channel, data);
    }, radius, event => {
      if (owner) onProximity?.(event);
      else void events?.emit(channel, { proximity: event });
    }, !interactive);
    const view = owner ? pose : remote;
    const shown = view && !view.hidden && (desktop ? !!events : !scene.desktop);
    const element = React.useRef<HTMLDivElement>(null);
    const measure = !!(ref || onCollision) && (position.width == null || position.height == null);
    React.useLayoutEffect(() => {
      if (!measure || !shown || !element.current) return;
      const observer = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        if (!width || !height) return;
        if (owner) setSize({ width, height });
        else void events?.emit(channel, { size: { width, height } });
      });
      observer.observe(element.current);
      return () => observer.disconnect();
    }, [shown, measure, channel]);

    // Only opt-in listeners observe unrelated geometry changes. Local layers
    // use their own scene anchors; desktop projections never run detection.
    const watching = owner && !!onCollision;
    React.useSyncExternalStore(subscribe, () => watching && control?.getWorld());
    const latest = React.useRef(scene);
    latest.current = scene;
    const sweep = React.useMemo(() => {
      if (!watching) return;
      return control?.contacts() ?? surfaceSearch(({ kind, properties }) => latest.current.anchors
        .filter(a => (!kind || a.kind === kind) && Object.entries(properties ?? {}).every(([k, v]) => a.properties?.[k] === v))
        .map(a => ({ ...a, rect: toScreen(a.rect) as typeof a.rect })), () => [], () => []).contacts();
    }, [watching, channel]);
    React.useLayoutEffect(() => {
      if (!sweep || !onCollision) return;
      for (const hit of sweep(!hidden && bounds.width && bounds.height ? bounds : null, collisions)) onCollision(hit);
    });
    if (!shown) return null;
    const bound = view.windowId != null;
    const pos = bound ? view : fromScreen(view);
    return <AttachedWindow windowId={view.windowId} x={pos.x} y={pos.y} raised={view.raised}>
      <div ref={node => {
        element.current = node;
        handle.current = interactive || radius ? node : null;
      }}
        style={{ position: 'absolute', width: position.width ?? 'max-content', height: position.height,
          transformOrigin: '0 0', transform: bound ? undefined :
            `translate3d(${pos.x}px,${pos.y}px,0) scale(${1 / (scene.view?.scale ?? 1)})` }}>
        {children}
      </div>
    </AttachedWindow>;
  };
}
