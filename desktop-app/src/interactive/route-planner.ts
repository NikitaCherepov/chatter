import type { Point } from '../renderer/lib/native-effect-scene';
import { DESKTOP_PLANE, visibleParts, windowPlane } from '../renderer/lib/window-attachment';
import type { Surface, SurfaceFilter, SurfaceSearch } from './surface-search';
import { contains, intersects, type Box } from './spatial';
import { crossing, epsilon, positionAt, type Body, type Flight } from './trajectory';
import { border, crosses, linearRoute, shapeApproach, traveller, type Side } from './linear-route';
import { journey, speedProfile, type MotionOptions } from './motion-profile';

export type Goal = Point | Surface;
export type Leg = Flight & { from: Point; to: Point; type: 'walk' | 'jump' | 'wallJump' | 'crawl' | 'fly' | 'transition' | 'ladder' | 'bridge';
  anchor?: Surface; edge?: Side; normal?: Point;
  transitionId?: string; reverse?: boolean; transitionCost?: number; proposed?: boolean };
type Endpoint = Point | { readonly current: Point | null } | (() => Point | null | undefined);
export type RouteTransition = {
  id: string; from: Endpoint; to: Endpoint; bidirectional?: boolean; speed?: number;
  sample?: (fraction: number) => Point | null;
  available?: (leg: Leg) => boolean; cost?: number | ((leg: Leg) => number);
};
// Planning only. A leg describes a proposed connection, never permission to
// move through thin air. The owner must acquire materials and build it first.
export type BuildOptions = {
  propose?: (gap: { from: Point; to: Point; source?: Surface; target?: Surface }) =>
    { id: string; speed?: number; cost?: number } | null | undefined;
  platform?: (surface: Surface) => boolean;
  // Optional presets keep their original step types for existing builders.
  ladderHeight?: number; bridgeLength?: number; bridgeRise?: number;
};
type Drive = { profile: ReturnType<typeof speedProfile>; velocity: Point };
export type TravelOptions = Body & SurfaceFilter & Pick<MotionOptions, 'acceleration' | 'braking' | 'inertia' | 'curve'> & {
  [journey]?: Drive;
  [traveller]?: string;
  movement?: 'platformer' | 'crawl' | 'fly' | 'direct'; edge?: Side; speed?: number; arcHeight?: number;
  maxJumpHeight?: number; maxJumpDistance?: number; maxDrop?: number; gravity?: number;
  walkSpeed?: number; wallJump?: boolean; allowIntermediateSurfaces?: boolean;
  transitions?: readonly RouteTransition[];
  cost?: (leg: Leg) => number;
};
type Span = { left: number; right: number; y: number; anchor?: Surface };
type Approach = { velocity: Point; pending?: { leg: Leg; base: number } };
type Node = Span & { x: number; cost: number; prev?: Node; steps: Leg[]; closed?: boolean; approach?: Approach;
  via?: { entry: Node; leg: Leg } };
const node = (s: Span): Node => ({ ...s, x: s.left, cost: Infinity, steps: [] });
const point = (p: Point) => ({ left: p.x, right: p.x, y: p.y });
const clamp = (x: number, span: Span) => Math.max(span.left, Math.min(span.right, x));
const within = (p: Point, s: Span) => Math.abs(p.y - s.y) < epsilon && p.x >= s.left && p.x <= s.right;
const same = (a: Surface, b: Surface) => a.kind === b.kind && (a.kind === 'object'
  ? a.owner === b.owner && a.objectId === b.objectId : a.id === b.id);

function endpoint(source: Endpoint) {
  const p = typeof source === 'function' ? source() : 'current' in source ? source.current : source;
  // Network particles are mutable. A plan describes one snapshot.
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y };
}

export function resolveTransition(link: RouteTransition, reverse = false, speed = 300): Leg | undefined {
  if (!link.id || (reverse && !link.bidirectional)) return;
  const from = endpoint(reverse ? link.to : link.from), to = endpoint(reverse ? link.from : link.to);
  const rate = link.speed ?? speed;
  if (!from || !to || !Number.isFinite(rate) || rate <= 0 || Math.hypot(to.x - from.x, to.y - from.y) < epsilon) return;
  const step = connection('transition', from, to, rate);
  if (!Number.isFinite(step.duration) || step.duration <= 0) return;
  step.transitionId = link.id;
  step.reverse = reverse;
  if (link.available && !link.available(step)) return;
  if (link.cost != null) {
    const price = typeof link.cost === 'function' ? link.cost(step) : link.cost;
    if (!Number.isFinite(price) || price < 0) return;
    step.transitionCost = price;
  }
  return step;
}

// Partition a ledge at footprint/occluder boundaries. Visibility is constant
// between adjacent cuts. Retain even an exact fit for a narrow perch.
function ledges(space: SurfaceSearch, anchor: Surface, buttons: Surface[], w: number, h: number) {
  // A shaped object can support an actor at its actual contact point.
  // Never synthesize a walkable ledge across the empty part of its box.
  if (anchor.shape && anchor.shape.type !== 'rect') {
    const p = shapeApproach(anchor, 'top', w, h);
    return p && space.exposed(anchor, { x: p.x, y: p.y, width: epsilon, height: epsilon },
      { x: p.x - w / 2, y: p.y - h, width: w, height: h }) ? [{ ...point(p), anchor }] : [];
  }
  const r = anchor.rect, floor = anchor.kind === 'display';
  const y = r.y + (floor ? r.height : 0), half = w / 2;
  const left = r.x + half, right = r.x + r.width - half;
  if (left > right) return [];
  const id = floor ? DESKTOP_PLANE : anchor.windowId;
  const plane = id == null ? null : windowPlane(space.windows(), id);
  const avoid = buttons.filter(b => b.windowId === anchor.windowId && b.id !== anchor.id).map(b => b.rect);
  const cuts = new Set([left, right]);
  const bounds = space.displays().map(d => d.workArea);
  if (plane && !floor) bounds.push(plane.rect);
  for (const box of [...bounds, ...avoid, ...(plane?.covers ?? [])]) {
    if (box.y > y + epsilon || box.y + box.height < y - h) continue;
    for (const edge of [box.x, box.x + box.width])
      for (const x of [edge - half, edge + half]) if (x > left && x < right) cuts.add(x);
  }
  const spans: Span[] = [];
  function test(l: number, u: number) {
    const x = (l + u) / 2 - half;
    const strip = { x, y, width: w, height: epsilon };
    const body = { x, y: y - h, width: w, height: h };
    if (!space.exposed(anchor, strip, body) || avoid.some(b => intersects(strip, b) || intersects(body, b))) return;
    const prev = spans.at(-1);
    if (prev && prev.right === l) prev.right = u;
    else spans.push({ left: l, right: u, y, anchor });
  }
  let last = left;
  for (const x of [...cuts].sort((a, b) => a - b)) {
    if (last < x) test(last, x);
    test(x, x);
    last = x;
  }
  return spans;
}

// Test the whole swept body against the union of work areas, including
// negative origins, staggered monitor seams and gaps between displays.
export function onScreens(leg: Leg, areas: Box[], w: number, h: number) {
  if (!areas.length) return true;
  const { from, to, gravity, velocity: v, duration } = leg;
  const apex = positionAt(from, leg, gravity ? -v.y / gravity : 0);
  const top = Math.min(from.y, to.y, apex.y);
  const box = { x: Math.min(from.x, to.x) - w / 2, y: top - h,
    width: Math.abs(to.x - from.x) + w, height: Math.max(from.y, to.y) - top + h };
  if (areas.some(r => contains(r, box))) return true;
  const times = [0, duration];
  for (const r of areas) {
    if (v.x) for (const x of [r.x, r.x + r.width])
      for (const side of [-w / 2, w / 2]) times.push((x - from.x + side) / v.x);
    for (const y of [r.y, r.y + r.height]) for (const offset of [0, h])
      for (const sign of [-1, 1]) times.push(crossing(y + offset - from.y, v.y, gravity, sign));
  }
  let prev = 0;
  for (const time of times.sort((a, b) => a - b)) {
    if (time <= prev || time > duration) continue;
    const p = positionAt(from, leg, (prev + time) / 2);
    const body = { x: p.x - w / 2, y: p.y - h, width: w, height: h };
    if (!areas.some(r => contains(r, body)) && visibleParts(body, areas).length) return false;
    prev = time;
  }
  return true;
}

// A batch belongs to one interaction lookup, footprint and snapshot. Only
// geometry is shared. Each goal keeps its own graph, momentum and edge costs.
export type RouteBatch = {
  anchors?: Surface[]; areas?: Box[]; buttons?: Surface[]; spans?: Span[];
  ceiling?: number; pause?: () => boolean;
};

export function planRoute(space: SurfaceSearch, start: Point, goal: Goal, options: TravelOptions & { build?: BuildOptions } = {}) {
  const search = routeSteps(space, start, goal, options, undefined, options.build);
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}

export function* routeSteps(space: SurfaceSearch, start: Point, goal: Goal, options: TravelOptions,
  batch?: RouteBatch, build?: BuildOptions, pause = batch?.pause): Generator<void, Leg[] | undefined> {
  const { gravity = 1800, maxJumpHeight: height = 220, maxJumpDistance: range = 420, walkSpeed = options.speed ?? 300,
    size, wallJump, allowIntermediateSurfaces = true } = options;
  const w = size?.width ?? epsilon, h = size?.height ?? epsilon;
  if (![gravity, height, range, walkSpeed, w, h].every(n => Number.isFinite(n) && n > 0)
    || !Number.isFinite(start.x) || !Number.isFinite(start.y)) return;
  const areas = batch?.areas ?? space.displays().map(d => d.workArea);
  const direct = options.movement === 'direct';
  if (options.maxDrop != null && !(options.maxDrop >= 0)) return;
  const candidates = batch?.anchors ?? (direct ? [] : space.candidates(options));
  const base = build?.platform ? candidates.filter(build.platform) : candidates;
  if (batch) {
    batch.areas = areas;
    batch.anchors = base;
  }
  // An explicit local destination is eligible even when other objects
  // published by this controller are omitted from the obstacle set.
  const target = 'rect' in goal ? (batch ? goal : space.candidates({ kind: goal.kind, excludeSelf: options.excludeSelf ?? false })
    .find(a => same(a, goal))) : undefined;
  if ('rect' in goal && !target) return;
  const live = target && base.find(a => same(a, target));
  const anchors = target && !live && !direct ? [...base, target] : base;
  // Only a completed crossing grants access to its exit. An isolated entry
  // must never become a free mid-air platform for a second jump.
  function addTransitions(nodes: Node[], finish: Node) {
    if (!options.transitions?.length) return;
    const ids = new Set<string>();
    for (const link of options.transitions) {
      if (ids.has(link.id)) continue;
      ids.add(link.id);
      for (const reverse of link.bidirectional ? [false, true] : [false]) {
        const leg = resolveTransition(link, reverse, walkSpeed);
        if (!leg || !onScreens(leg, areas, w, h)) continue;
        if (!allowIntermediateSurfaces && (!within(start, point(leg.from)) || !within(leg.to, finish))) continue;
        const entry = node(point(leg.from));
        nodes.push({ ...node(point(leg.to)), via: { entry, leg } });
      }
    }
  }
  if (direct || options.movement === 'fly' || options.movement === 'crawl') {
    const width = size?.width ?? 0, bodyHeight = size?.height ?? 0;
    const graph = linearRoute(space, start, live ?? target ?? goal, anchors, options, width, bodyHeight);
    if (!graph) return;
    if (!(direct && options.arcHeight) && Math.hypot(start.x - graph.end.x, start.y - graph.end.y) < epsilon) return [];
    if (direct) {
      const step = graph.connect(start, graph.end);
      if (!step || !onScreens(step, areas, width, bodyHeight)) return;
      const price = options.cost ? options.cost(step) : step.duration;
      return Number.isFinite(price) && price >= 0 ? [step] : undefined;
    }
    if (!options.cost && !options.transitions?.length) {
      const straight = graph.connect(start, graph.end);
      if (straight && onScreens(straight, areas, width, bodyHeight)) return [straight];
      if (!allowIntermediateSurfaces) return;
    }
    const finish = node(point(graph.end));
    const nodes = [finish, { ...node(point(start)), cost: 0 }];
    if (allowIntermediateSurfaces) for (const p of graph.corners) nodes.push(node(point(p)));
    addTransitions(nodes, finish);
    return yield* shortest(nodes, finish, options, (a, b) => {
      if (a.x === b.x && a.y === b.y) return [];
      const step = graph.connect({ x: a.x, y: a.y }, { x: b.x, y: b.y });
      if (step && onScreens(step, areas, width, bodyHeight)) return [step];
    }, pause);
  }
  if (batch && target) {
    if ((!target.shape || target.shape.type === 'rect') && target.rect.width < w) return;
    // Even with unlimited horizontal range, a gap larger than a jump (or
    // both halves of a wall jump) cannot be bridged by any sequence of ledges.
    const rise = height * (wallJump ? 2 : 1);
    if (!options.transitions?.length && target.rect.y < start.y - rise - epsilon) {
      if (batch.ceiling === undefined) {
        let ceiling = start.y - rise - epsilon;
        if (allowIntermediateSurfaces) {
          const levels = base.map(a => a.rect.y + (a.kind === 'display' ? a.rect.height : 0));
          for (const y of levels.sort((a, b) => b - a)) {
            if (y < ceiling) break;
            ceiling = Math.min(ceiling, y - rise - epsilon);
          }
        }
        batch.ceiling = ceiling;
      }
      if (target.rect.y < batch.ceiling) return;
    }
  }
  const buttons = batch?.buttons ?? space.controls();
  let baseSpans = batch?.spans;
  if (!baseSpans) {
    baseSpans = [];
    for (const a of base) {
      if (pause?.()) yield;
      baseSpans.push(...ledges(space, a, buttons, w, h));
    }
    if (batch) { batch.buttons = buttons; batch.spans = baseSpans; }
  }
  const spans = target && !live ? baseSpans.concat(ledges(space, target, buttons, w, h)) : baseSpans;
  let end: Point;
  if (target) {
    const x = target.rect.x + target.rect.width / 2;
    const choices = spans.filter(s => s.anchor && same(s.anchor, target));
    const landing = choices.sort((a, b) => Math.abs(x - clamp(x, a)) - Math.abs(x - clamp(x, b)))[0];
    if (!landing) return;
    end = { x: clamp(x, landing), y: landing.y };
  } else {
    if (!('x' in goal) || !Number.isFinite(goal.x) || !Number.isFinite(goal.y)) return;
    end = { x: goal.x, y: goal.y };
  }
  if (Math.hypot(start.x - end.x, start.y - end.y) < epsilon) return [];
  const speed = range / (2 * Math.sqrt(2 * height / gravity));
  function jump(from: Point, to: Point, anchor?: Surface, rebound = false): Leg | undefined {
    const dx = to.x - from.x, dy = to.y - from.y;
    if (Math.abs(dx) > range || -dy > height || dy > (options.maxDrop ?? Infinity)) return;
    // At full height the apex is reached halfway through a level jump.
    const minTime = Math.max(Math.abs(dx) / speed, Math.sqrt(2 * Math.abs(dy) / gravity), .001);
    const maxTime = Math.sqrt(2 * height / gravity) + Math.sqrt(2 * (height + dy) / gravity);
    if (minTime > maxTime + epsilon) return;
    const rise = Math.min(height, Math.max(0, -dy) + Math.min(60, Math.abs(dx) / 4));
    const natural = Math.sqrt(2 * rise / gravity) + Math.sqrt(2 * (rise + dy) / gravity);
    for (const duration of [Math.max(natural, minTime), minTime, maxTime]) {
      const velocity = { x: dx / duration, y: dy / duration - gravity * duration / 2 };
      const leg: Leg = { type: rebound ? 'wallJump' : 'jump', from, to, velocity, gravity, duration, anchor };
      if (!onScreens(leg, areas, w, h)) continue;
      // Platforms are one-way. The first reachable top on descent wins.
      const blocked = spans.some(s => {
        if (s.y >= to.y - epsilon || within(from, s)) return false;
        const t = crossing(s.y - from.y, velocity.y, gravity, 1);
        const x = from.x + t * velocity.x;
        return t > 0 && t < duration && x >= s.left && x <= s.right;
      });
      if (!blocked) return leg;
    }
  }
  // A built span cannot run through a window. Use the same swept footprint
  // as linear travel. Contact along a roof or the outside of a frame is OK.
  const walls = build ? anchors.filter(a => a.kind === 'window').map(a => border(a, w, h)) : [];
  const finish = node({ ...point(end), anchor: target });
  const nodes = [finish, ...(allowIntermediateSurfaces ? spans.map(node) : [])];
  const initial = spans.filter(s => within(start, s));
  if (!initial.length) initial.push(point(start));
  for (const s of initial) nodes.push({ ...node(s), x: start.x, cost: 0 });
  addTransitions(nodes, finish);
  return yield* shortest(nodes, finish, options, (a, b) => {
    if (!build && a.y - b.y > height * (wallJump ? 2 : 1)) return;
    const takeoff = { x: clamp(clamp(end.x, b), a), y: a.y };
    const land = { x: clamp(takeoff.x, b), y: b.y };
    const walk = takeoff.x - a.x;
    const steps: Leg[] = [];
    if (walk) steps.push({ type: 'walk', from: { x: a.x, y: a.y }, to: takeoff, anchor: a.anchor,
      velocity: { x: Math.sign(walk) * walkSpeed, y: 0 }, gravity: 0, duration: Math.abs(walk) / walkSpeed });
    if (takeoff.x !== land.x || takeoff.y !== land.y) {
      const direct = jump(takeoff, land, b.anchor);
      if (direct) return [...steps, direct];
      // When floors meet at different heights, jumping between the closest
      // edges can clip the higher display with the trailing foot. Leave room
      // on the lower side and retest the complete trajectory in either direction.
      if (a.anchor?.kind === 'display' && b.anchor?.kind === 'display' && a.y !== b.y) {
        const dir = Math.sign(land.x - takeoff.x);
        const spare = range - Math.abs(land.x - takeoff.x);
        for (const margin of [Math.min(w, spare), spare]) {
          if (!dir || margin <= 0) break;
          const from = a.y > b.y ? { x: clamp(takeoff.x - dir * margin, a), y: a.y } : takeoff;
          const to = a.y < b.y ? { x: clamp(land.x + dir * margin, b), y: b.y } : land;
          const hop = jump(from, to, b.anchor);
          if (hop) return from.x === a.x ? [hop] :
            [connection('walk', { x: a.x, y: a.y }, from, walkSpeed, a.anchor), hop];
        }
      }
      if (wallJump && Math.abs(land.x - takeoff.x) <= range) {
        const via = rebound(space, anchors, takeoff, land, b.anchor, w, h, jump);
        if (via) return [...steps, ...via];
      }
      if (!build) return;
      const rise = Math.abs(a.y - b.y);
      const verticalPreset = rise <= (build.ladderHeight ?? 0);
      const construct = (from: Point, to: Point) => {
        // The shape of a gap does not dictate what an author builds there.
        // Only explicitly enabled presets supply a fallback step.
        const preset = from.x === to.x
          ? verticalPreset && 'ladder'
          : rise <= (build.bridgeRise ?? 0) && Math.hypot(to.x - from.x, rise) <= (build.bridgeLength ?? 0) && 'bridge';
        if (!preset && !build.propose) return;
        const leg = connection(preset || 'transition', from, to, preset === 'ladder' ? walkSpeed * .6 : walkSpeed, b.anchor);
        if (!onScreens(leg, areas, w, h) || walls.some(r => crosses(r, from, to))) return;
        const offer = build.propose?.({ from, to, source: a.anchor, target: b.anchor });
        if (offer) {
          const step = resolveTransition({ ...offer, from, to }, false, walkSpeed);
          if (step) return { ...step, proposed: true, anchor: b.anchor };
        }
        if (preset) return leg;
      };
      // A vertical transition runs outside the frame. Include the short
      // step between the endpoint and the roof in the route and its cost.
      if (rise && (build.propose || verticalPreset)) {
        const top = a.y < b.y ? a : b, low = top === a ? b : a;
        const r = top.anchor?.kind === 'window' ? top.anchor.rect : undefined;
        const xs = r ? [r.x - w / 2, r.x + r.width + w / 2] : [takeoff.x];
        const exits = xs.filter(x => x >= low.left && x <= low.right &&
          Math.abs(clamp(x, top) - x) <= (r ? w + epsilon : epsilon));
        const score = (x: number) => Math.abs(a.x - x) + Math.abs(x - end.x);
        for (const x of exits.sort((l, r) => score(l) - score(r))) {
          const foot = { x, y: a.y }, head = { x, y: b.y };
          const climb = construct(foot, head);
          if (!climb) continue;
          const before = { x: a.x, y: a.y }, after = { x: clamp(x, b), y: b.y };
          const route = [climb];
          if (x !== a.x) route.unshift(connection('walk', before, foot, walkSpeed, a.anchor));
          if (x !== after.x) route.push(connection('walk', head, after, walkSpeed, b.anchor));
          return route;
        }
      }
      if (land.x === takeoff.x) return;
      const crossing = construct(takeoff, land);
      if (!crossing) return;
      steps.push(crossing);
    }
    return steps;
  }, pause);
}

function connection(type: 'walk' | 'ladder' | 'bridge' | 'transition', from: Point, to: Point, speed: number, anchor?: Surface): Leg {
  const dx = to.x - from.x, dy = to.y - from.y;
  const duration = Math.hypot(dx, dy) / speed;
  return { type, from, to, duration, anchor, gravity: 0, velocity: { x: dx / duration, y: dy / duration } };
}

// A ramp's exit speed depends on the next edge. Initially price a through
// movement, then settle the last edge when the direction becomes known.
// The terminal node always brakes. Never alter the ballistic leg contract.
function motionCost(a: Node, steps: Leg[], terminal: boolean, drive: Drive, inertia: number) {
  const pending = a.approach?.pending;
  const legs = pending ? [pending.leg, ...steps] : steps;
  let cost = pending?.base ?? a.cost;
  let velocity = a.approach?.velocity ?? drive.velocity;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (leg.gravity) {
      cost += leg.duration;
      velocity = { x: leg.velocity.x * inertia, y: 0 };
    } else {
      const next = legs[i + 1];
      if (!next && !terminal) {
        const estimate = drive.profile(leg, leg, velocity);
        return { cost: cost + (leg.transitionCost ?? estimate.duration), approach: { velocity, pending: { leg, base: cost } } };
      }
      const timing = drive.profile(leg, next, velocity);
      cost += leg.transitionCost ?? timing.duration;
      const factor = timing.exit * leg.duration / timing.distance;
      velocity = { x: leg.velocity.x * factor, y: leg.velocity.y * factor };
    }
  }
  return { cost, approach: { velocity } };
}

// All movement modes share graph traversal, cost overrides and route reconstruction.
function* shortest(nodes: Node[], finish: Node, options: TravelOptions, connect: (a: Node, b: Node) => Leg[] | undefined,
  pause?: () => boolean) {
  const { cost, inertia = 1 } = options;
  const drive = !cost && (options[journey] ?? (
    options.acceleration != null || options.braking != null || options.curve || options.inertia != null
      ? { profile: speedProfile(options), velocity: { x: 0, y: 0 } } : undefined));
  let checks = 0;
  for (;;) {
    let current: Node | undefined;
    for (const n of nodes) if (!n.closed && n.cost < (current?.cost ?? Infinity)) current = n;
    if (!current) return;
    if (current === finish) {
      const legs: Leg[] = [];
      for (let n: Node | undefined = finish; n?.prev; n = n.prev) legs.unshift(...n.steps);
      return legs;
    }
    const a = current;
    a.closed = true;
    for (const b of nodes) {
      if (b.closed || b.cost <= a.cost) continue;
      if (pause && ++checks % 16 === 0 && pause()) yield;
      const steps = connect(a, b.via?.entry ?? b);
      if (!steps) continue;
      if (b.via) steps.push(b.via.leg);
      let total = a.cost, approach: Approach | undefined;
      if (drive) ({ cost: total, approach } = motionCost(a, steps, b === finish, drive, inertia));
      else for (const step of steps) {
        const price = cost ? cost(step) : step.transitionCost ?? step.duration;
        if (!Number.isFinite(price) || price < 0) { total = Infinity; break; }
        total += price;
      }
      if (total < b.cost) Object.assign(b, { cost: total, approach, x: steps.at(-1)?.to.x ?? a.x, steps, prev: a });
    }
  }
}

function rebound(space: SurfaceSearch, anchors: Surface[], from: Point, to: Point, target: Surface | undefined,
  w: number, h: number, jump: (from: Point, to: Point, anchor?: Surface, rebound?: boolean) => Leg | undefined) {
  const y = (from.y + to.y) / 2;
  for (const a of anchors) {
    const r = a.rect, inside = a.kind === 'display';
    if ((a.shape && a.shape.type !== 'rect') || y - h < r.y || y > r.y + r.height) continue;
    for (const side of [-1, 1]) {
      const face = r.x + (side > 0 ? r.width : 0), normal = inside ? -side : side;
      const x = face + normal * w / 2;
      if ((from.x - x) * normal <= 0 || (to.x - x) * normal <= 0) continue;
      if (!space.exposed(a, { x: face - Math.max(0, normal) * epsilon, y: y - h, width: epsilon, height: h })) continue;
      const first = jump(from, { x, y }, a);
      const second = first && jump({ x, y }, to, target, true);
      if (first && second) return [first, second];
    }
  }
}
