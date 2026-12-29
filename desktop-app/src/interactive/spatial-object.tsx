import * as React from 'react';
import type { Point, Scene } from '../renderer/lib/native-effect-scene';
import type { Interaction, Proximity } from '../renderer/lib/native-effect-interaction';
import type { ScreenDisplay, ScreenView } from '../main/effect-desktop';
import { DESKTOP_PLANE, visibleParts, windowPlane, type WindowPlane } from '../renderer/lib/window-attachment';
import { autoWindow, type Pose } from './spatial-plane';
import { surfaceSearch, type SurfaceHit } from './surface-search';
import type { Query, WorldAnchor, WorldObject } from './effect-world';
import type { layerEvents } from './layer-events';
import type { Goal } from './route-planner';
import { perform, type ActionWorld, type PerformOptions, type PerformResult } from './spatial-perform';
import { projectShape } from './local-space';
import type { CollisionShape } from './collision-shape';
import { shapeApproach, traveller, type Side } from './linear-route';
import { travel, type MotionControl, type Travel, type TravelResult } from './spatial-travel';

type SpatialHandle = {
  travelTo(goal: Goal, options?: Travel): Promise<TravelResult>;
  perform(action: string, options?: PerformOptions): Promise<PerformResult>;
  stopTravel(): void;
  attach(windowId: number): boolean;
  detach(): void;
  bringToFront(): void;
  resetPosition(): void;
  bounds(): WorldAnchor['rect'] | null;
  visibility(): 'visible' | 'partial' | 'hidden';
};
type Props = React.PropsWithChildren<{
  ref?: React.Ref<SpatialHandle>;
  id?: string;
  properties?: WorldObject['properties'];
  collidable?: boolean;
  shape?: CollisionShape;
  position?: Point & { width?: number; height?: number };
  width?: number;
  height?: number;
  anchor?: number | { id?: number; kind?: string; windowId?: number; rect: Point } | null;
  anchorLoss?: 'hide' | 'hold';
  depth?: 'auto' | 'desktop' | 'window' | 'topmost';
  onCollision?: (hit: SurfaceHit) => void;
  collisions?: Pick<Query, 'kind' | 'properties' | 'excludeSelf'>;
  elevation?: 'auto' | 'attached' | 'floating' | 'interactive';
  draggable?: boolean;
  proximity?: number;
  onProximity?: (event: Proximity) => void;
  onInteraction?: (event: Interaction & { position: Point }) => void;
}>;
type Placement = Point & { windowId?: number; raised: boolean; hidden: boolean; absolute: boolean; initialPlane?: WindowPlane };
type Gesture = { origin: Point; delta: Point; held: boolean; hover: boolean; moved: boolean };
type Binding = { id?: number; support?: number; side?: Side; offset: Point };
const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const zero: NonNullable<Props['position']> = { x: 0, y: 0 };

// The WindowOverlay controller owns placement. Other windows only project its
// last pose and forward input through the extension's existing event queue.
export function spatialObject({
  events, controller, desktop, useScene, subscribe, useInteraction, toScreen, fromScreen, control, AttachedWindow, visitSettings,
}: {
  events?: ReturnType<typeof layerEvents>; controller: boolean; desktop: boolean;
  useScene(): Scene;
  subscribe(fn: () => void): () => void;
  useInteraction(target: React.RefObject<Element | null>, handler: (event: Interaction) => void,
    proximity?: number, onProximity?: (event: Proximity) => void, passive?: boolean): void;
  toScreen(p: Point): Point; fromScreen(p: Point): Point;
  visitSettings(): () => void;
  control?: MotionControl & ActionWorld & {
    windows(): ScreenView[];
    displays(): ScreenDisplay[];
    contacts: ReturnType<typeof surfaceSearch>['contacts'];
    getWorld(): WorldAnchor[];
    liveAnchor(goal: Exclude<Goal, Point>): WorldAnchor | undefined;
    windowAt(x: number, y: number): ScreenView | undefined;
    useAnchor(id?: number): WorldAnchor | undefined;
    useWorldObject(spec: WorldObject | null): void;
  };
  AttachedWindow: React.ComponentType<React.PropsWithChildren<{ windowId?: number; x: number; y: number; raised?: boolean;
    initialPlane?: WindowPlane; absolute?: boolean; inputWindowId?: number }>>;
}) {
  return function SpatialObject({ id = 'default', position = zero, anchor, anchorLoss = 'hide', ref, depth = 'auto', onCollision, collisions,
    width = position.width, height = position.height, elevation = 'auto', draggable = false, properties, collidable, shape, onInteraction, proximity, onProximity, children }: Props) {
    const scene = useScene();
    const owner = controller || !events;
    const channel = 'chatter:spatial:' + id;
    // Keep projection updates distinct from input, even on a shared controller port.
    const poses = 'chatter:pose:' + id;
    const handle = React.useRef<HTMLDivElement>(null);
    const [remote, setRemote] = React.useState<Placement>();
    const [, redraw] = React.useReducer(n => n + 1, 0);
    const gesture = React.useRef<Gesture>({ origin: zero, delta: zero, held: false, hover: false, moved: false }).current;
    const placed = React.useRef<Binding | undefined>(undefined);
    const journey = React.useRef<ReturnType<typeof travel> | undefined>(undefined);
    const activity = React.useRef<AbortController | undefined>(undefined);
    function stop() {
      activity.current?.abort();
      journey.current?.();
    }
    React.useLayoutEffect(() => stop, [channel]);
    const front = React.useRef(false);
    const last = React.useRef<Pose | undefined>(undefined);
    const destination = React.useRef<number | undefined>(undefined);
    const [size, setSize] = React.useState({ width: 0, height: 0 });
    // A placement stores the actual top left, relative to its support or in
    // screen coordinates. Author offsets apply only to declarative placement.
    const binding = placed.current;
    const explicit = typeof anchor === 'object' && anchor?.kind === 'window' ? anchor : undefined;
    const anchorId = typeof anchor === 'number' ? anchor : explicit ? undefined : anchor?.id;
    const current = control?.useAnchor(binding === undefined ? anchorId : binding?.support);
    const localAnchor = !control && anchorId != null ? scene.anchors.find(a => a.id === anchorId) : undefined;
    const target = localAnchor ? { rect: toScreen(localAnchor.rect), windowId: undefined }
      : anchorId != null && control ? current : typeof anchor === 'object' ? anchor : null;
    const windowId = binding === undefined ? explicit?.windowId ?? explicit?.id ?? target?.windowId : current?.windowId ?? binding?.id;
    const windows = control?.windows() ?? [];
    const win = windowId == null ? undefined : windows.find(w => w.id === windowId);
    const support = binding?.support != null ? current : win;
    const landing = binding?.side && current && shapeApproach(current, binding.side, width ?? size.width, height ?? size.height);
    const origin = landing ? { x: landing.x - (width ?? size.width) / 2, y: landing.y - (height ?? size.height) }
      : binding ? add(support?.rect ?? zero, binding.offset)
      : add((explicit && win ? win.rect : target?.rect) ?? zero, position);
    const lost = (binding?.support != null || binding?.id != null) && !support;
    const unavailable = (binding === undefined && anchorId != null && !target) ||
      (windowId != null && !lost && !win) || !!win && (!win.visible || win.minimized);
    const hold = unavailable && anchorLoss === 'hold' && !!last.current && depth !== 'window';
    const point = gesture.held ? add(gesture.origin, gesture.delta)
      : lost || hold ? last.current?.bounds ?? origin : add(origin, gesture.delta);
    const bounds = { x: point.x, y: point.y, width: width ?? size.width, height: height ?? size.height };
    const moving = !!journey.current;
    const raised = front.current || depth === 'topmost' || elevation === 'floating' ||
      (elevation !== 'attached' && (gesture.held || gesture.hover));
    const lifting = gesture.held && elevation !== 'attached';
    const hidden = !moving && !gesture.held && ((unavailable && !hold) || (depth === 'window' && !win && !!control));
    const located = !hidden && bounds.width > 0 && bounds.height > 0;
    // Only the owning controller publishes. Desktop views project the same placement.
    control?.useWorldObject(properties && located
      ? { id, properties, collidable, ...(shape ? { shape: projectShape(shape, point) } : { bounds }) }
      : null);
    const relative = depth !== 'desktop' && !lost && !hold ? win : undefined;
    const home = !relative && (depth === 'auto' || moving && depth === 'window') && scene.desktop && !lifting
      ? autoWindow(windows, bounds, last.current, destination.current) : undefined;
    const plane = lifting || depth === 'topmost' || front.current || elevation === 'floating' ? undefined
      : relative?.id ?? (scene.desktop ? home?.id ?? DESKTOP_PLANE : undefined);
    // A free trajectory uses world coordinates even if the masking window moves.
    const absolute = !relative;
    const offset = plane != null && relative ? sub(point, relative.rect) : point;
    const pose = React.useMemo<Placement>(() => ({
      x: offset.x, y: offset.y, windowId: plane, raised, hidden, absolute,
    }), [offset.x, offset.y, plane, raised, hidden, absolute]);
    React.useLayoutEffect(() => {
      if (!hidden && !gesture.held) last.current = { bounds, windowId: scene.desktop && windows.length ? plane : undefined };
      if (lost && !unavailable && !gesture.held && anchorLoss !== 'hold') place(point);
    });
    // Publishing the support just reached acknowledges the landing. Reapplying
    // a declarative offset here would snap the body sideways on the last frame.
    // A different anchor still supersedes the landing (e.g. another chat).
    React.useLayoutEffect(() => {
      const landed = placed.current?.support;
      if (landed == null || landed === anchorId || journey.current || gesture.held) return;
      placed.current = undefined;
      gesture.delta = zero;
      redraw();
    }, [anchorId, explicit?.windowId, explicit?.id]);

    function place(next: Point, recipient?: ScreenView) {
      gesture.held = false;
      front.current = false;
      placed.current = recipient ? { id: recipient.id, offset: sub(next, recipient.rect) } : { offset: next };
      gesture.delta = zero;
      redraw();
    }
    // Awaiting travelTo can resume before React commits the landing. Keep the
    // last simulated foot position until the next render has caught up.
    const pendingFeet = React.useRef<Point | undefined>(undefined);
    function travelTo(goal: Goal, options: Travel = {}): Promise<TravelResult> {
      if (!control || gesture.held || hidden || !bounds.width || !bounds.height) {
        journey.current?.();
        return Promise.resolve('unavailable' as const);
      }
      const carry = !options.signal?.aborted && options.inertia !== 0 && (options.inertia != null ||
        options.acceleration != null || options.braking != null || options.curve || options.turnRadius);
      const incoming = carry ? journey.current?.handoff() : undefined;
      if (!incoming) journey.current?.();
      const footprint = { width: bounds.width, height: bounds.height };
      const feet = incoming?.feet ?? pendingFeet.current ?? { x: point.x + footprint.width / 2, y: point.y + footprint.height };
      return new Promise<TravelResult>((resolve, reject) => {
        if (options.signal?.aborted) return resolve('cancelled');
        // Freeze takeoff before a simultaneous publish changes anchor/position.
        place({ x: feet.x - footprint.width / 2, y: feet.y - footprint.height });
        destination.current = 'rect' in goal ? (goal.kind === 'window' ? goal.id : goal.windowId) : undefined;
        journey.current = travel(control, feet, goal, { ...options, size: footprint, [traveller]: id }, (p, arrived) => {
          pendingFeet.current = p;
          const next = { x: p.x - footprint.width / 2, y: p.y - footprint.height };
          const anchor = arrived && 'rect' in goal ? goal : undefined;
          if (anchor && anchor.kind !== 'display' && anchor.kind !== 'window') {
            const at = control.liveAnchor(anchor);
            if (at) {
              placed.current = { id: at.windowId, support: at.id, offset: sub(next, at.rect),
                side: at.shape && at.shape.type !== 'rect' ? options.edge ?? 'top' : undefined };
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
          destination.current = undefined;
          redraw();
          if (error !== undefined) reject(error);
          else resolve(result);
        }, incoming);
      });
    }
    // A search or reservation may span renders. Start from the current pose.
    const move = React.useRef(travelTo);
    React.useLayoutEffect(() => { move.current = travelTo; pendingFeet.current = undefined; });
    React.useImperativeHandle(owner ? ref : null, () => ({
      travelTo(goal, options) {
        activity.current?.abort();
        return move.current(goal, options);
      },
      async perform(action, options = {}) {
        if (options.signal?.aborted) return 'cancelled';
        if (!control || gesture.held || !located) return 'unavailable';
        stop();
        const intent = new AbortController();
        activity.current = intent;
        const signal = options.signal ? AbortSignal.any([options.signal, intent.signal]) : intent.signal;
        try {
          return await perform(control, id, bounds, (target, trip) => move.current(target, trip), action, options, signal);
        } finally {
          if (activity.current === intent) activity.current = undefined;
        }
      },
      stopTravel: stop,
      attach(id: number) {
        const recipient = control?.windows().find(w => w.id === id && w.visible && !w.minimized);
        if (!recipient) return false;
        stop();
        place(point, recipient);
        return true;
      },
      detach() {
        stop();
        last.current = { bounds, windowId: DESKTOP_PLANE };
        place(point);
      },
      bringToFront() { front.current = true; redraw(); },
      resetPosition() {
        stop();
        gesture.held = front.current = false;
        gesture.delta = zero;
        placed.current = undefined;
        last.current = undefined;
        redraw();
      },
      bounds: () => located ? { ...bounds } : null,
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
        if (activity.current && placed.current?.support != null) place(point);
        stop();
        g.origin = point;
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
          else {
            if (!hit) last.current = { bounds: { ...bounds, ...next }, windowId: DESKTOP_PLANE };
            place(next, depth === 'desktop' || depth === 'topmost' ? undefined : hit);
          }
        } else g.delta = sub(next, origin);
      }
      redraw();
      onInteraction?.({ ...event, position: next });
    }
    const nearSource = React.useRef<number | undefined>(undefined);
    const sent = React.useRef<number | undefined>(undefined);
    function firstPose() {
      if (plane == null || !scene.desktop || hidden) return pose;
      return { ...pose, initialPlane: windowPlane(windows, plane) ?? undefined };
    }
    events?.useEvent(owner ? channel : poses, (value, source) => {
      if (owner) {
        if (value === null) void events.emit(poses, firstPose(), source);
        else if (value && typeof value === 'object' && 'proximity' in value) {
          const event = value.proximity as Proximity;
          if (event.type === 'leave' && nearSource.current !== source.surface) return;
          nearSource.current = event.type === 'leave' ? undefined : source.surface;
          onProximity?.(event);
        }
        else if (value && typeof value === 'object' && 'size' in value) setSize(value.size as typeof size);
        else input(value as Interaction);
      } else if (source.layer === 'WindowOverlay') {
        const next = value as Placement;
        setRemote(prev => prev?.initialPlane && prev.windowId === next.windowId && !next.initialPlane
          ? { ...next, initialPlane: prev.initialPlane } : next);
      }
    });
    React.useLayoutEffect(() => {
      if (!events || !owner) return;
      const active = scene.desktop && !hidden ? plane : undefined;
      void events.emit(poses, active === sent.current ? pose : firstPose());
      sent.current = active;
    }, [channel, pose, owner, scene.desktop]);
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
    // Local-only projections stay mounted (including their pointer capture)
    // while visiting the dialog. Ordinary anchored decorations stay below it.
    const visiting = controller && shown && depth !== 'desktop' &&
      (moving || raised || hold || (!current && !win) ||
        (current?.kind.startsWith('settings') && current.kind !== 'settings-button')) &&
      scene.anchors.some(a => a.kind === 'settings');
    React.useLayoutEffect(() => visiting ? visitSettings() : undefined, [visiting]);
    const element = React.useRef<HTMLDivElement>(null);
    const measure = !!(ref || onCollision || properties) && (width == null || height == null);
    React.useLayoutEffect(() => {
      if (!measure || !shown || !element.current) return;
      const observer = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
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
    // Hover temporarily lifts the drawing. Keep testing the original plane
    // so a newly covering window can end hover without a pointer move.
    return <AttachedWindow windowId={view.windowId} x={pos.x} y={pos.y} raised={view.raised} inputWindowId={view.windowId}
      initialPlane={view.initialPlane} absolute={view.absolute}>
      <div ref={node => {
        element.current = node;
        handle.current = interactive || radius ? node : null;
      }}
        style={{ position: 'absolute', width: width ?? 'max-content', height,
          transformOrigin: '0 0', transform: bound ? undefined :
            `translate3d(${pos.x}px,${pos.y}px,0) scale(${1 / (scene.view?.scale ?? 1)})` }}>
        {children}
      </div>
    </AttachedWindow>;
  };
}
