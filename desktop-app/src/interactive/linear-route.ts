import type { Point } from '../renderer/lib/native-effect-scene';
import type { Goal, Leg, TravelOptions } from './route-planner';
import type { Surface, SurfaceSearch } from './surface-search';
import { shapeCast, shapeIntersects } from './collision-shape';
import { epsilon } from './trajectory';

const normals = {
  top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
};
export type Side = keyof typeof normals;
type Border = Record<Side, number> & { anchor: Surface; inside: boolean };
const sides = Object.keys(normals) as Side[];
export const traveller = Symbol('traveller');

// Route the bottom center around the expanded obstacle. For display borders
// the body stays on the inside. Coordinates match platformer and trajectory.
export function border(anchor: Surface, w: number, h: number): Border {
  const r = anchor.rect, inside = anchor.kind === 'display';
  const half = inside ? -w / 2 : w / 2;
  return { anchor, inside, left: r.x - half, right: r.x + r.width + half,
    top: r.y + (inside ? h : 0), bottom: r.y + r.height + (inside ? 0 : h) };
}
// Cast the body's centre from outside the shape, then return its feet.
export function shapeApproach(anchor: Surface, side: Side, width: number, height: number) {
  const { shape, rect } = anchor;
  if (!shape || shape.type === 'rect') return;
  const n = normals[side];
  const depth = n.x ? rect.width + width : rect.height + height;
  const from = { x: rect.x + rect.width / 2 + n.x * (depth / 2 + 1),
    y: rect.y + rect.height / 2 + n.y * (depth / 2 + 1) };
  const hit = shapeCast(shape, from, { x: -n.x, y: -n.y }, depth + 2, 0, width / 2, height / 2);
  if (hit) return { x: from.x - n.x * hit.time, y: from.y - n.y * hit.time + height / 2 };
}

function onEdge(b: Border, side: Side, p: Point) {
  if (b.anchor.shape && b.anchor.shape.type !== 'rect') return false;
  return Math.abs((normals[side].x ? p.x : p.y) - b[side]) < epsilon &&
    p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;
}

// Open rectangle: touching a corner or running along a side is allowed.
export function crosses(b: Border, a: Point, z: Point) {
  let enter = 0, exit = 1;
  for (const axis of ['x', 'y'] as const) {
    const low = axis === 'x' ? b.left : b.top, high = axis === 'x' ? b.right : b.bottom;
    const d = z[axis] - a[axis];
    if (!d) {
      if (a[axis] <= low || a[axis] >= high) return false;
    } else {
      const t = (low - a[axis]) / d, u = (high - a[axis]) / d;
      enter = Math.max(enter, Math.min(t, u));
      exit = Math.min(exit, Math.max(t, u));
      if (enter >= exit) return false;
    }
  }
  const { shape, rect } = b.anchor;
  if (!shape || shape.type === 'rect') return true;
  const halfHeight = (b.bottom - rect.y - rect.height) / 2;
  if (a.x === z.x && a.y === z.y) return shapeIntersects(shape, { x: a.x - (rect.x - b.left),
    y: a.y - 2 * halfHeight, width: 2 * (rect.x - b.left), height: 2 * halfHeight });
  const hit = shapeCast(shape, { x: a.x, y: a.y - halfHeight }, { x: z.x - a.x, y: z.y - a.y },
    1, 0, rect.x - b.left, halfHeight);
  return !!hit && hit.time < 1 - 1e-9;
}

// Share the exact planning rules with the in-flight obstruction check. In
// particular, the enclosing chat window must not trap a departing actor.
function obstacle(anchor: Surface & { self?: boolean }, target: boolean, start: Point, end: Point,
  options: TravelOptions, w: number, h: number) {
  const crawl = options.movement === 'crawl';
  if (anchor.self && anchor.objectId && anchor.objectId === options[traveller]) return;
  const b = border(anchor, w, h);
  if (!target && !options.kind && !options.properties &&
    !['object', 'widget', 'window', 'display', 'message-user', 'message-assistant', 'composer'].includes(anchor.kind)
    && !(crawl && sides.some(side => onEdge(b, side, start) || onEdge(b, side, end)))) return;
  if (b.left > b.right || b.top > b.bottom || (!crawl && b.inside)) return;
  const enclosing = target || (!options.kind && !options.properties &&
    (anchor.kind.startsWith('message-') || anchor.kind === 'composer'));
  if ((anchor.kind === 'window' && !target || !crawl && enclosing) &&
    (crosses(b, start, start) || crosses(b, end, end))) return;
  return b;
}

export function flightBlocked(anchors: Surface[], start: Point, route: Leg[], options: TravelOptions) {
  const { anchor: target, to: end } = route[route.length - 1];
  return anchors.some(anchor => {
    const b = obstacle(anchor, anchor.kind === target?.kind && anchor.id === target.id, start, end,
      options, options.size?.width ?? 0, options.size?.height ?? 0);
    return b && crosses(b, start, route[0].to);
  });
}

export function linearRoute(space: SurfaceSearch, start: Point, goal: Goal, anchors: Surface[],
  options: TravelOptions, w: number, h: number) {
  const crawl = options.movement === 'crawl';
  const arc = options.movement === 'direct' ? options.arcHeight ?? 0 : 0;
  if (!Number.isFinite(arc) || arc < 0) return;
  const speed = options.speed ?? options.walkSpeed ?? 300;
  if (!Number.isFinite(speed) || speed <= 0) return;
  const target = 'rect' in goal ? goal : undefined;
  const side = options.edge ?? (target?.kind === 'display' ? 'bottom' : 'top');
  let end: Point;
  if ('rect' in goal && ((!crawl && goal.kind === 'window') || goal.kind === 'external-control')) {
    // The midpoint of a window or an internal control may be covered.
    const r = goal.rect;
    const hit = space.windowEdge({ x: r.x + r.width / 2, y: r.y + r.height / 2,
      edge: side, size: { width: w, height: h } }, goal);
    if (!hit) return;
    end = { x: hit.point.x + hit.normal.x * w / 2, y: hit.point.y + (1 + hit.normal.y) * h / 2 };
  } else if ('rect' in goal && goal.shape && goal.shape.type !== 'rect') {
    const landing = shapeApproach(goal, side, w, h);
    if (!landing || crawl) return;
    end = landing;
  } else if ('rect' in goal) {
    const b = border(goal, w, h);
    end = { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
    end[normals[side].x ? 'x' : 'y'] = b[side];
  } else end = goal;
  if (![end.x, end.y].every(Number.isFinite)) return;

  // A chat's enclosing pane and window are not solid obstacles inside the chat.
  // Explicit filters give authors control over which geometry participates.
  const borders: Border[] = [];
  const corners = new Map<string, Point>();
  const corner = (x: number, y: number) => corners.set(x + ',' + y, { x, y });
  for (const anchor of anchors) {
    const b = obstacle(anchor, anchor === target, start, end, options, w, h);
    if (!b) continue;
    if (options.allowIntermediateSurfaces !== false) {
      for (const x of [b.left, b.right]) for (const y of [b.top, b.bottom]) corner(x, y);
      if (crawl) for (const other of borders) {
        if (other.right < b.left || other.left > b.right || other.bottom < b.top || other.top > b.bottom) continue;
        for (const [a, z] of [[b, other], [other, b]])
          for (const x of [a.left, a.right]) for (const y of [z.top, z.bottom])
            if (x >= z.left && x <= z.right && y >= a.top && y <= a.bottom) corner(x, y);
      }
    }
    borders.push(b);
  }
  const walls = borders.filter(b => !b.inside && (!crawl || b.anchor.kind !== 'window'));
  function connect(from: Point, to: Point): Leg | undefined {
    const dx = to.x - from.x, dy = to.y - from.y;
    if ((!dx && !dy && !arc) || (crawl && dx && dy)) return;
    if (walls.some(b => crosses(b, from, to))) return;
    const duration = Math.max(Math.hypot(dx, dy), 2 * arc) / speed;
    if (!Number.isFinite(duration) || duration <= 0) return;
    // At half-time the body is arc units above the straight segment.
    const leg: Leg = { type: crawl ? 'crawl' : 'fly', from, to, duration, gravity: arc ? 8 * arc / (duration * duration) : 0,
      velocity: { x: dx / duration, y: (dy - 4 * arc) / duration } };
    if (!crawl) {
      if (target && to.x === end.x && to.y === end.y) leg.anchor = target;
      return leg;
    }
    for (const b of borders) for (const edge of sides) {
      if (!onEdge(b, edge, from) || !onEdge(b, edge, to)) continue;
      const n = normals[edge], r = b.anchor.rect;
      const normal = b.inside ? { x: -n.x || 0, y: -n.y || 0 } : n;
      const clamp = (x: number, lo: number, length: number) => Math.min(lo + length - epsilon, Math.max(lo, x));
      const x = clamp(Math.min(from.x, to.x), r.x, r.width);
      const y = clamp(Math.min(from.y, to.y), r.y, r.height);
      const strip = { x, y, width: clamp(Math.max(from.x, to.x), r.x, r.width) - x + epsilon,
        height: clamp(Math.max(from.y, to.y), r.y, r.height) - y + epsilon };
      if (n.x) strip.x = (n.x > 0 ? r.x + r.width : r.x) - Math.max(0, normal.x) * epsilon;
      if (n.y) strip.y = (n.y > 0 ? r.y + r.height : r.y) - Math.max(0, normal.y) * epsilon;
      if (!space.exposed(b.anchor, strip, w && h ? { x: Math.min(from.x, to.x) - w / 2, y: Math.min(from.y, to.y) - h,
        width: Math.abs(dx) + w, height: Math.abs(dy) + h } : undefined)) continue;
      return { ...leg, normal, edge, anchor: b.anchor };
    }
  }
  return { corners: corners.values(), end, connect };
}
