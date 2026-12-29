import { interact, offerFor, reserveInteraction } from './object-interactions';
import type { Anchor, Point } from '../renderer/lib/native-effect-scene';
import type { EffectAction, EffectTarget } from '../renderer/lib/native-effect-targets';
import type { ScreenDisplay, ScreenView } from '../main/effect-desktop';
import { surfaceSearch, type Surface, type WindowEdgeProbe } from './surface-search';
import { planRoute, routeSteps, type Goal, type RouteBatch, type TravelOptions, type BuildOptions } from './route-planner';
import { visibleParts, windowPlane } from '../renderer/lib/window-attachment';
import { contains, intersects } from './spatial';
import { trajectories } from './trajectory';
import { shapeBounds, shapeDistance, shapeIntersects, validShape, type CollisionShape } from './collision-shape';
import { journeys } from './composite-route';
import { createNetwork } from './link-network';

export type WorldAnchor = Anchor & { shape?: CollisionShape; surface: number; windowId?: number; owner?: string; objectId?: string;
  self?: boolean; visible?: boolean; collidable?: boolean };
type Rect = Anchor['rect'];
export type WorldObject = { id: string; properties?: Anchor['properties']; collidable?: boolean }
  & ({ bounds: Rect; shape?: never } | { shape: CollisionShape; bounds?: never });
export type Query = Pick<WorldAnchor, 'properties' | 'visible' | 'collidable'> & {
  kind?: string; excludeSelf?: boolean; near?: Point & { radius: number };
};
type WaitOptions = { kind?: string; active?: boolean; expanded?: boolean; timeout?: number; signal?: AbortSignal };
type InteractionSearch = TravelOptions & { radius?: number; reachable?: boolean };
type InteractionTask = InteractionSearch & { signal?: AbortSignal; skip?: ReadonlySet<number> };
type Place = EffectTarget & { visible: boolean; active: boolean; expanded?: boolean; anchors: WorldAnchor[] };
type Branch = Place & { children: Branch[] };
type SurfaceLife = {
  reason?: 'chat-changed' | 'surface-closed' | 'surface-hidden';
  rows: Map<number, { reason?: 'virtualized' | 'offscreen' | 'removed' }>;
};

// An object lives until its name changes or the owning component unmounts.
// Ignore equivalent inline literals when useWorld causes the owner to render again.
export function worldPublisher(port: Pick<MessagePort, 'postMessage'>) {
  const published = new Map<string, string>();
  function publishObject({ id, bounds, shape, properties, collidable }: WorldObject) {
    if (shape !== undefined && !validShape(shape)) throw RangeError('Invalid collision shape');
    const { x, y, width, height } = shape ? shapeBounds(shape) : bounds!;
    const worldObject = { id, bounds: { x, y, width, height }, ...(shape && { shape }), properties, collidable };
    const value = JSON.stringify(worldObject);
    if (published.get(id) === value) return;
    port.postMessage({ worldObject });
    published.set(id, value);
  }
  function removeObject(id: string) {
    if (published.delete(id)) port.postMessage({ worldObject: { id, remove: true } });
  }
  return { publishObject, removeObject };
}

// Keep control geometry and attachment offsets intact. Edges cut by another
// window are not physical ledges. Resolve occlusion once per owner per snapshot.
const exposedControls = new WeakMap<object, Rect[]>();
function clip(a: Rect, b: Rect): Rect[] {
  if (!intersects(a, b)) return [];
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return [{ x, y, width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y }];
}
export function prepareExternalControls(anchors: WorldAnchor[], windows: ScreenView[], displays: ScreenDisplay[]) {
  const regions = new Map<number, Rect[]>();
  return anchors.map(anchor => {
    const { windowId, rect } = anchor;
    let areas = windowId == null ? [] : regions.get(windowId);
    if (!areas && windowId != null) {
      const plane = windowPlane(windows, windowId);
      areas = plane ? visibleParts(plane.rect, plane.covers) : [];
      if (displays.length) areas = areas.flatMap(a => displays.flatMap(d => clip(a, d.workArea)));
      regions.set(windowId, areas);
    }
    const parts = anchor.visible === false || !areas ? [] : areas.flatMap(a => clip(rect, a));
    const visible = parts.length > 0;
    const projected = { ...anchor, visible, collidable: visible && anchor.collidable !== false };
    if (!parts.some(part => contains(part, rect))) exposedControls.set(projected, parts);
    return projected;
  });
}

// Distance to the footprint, not its center. A long message can be close to
// either edge. Spatial results are geometric and do not imply DOM hit order.
function distance({ x, y, width, height }: Rect, px: number, py: number) {
  return Math.hypot(Math.max(x - px, 0, px - x - width), Math.max(y - py, 0, py - y - height));
}

function visibleDistance(anchor: Pick<WorldAnchor, 'rect' | 'shape'>, x: number, y: number) {
  if (anchor.shape) return shapeDistance(anchor.shape, { x, y });
  const parts = exposedControls.get(anchor);
  if (!parts) return distance(anchor.rect, x, y);
  let min = Infinity;
  for (const part of parts) min = Math.min(min, distance(part, x, y));
  return min;
}

export function effectWorld(read: () => WorldAnchor[], subscribe: (fn: () => void) => () => void,
  catalog: EffectTarget[], navigate: (target: string, action: EffectAction) => Promise<unknown>,
  windows: () => ScreenView[] = () => [], displays: () => ScreenDisplay[] = () => [],
  animate?: import('./spatial-travel').MotionControl['animate']) {
  const match = (a: WorldAnchor, key?: string) => key === undefined || a.kind === key || a.target === key;
  function find(target: string, kind?: string) {
    return read().find(a => match(a, target) && (!kind || a.kind === kind));
  }
  function waitFor(target: string, { kind, active, expanded, timeout = 3000, signal }: WaitOptions = {}) {
    return new Promise<WorldAnchor>((resolve, reject) => {
      function finish(anchor?: WorldAnchor) {
        clearTimeout(timer);
        stop();
        signal?.removeEventListener('abort', abort);
        if (anchor) resolve(anchor);
        else reject(signal?.reason ?? Error('target_timeout'));
      }
      const abort = () => finish();
      const check = () => {
        const anchor = read().find(a => match(a, target) && (!kind || a.kind === kind)
          && (active === undefined || a.active === active) && (expanded === undefined || a.expanded === expanded));
        if (anchor) finish(anchor);
      };
      const timer = setTimeout(abort, timeout);
      const stop = subscribe(check);
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, { once: true });
      check();
    });
  }
  function query({ kind, properties, excludeSelf, visible, collidable, near }: Query = {}) {
    const filters = Object.entries(properties ?? {});
    const matches = (a: Pick<WorldAnchor, 'rect' | 'properties' | 'visible' | 'collidable' | 'self'>) =>
      !(excludeSelf && a.self) && (visible === undefined || visible === (a.visible ?? true))
      && (collidable === undefined || collidable === (a.collidable ?? true))
      && (!near || (visible === false ? distance(a.rect, near.x, near.y) : visibleDistance(a, near.x, near.y)) <= near.radius)
      && filters.every(([key, value]) => a.properties?.[key] === value);
    const anchors = kind === 'window' ? [] : read().filter(a => (!kind || a.kind === kind) && matches(a));
    if (kind && kind !== 'window') return anchors;
    return [...anchors, ...windows().filter(matches).map(w => ({ ...w, kind: 'window', windowKind: w.kind,
      windowId: w.id, collidable: true }))];
  }
  // Only live surfaces and observed rows are retained. A retired token stays
  // readable by existing pins but cannot affect a new chat in the same pane.
  const lifecycle = new Map<number, SurfaceLife>();
  function surfaceState(surface: number, reason?: SurfaceLife['reason'], changes?: import('../renderer/lib/native-effect-scene').Scene['rowChanges']) {
    const life: SurfaceLife = lifecycle.get(surface) ?? { rows: new Map() };
    life.reason = reason;
    if (reason && reason !== 'surface-hidden') {
      life.rows.clear();
      lifecycle.delete(surface);
      return;
    }
    lifecycle.set(surface, life);
    for (const { id, state } of changes ?? []) {
      const row = life.rows.get(id);
      if (row) row.reason = state;
      if (state === 'removed') life.rows.delete(id);
    }
  }
  function liveAnchor({ id, kind, owner, objectId }: Pick<Surface, 'id' | 'kind' | 'owner' | 'objectId'>) {
    return read().find(a => a.kind === kind && (kind === 'object'
      ? a.owner === owner && a.objectId === objectId : a.id === id));
  }
  function resolveGoal(goal: Surface) {
    if (goal.kind === 'display') return displays().find(d => d.id === goal.id)?.workArea;
    if (goal.kind === 'window') return windows().find(w => w.id === goal.id && w.visible && !w.minimized)?.rect;
    const anchor = liveAnchor(goal);
    if (anchor && anchor.visible !== false && anchor.collidable !== false)
      return anchor.shape ? { ...anchor.rect, shape: anchor.shape } : anchor.rect;
  }
  function attach({ id, kind, owner, objectId, surface, windowId }: Pick<WorldAnchor, 'id' | 'kind'> & Partial<WorldAnchor>,
    { x = .5, y = .5 }: Partial<Point> = {}) {
    const life = surface === undefined || kind === 'object' ? undefined : lifecycle.get(surface);
    const row = life && (kind === 'message-user' || kind === 'message-assistant') ? life.rows.get(id) ?? {} : undefined;
    if (row) life!.rows.set(id, row);
    function resolve() {
      if (life?.reason === 'chat-changed' || life?.reason === 'surface-closed') return life.reason;
      const win = kind === 'window' || windowId != null ? windows().find(w => w.id === (windowId ?? id)) : undefined;
      if (win?.minimized) return 'minimized';
      if (win && !win.visible) return 'hidden';
      if (kind === 'window') return win?.rect ?? 'window-missing';
      if (kind === 'external-control' && !win) return 'window-missing';
      if (kind === 'display') return displays().find(d => d.id === id)?.workArea ?? 'display-missing';
      if (life?.reason) return life.reason;
      const anchor = liveAnchor({ id, kind, owner, objectId });
      if (!anchor) return kind === 'object' ? 'object-removed' : row?.reason ?? 'offscreen';
      if (anchor.visible === false) return 'hidden';
      const r = anchor.rect;
      if (kind === 'external-control' && visibleDistance(anchor, r.x + r.width * x, r.y + r.height * y) > 0) return 'hidden';
      return r;
    }
    return {
      get reason() {
        const result = resolve();
        return typeof result === 'string' ? result : null;
      },
      get status() {
        const reason = this.reason;
        if (!reason) return 'attached';
        return reason === 'removed' || reason === 'surface-closed' || reason === 'object-removed'
          || reason === 'chat-changed' ? 'removed' : 'unavailable';
      },
      // Follow a deforming rope by arc length. Never interpolate across its empty box.
      at(fraction: number): Point | null {
        if (!Number.isFinite(fraction) || typeof resolve() === 'string') return null;
        const shape = liveAnchor({ id, kind, owner, objectId })?.shape;
        if (shape?.type !== 'polyline') return null;
        const p = shape.points;
        const length = (i: number) => Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
        let total = 0;
        for (let i = 1; i < p.length; i++) total += length(i);
        let remaining = Math.min(1, Math.max(0, fraction)) * total;
        for (let i = 1; i < p.length; i++) {
          const d = length(i);
          if (d && remaining <= d) {
            const t = remaining / d;
            return { x: p[i - 1].x + t * (p[i].x - p[i - 1].x), y: p[i - 1].y + t * (p[i].y - p[i - 1].y) };
          }
          remaining -= d;
        }
        return { ...p[p.length - 1] };
      },
      get current(): Point | null {
        const r = resolve();
        if (typeof r === 'string') return null;
        return { x: r.x + r.width * x, y: r.y + r.height * y };
      },
    };
  }
  const space = surfaceSearch(query, windows, displays);
  const { trajectory, invalidate } = trajectories(space);
  const { nearestSurface, contacts } = space;
  function closest(point: Point, accepts: (a: WorldAnchor) => boolean, radius = Infinity,
    candidates?: { anchor: WorldAnchor; distance: number }[]) {
    let best: WorldAnchor | undefined, min = Infinity;
    for (const a of read()) {
      if (!accepts(a)) continue;
      const d = visibleDistance(a, point.x, point.y);
      if (!(d <= radius && d < min)) continue;
      if (candidates) candidates.push({ anchor: a, distance: d });
      else { min = d; best = a; }
    }
    return best;
  }
  function* interactions(point: Point, action: string, search: InteractionTask, pause?: () => boolean)
    : Generator<void, WorldAnchor | undefined> {
    const accepts = (a: WorldAnchor) => !(search.excludeSelf && a.self) && !(search.reachable && a.collidable === false)
      && !search.skip?.has(a.id) && !!offerFor(a, action);
    if (!search.reachable) return closest(point, accepts, search.radius);
    const candidates: { anchor: WorldAnchor; distance: number }[] = [];
    closest(point, accepts, search.radius, candidates);
    candidates.sort((a, b) => a.distance - b.distance);
    const snapshot = read();
    let scene = snapshot, batch: RouteBatch = { pause };
    for (const { anchor } of candidates) {
      if (pause?.()) yield;
      if (search.signal?.aborted) return;
      // Reuse ledges only in the same scene. A delayed search may not take
      // over a newly published seat under the same name.
      if (pause && scene !== read()) { scene = read(); batch = { pause }; }
      const current = scene === snapshot ? anchor : liveAnchor(anchor);
      if (!current || current.id !== anchor.id || current.peer !== anchor.peer || !accepts(current)
        || visibleDistance(current, point.x, point.y) > (search.radius ?? Infinity)) continue;
      const route = yield* routeSteps(space, point, current, search, batch);
      if (!route) continue;
      if (!pause || scene === read()) return current;
      const live = liveAnchor(current);
      if (live && live.id === current.id && live.peer === current.peer && accepts(live)
        && live.rect.x === current.rect.x && live.rect.y === current.rect.y
        && live.rect.width === current.rect.width && live.rect.height === current.rect.height
        && (live.shape === current.shape || JSON.stringify(live.shape) === JSON.stringify(current.shape))) return live;
    }
    return;
  }
  function nextFrame(signal?: AbortSignal) {
    return new Promise<void>(resolve => {
      // Subscribe after the current draw loop, which visits its callbacks in insertion order.
      const resume = () => {
        stop?.();
        clearTimeout(timer);
        signal?.removeEventListener('abort', resume);
        resolve();
      };
      let stop: (() => void) | undefined;
      const timer = setTimeout(resume, animate ? 50 : 0);
      signal?.addEventListener('abort', resume, { once: true });
      if (animate) queueMicrotask(() => { if (!signal?.aborted) stop = animate(resume); });
    });
  }
  async function findInteraction(point: Point, action: string, options: number | InteractionTask = {}) {
    const search = typeof options === 'number' ? { radius: options } : options;
    let deadline = performance.now() + 2;
    const work = interactions(point, action, { ...search, reachable: search.reachable ?? true },
      () => !!search.signal?.aborted || performance.now() >= deadline);
    while (!search.signal?.aborted) {
      const step = work.next();
      if (step.done) return search.signal?.aborted ? undefined : step.value;
      if (search.signal?.aborted) return;
      await nextFrame(search.signal);
      deadline = performance.now() + 2;
    }
  }
  const searchSteps = (from: Point, goal: Goal, options: TravelOptions, pause: () => boolean) =>
    routeSteps(space, from, goal, options, undefined, undefined, pause);
  const world = {
    ...journeys(space, {
      animate: animate ?? (() => { throw Error('runtime_unavailable'); }), displays, query, getWorld: read, searchSteps,
      planRoute: (a, b, opts) => planRoute(space, a, b, opts),
    }, nextFrame),
    find, waitFor, query, attach, windows, displays, nearestSurface,
    nearestWindowEdge: (probe: WindowEdgeProbe) => space.windowEdge(probe),
    trajectory, createNetwork,
    // Opt in on both sides. A decorative rope does not become a shortcut.
    transitions(filter: Omit<Query, 'kind' | 'visible' | 'collidable'> = {}) {
      return query({ ...filter, kind: 'object', visible: true, properties: { ...filter.properties, transition: true } })
        .flatMap(a => {
          if (!('surface' in a) || a.shape?.type !== 'polyline') return [];
          const pin = attach(a);
          const sample = (t: number) => {
            const current = liveAnchor(a);
            return current?.id === a.id && current.properties?.transition === true ? pin.at(t) : null;
          };
          return [{ id: String(a.id), from: () => sample(0), to: () => sample(1), sample,
            bidirectional: a.properties?.bidirectional === true }];
        });
    },
    planRoute: (from: Point, to: Goal, options?: TravelOptions & { build?: BuildOptions }) => planRoute(space, from, to, options),
    canReach: (from: Point, to: Goal, options?: TravelOptions) =>
      !!planRoute(space, from, to, { ...options, allowIntermediateSurfaces: false }),
    regions(widget: WorldAnchor | undefined, regionId?: string) {
      if (!widget?.peer || widget.kind !== 'widget') return [];
      return read().filter(a => a.kind === 'widget-region' && a.peer === widget.peer
        && (regionId === undefined || a.regionId === regionId));
    },
    at: (x: number, y: number, key?: string) => read().filter(a => match(a, key) && visibleDistance(a, x, y) === 0),
    near: (x: number, y: number, radius: number, key?: string) =>
      read().filter(a => match(a, key) && visibleDistance(a, x, y) <= radius),
    nearest: (point: Point, key?: string) => closest(point, a => match(a, key)),
    findInteraction,
    nearestInteraction(point: Point, action: string, options: number | InteractionSearch = {}) {
      const search = interactions(point, action, typeof options === 'number' ? { radius: options } : options);
      let step = search.next();
      while (!step.done) step = search.next();
      return step.value;
    },
    reserveInteraction: (target: WorldAnchor, action: string, options?: { signal?: AbortSignal; ttl?: number; autoRenew?: boolean }) =>
      reserveInteraction(target, liveAnchor(target), action, options),
    interact: (target: WorldAnchor, action: string, payload: unknown = null) =>
      interact(target, liveAnchor(target), action, payload),
    intersect({ x, y, width, height }: Rect, key?: string) {
      return read().filter(a => match(a, key) && width > 0 && height > 0
        && (exposedControls.get(a)?.some(part => intersects(part, { x, y, width, height }))
          ?? (a.shape ? shapeIntersects(a.shape, { x, y, width, height }) : intersects(a.rect, { x, y, width, height }))));
    },
  };
  function place(item: EffectTarget, anchors: WorldAnchor[]): Place {
    return { ...item, anchors, visible: anchors.length > 0, active: anchors.some(a => a.active),
      expanded: anchors.find(a => a.expanded !== undefined)?.expanded };
  }
  function listTargets() {
    const groups = new Map<string, WorldAnchor[]>();
    for (const a of read()) if (a.target) {
      if (!groups.has(a.target)) groups.set(a.target, []);
      groups.get(a.target)!.push(a);
    }
    return catalog.map(item => place(item, groups.get(item.target) ?? []));
  }
  const ui = {
    listTargets,
    open: (target: string) => navigate(target, 'open'),
    close: (target: string) => navigate(target, 'close'),
    getTarget(target: string) {
      const item = catalog.find(entry => entry.target === target);
      return item && place(item, read().filter(a => a.target === target));
    },
    tree() {
      const roots: Branch[] = [];
      const nodes = new Map<string, Branch>(listTargets().map(item => [item.target, { ...item, children: [] }]));
      for (const node of nodes.values()) {
        const parent = node.parent && nodes.get(node.parent);
        (parent ? parent.children : roots).push(node);
      }
      return roots;
    },
  };
  return { world, ui, contacts, searchSteps, surfaceState, invalidate, liveAnchor, resolveGoal, updateTargets(next: EffectTarget[]) { catalog = next; } };
}
