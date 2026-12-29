import type { Point } from '../renderer/lib/native-effect-scene';
import type { Box } from './spatial';
import { shapeCast } from './collision-shape';
import { contactEdge, type Surface, type SurfaceFilter, type SurfaceHit, type SurfaceSearch } from './surface-search';

export type Flight = { velocity: Point; gravity: number; duration: number };
export type Body = { size?: Pick<Box, 'width' | 'height'> };
type Probe = Point & Body & SurfaceFilter & Omit<Flight, 'gravity'> & { gravity?: number; bounce?: number };
export const epsilon = 1e-5;

export function positionAt(from: Point, { velocity: v, gravity }: Omit<Flight, 'duration'>, t: number) {
  return { x: from.x + v.x * t, y: from.y + (v.y + gravity * t / 2) * t };
}

// Time of crossing a horizontal line in the requested direction (+1 is down).
export function crossing(dy: number, vy: number, g: number, sign: number) {
  if (!g) return sign * vy > 0 ? dy / vy : Infinity;
  if (!dy && !vy && sign > 0) return 0;
  const discriminant = vy * vy + 2 * g * dy;
  if (discriminant <= 0) return Infinity;
  const speed = sign * Math.sqrt(discriminant);
  return sign * vy > 0 ? 2 * dy / (speed + vy) : (speed - vy) / g;
}

// In one geometry revision all particles with the same simple filter share
// the candidate list. Keep only the last filter, never the particles.
export function trajectories(space: SurfaceSearch) {
  let batch: { kind?: string; excludeSelf?: boolean; list: Surface[] } | undefined;
  return {
    invalidate() { batch = undefined; },
    trajectory(probe: Probe) {
      if (probe.properties) return trace(space, probe, space.candidates(probe));
      const { kind, excludeSelf } = probe;
      if (!batch || batch.kind !== kind || batch.excludeSelf !== excludeSelf)
        batch = { kind, excludeSelf, list: space.candidates(probe) };
      return trace(space, probe, batch.list);
    },
  };
}

// The reference point is bottom center for bodies, or the particle itself.
// Solve each face analytically so a thin obstacle can't be skipped at low FPS.
function trace(space: SurfaceSearch, probe: Probe, candidates: Surface[]) {
  const { x, y, velocity: v, gravity = 1800, duration, bounce = 0, size } = probe;
  const half = (size?.width ?? 0) / 2, height = size?.height ?? 0;
  if (![x, y, v.x, v.y, gravity, duration, bounce, half, height].every(Number.isFinite)
    || duration < 0 || gravity < 0 || half < 0 || height < 0 || bounce < 0 || bounce > 1)
    throw new RangeError('Invalid trajectory');
  let time = duration, hit: SurfaceHit | undefined;
  const flight = { velocity: v, gravity };
  const end = positionAt(probe, flight, duration);
  const left = Math.min(x, end.x) - half, right = Math.max(x, end.x) + half;
  const bottom = Math.max(y, end.y);
  const top = (gravity && v.y < 0 && v.y + gravity * duration > 0
    ? y - v.y * v.y / (2 * gravity) : Math.min(y, end.y)) - height;
  for (const anchor of candidates) {
    const r = anchor.rect, inside = anchor.kind === 'display';
    if (r.x > right || r.x + r.width < left || r.y > bottom || r.y + r.height < top) continue;
    if (anchor.shape && anchor.shape.type !== 'rect') {
      const impact = shapeCast(anchor.shape, { x, y: y - height / 2 }, v, time, gravity, half, height / 2);
      if (!impact || (hit && impact.time >= time)) continue;
      const { point, normal } = impact;
      if (!space.exposed(anchor, { ...point, width: epsilon, height: epsilon })) continue;
      time = impact.time;
      const p = positionAt(probe, flight, time);
      hit = { anchor, point, normal, distance: Math.hypot(p.x - x, p.y - y), edge: contactEdge(normal) };
      continue;
    }
    if (r.x < left && r.x + r.width > right && r.y < top && r.y + r.height > bottom) continue;
    for (const axis of ['x', 'y'] as const) {
      const horizontal = axis === 'x';
      if (horizontal && !v.x) continue;
      for (const sign of [-1, 1]) {
        const far = inside === (sign > 0);
        const face = r[axis] + (far ? horizontal ? r.width : r.height : 0);
        const t = horizontal ? (face - x - sign * half) / v.x
          : crossing(face - y + (sign < 0 ? height : 0), v.y, gravity, sign);
        if ((horizontal && v.x * sign <= 0) || t < 0 || t > time || (hit && t === time)) continue;
        const p = positionAt(probe, flight, t);
        const lo = horizontal ? Math.max(r.y, p.y - height) : Math.max(r.x, p.x - half);
        const hi = horizontal ? Math.min(r.y + r.height, p.y) : Math.min(r.x + r.width, p.x + half);
        if (hi < lo) continue;
        const mid = (lo + hi) / 2;
        const point = horizontal ? { x: face, y: mid } : { x: mid, y: face };
        const normal = horizontal ? { x: -sign, y: 0 } : { x: 0, y: -sign };
        const strip = { x: point.x - Math.max(0, normal.x) * epsilon, y: point.y - Math.max(0, normal.y) * epsilon,
          width: epsilon, height: epsilon };
        if (!space.exposed(anchor, strip)) continue;
        time = t;
        hit = { anchor, point, normal, distance: Math.hypot(p.x - x, p.y - y),
          edge: horizontal ? far ? 'right' : 'left' : far ? 'bottom' : 'top' };
      }
    }
  }
  const velocity = { x: v.x, y: v.y + gravity * time };
  if (hit) {
    // Preserve tangential speed on a sloping stroke or round cap.
    const n = hit.normal, impulse = (1 + bounce) * (n.x * velocity.x + n.y * velocity.y);
    velocity.x -= impulse * n.x;
    velocity.y -= impulse * n.y;
  }
  return { point: hit ? positionAt(probe, flight, time) : end, duration: time, velocity, hit };
}
