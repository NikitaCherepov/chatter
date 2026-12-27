import type { Point } from '../renderer/lib/native-effect-scene';
import { DESKTOP_PLANE, visibleParts, windowPlane } from '../renderer/lib/window-attachment';
import type { Surface, SurfaceFilter, SurfaceSearch } from './surface-search';
import { contains, intersects, type Box } from './spatial';
import { crossing, epsilon, positionAt, type Body, type Flight } from './trajectory';
import { linearRoute, type Side } from './linear-route';

export type Goal = Point | Surface;
export type Leg = Flight & { from: Point; to: Point; type: 'walk' | 'jump' | 'wallJump' | 'crawl' | 'fly';
  anchor?: Surface; edge?: Side; normal?: Point };
export type TravelOptions = Body & SurfaceFilter & {
  movement?: 'platformer' | 'crawl' | 'fly' | 'direct'; edge?: Side; speed?: number; arcHeight?: number;
  maxJumpHeight?: number; maxJumpDistance?: number; gravity?: number;
  walkSpeed?: number; wallJump?: boolean; allowIntermediateSurfaces?: boolean;
  cost?: (leg: Leg) => number;
};
type Span = { left: number; right: number; y: number; anchor?: Surface };
type Node = Span & { x: number; cost: number; prev?: Node; steps: Leg[]; closed?: boolean };
const node = (s: Span): Node => ({ ...s, x: s.left, cost: Infinity, steps: [] });
const point = (p: Point) => ({ left: p.x, right: p.x, y: p.y });
const clamp = (x: number, span: Span) => Math.max(span.left, Math.min(span.right, x));
const within = (p: Point, s: Span) => Math.abs(p.y - s.y) < epsilon && p.x >= s.left && p.x <= s.right;
const same = (a: Surface, b: Surface) => a.kind === b.kind && (a.kind === 'object'
  ? a.owner === b.owner && a.objectId === b.objectId : a.id === b.id);

// Partition a ledge at footprint/occluder boundaries. Visibility is constant
// between adjacent cuts. Retain even an exact fit for a narrow perch.
function ledges(space: SurfaceSearch, anchor: Surface, buttons: Surface[], w: number, h: number) {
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
function onScreens(leg: Leg, areas: Box[], w: number, h: number) {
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

export function planRoute(space: SurfaceSearch, start: Point, goal: Goal, options: TravelOptions = {}): Leg[] | undefined {
  const { gravity = 1800, maxJumpHeight: height = 220, maxJumpDistance: range = 420, walkSpeed = 300,
    size, wallJump, allowIntermediateSurfaces = true, cost = (leg: Leg) => leg.duration } = options;
  const w = size?.width ?? epsilon, h = size?.height ?? epsilon;
  if (![gravity, height, range, walkSpeed, w, h].every(n => Number.isFinite(n) && n > 0)
    || !Number.isFinite(start.x) || !Number.isFinite(start.y)) return;
  const areas = space.displays().map(d => d.workArea);
  const direct = options.movement === 'direct';
  const anchors = direct ? [] : space.candidates(options);
  const target = 'rect' in goal ? space.candidates({ kind: goal.kind, excludeSelf: options.excludeSelf })
    .find(a => same(a, goal)) : undefined;
  if ('rect' in goal && !target) return;
  const live = target && anchors.find(a => same(a, target));
  if (target && !live && !direct) anchors.push(target);
  if (direct || options.movement === 'fly' || options.movement === 'crawl') {
    const width = size?.width ?? 0, bodyHeight = size?.height ?? 0;
    const graph = linearRoute(space, start, live ?? target ?? goal, anchors, options, width, bodyHeight);
    if (!graph) return;
    if (!(direct && options.arcHeight) && Math.hypot(start.x - graph.end.x, start.y - graph.end.y) < epsilon) return [];
    if (direct) {
      const step = graph.connect(start, graph.end);
      if (!step || !onScreens(step, areas, width, bodyHeight)) return;
      const price = cost(step);
      return Number.isFinite(price) && price >= 0 ? [step] : undefined;
    }
    if (!options.cost) {
      const straight = graph.connect(start, graph.end);
      if (straight && onScreens(straight, areas, width, bodyHeight)) return [straight];
      if (!allowIntermediateSurfaces) return;
    }
    const finish = node(point(graph.end));
    const nodes = [finish, { ...node(point(start)), cost: 0 }];
    if (allowIntermediateSurfaces) for (const p of graph.corners) nodes.push(node(point(p)));
    return shortest(nodes, finish, cost, (a, b) => {
      const step = graph.connect({ x: a.x, y: a.y }, { x: b.x, y: b.y });
      if (step && onScreens(step, areas, width, bodyHeight)) return [step];
    });
  }
  const buttons = space.controls();
  const spans = anchors.flatMap(a => ledges(space, a, buttons, w, h));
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
    if (Math.abs(dx) > range || -dy > height) return;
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
  const finish = node({ ...point(end), anchor: target });
  const nodes = [finish, ...(allowIntermediateSurfaces ? spans.map(node) : [])];
  const initial = spans.filter(s => within(start, s));
  if (!initial.length) initial.push(point(start));
  for (const s of initial) nodes.push({ ...node(s), x: start.x, cost: 0 });
  return shortest(nodes, finish, cost, (a, b) => {
    if (a.y - b.y > height * (wallJump ? 2 : 1)) return;
    const takeoff = { x: clamp(clamp(end.x, b), a), y: a.y };
    const land = { x: clamp(takeoff.x, b), y: b.y };
    const walk = takeoff.x - a.x;
    const steps: Leg[] = [];
    if (walk) steps.push({ type: 'walk', from: { x: a.x, y: a.y }, to: takeoff, anchor: a.anchor,
      velocity: { x: Math.sign(walk) * walkSpeed, y: 0 }, gravity: 0, duration: Math.abs(walk) / walkSpeed });
    if (takeoff.x !== land.x || takeoff.y !== land.y) {
      const direct = jump(takeoff, land, b.anchor);
      if (direct) steps.push(direct);
      else if (wallJump && Math.abs(land.x - takeoff.x) <= range) {
        const via = rebound(space, anchors, takeoff, land, b.anchor, w, h, jump);
        if (!via) return;
        steps.push(...via);
      } else return;
    }
    return steps;
  });
}

// All movement modes share graph traversal, cost overrides and route reconstruction.
function shortest(nodes: Node[], finish: Node, cost: (leg: Leg) => number, connect: (a: Node, b: Node) => Leg[] | undefined) {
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
      const steps = connect(a, b);
      if (!steps) continue;
      const price = steps.map(cost);
      if (price.some(n => !Number.isFinite(n) || n < 0)) continue;
      const total = a.cost + price.reduce((n, p) => n + p, 0);
      if (total < b.cost) Object.assign(b, { cost: total, x: steps.at(-1)?.to.x ?? a.x, steps, prev: a });
    }
  }
}

function rebound(space: SurfaceSearch, anchors: Surface[], from: Point, to: Point, target: Surface | undefined,
  w: number, h: number, jump: (from: Point, to: Point, anchor?: Surface, rebound?: boolean) => Leg | undefined) {
  const y = (from.y + to.y) / 2;
  for (const a of anchors) {
    const r = a.rect, inside = a.kind === 'display';
    if (y - h < r.y || y > r.y + r.height) continue;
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
