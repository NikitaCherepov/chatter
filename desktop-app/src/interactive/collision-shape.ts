import type { Point } from '../renderer/lib/native-effect-scene';
import type { Box } from './spatial';

export type CollisionShape = ({ type: 'rect' } & Box)
  | ({ type: 'circle'; radius: number } & Point)
  | { type: 'polyline'; points: Point[]; width: number }
  | { type: 'polygon'; points: Point[] };

const coordinate = (n: unknown): n is number => typeof n === 'number' && Math.abs(n) <= 1_000_000;
const positive = (n: unknown) => coordinate(n) && n > 0;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const xy = (v: Record<string, unknown>) => coordinate(v.x) && coordinate(v.y);

// Public shapes cross the same message port as world objects. Don't forward
// arbitrary data hidden in points or sparse arrays to every other controller.
export function validShape(value: unknown): value is CollisionShape {
  if (!record(value)) return false;
  const keys = Object.keys(value).length;
  switch (value.type) {
    case 'rect': return keys === 5 && xy(value) && positive(value.width) && positive(value.height);
    case 'circle': return keys === 4 && xy(value) && positive(value.radius);
    case 'polygon':
    case 'polyline': {
      const p = value.points, closed = value.type === 'polygon';
      if (closed ? keys !== 2 : keys !== 3 || !positive(value.width)) return false;
      if (!Array.isArray(p) || p.length < (closed ? 3 : 2) || p.length > 256 || Object.keys(p).length !== p.length)
        return false;
      for (let i = 0; i < p.length; i++) {
        const a = p[i];
        if (!record(a) || !xy(a) || Object.keys(a).length !== 2) return false;
      }
      return !closed || winding(p) !== 0;
    }
    default: return false;
  }
}

export function shapeBounds(s: CollisionShape): Box {
  if (s.type === 'rect') return { x: s.x, y: s.y, width: s.width, height: s.height };
  if (s.type === 'circle') return { x: s.x - s.radius, y: s.y - s.radius, width: s.radius * 2, height: s.radius * 2 };
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of s.points) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  const r = s.type === 'polyline' ? s.width / 2 : 0;
  return { x: x - r, y: y - r, width: right - x + 2 * r, height: bottom - y + 2 * r };
}

function cross(a: Point, b: Point, p: Point) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

function winding(points: Point[]) {
  let area = 0;
  for (let i = 2; i < points.length; i++) area += cross(points[0], points[i - 1], points[i]);
  return Math.sign(area);
}

function distance2(a: Point, b: Point, p: Point) {
  const x = b.x - a.x, y = b.y - a.y, px = p.x - a.x, py = p.y - a.y;
  const projection = px * x + py * y, len2 = x * x + y * y;
  if (projection <= 0) return px * px + py * py;
  if (projection >= len2) return (p.x - b.x) ** 2 + (p.y - b.y) ** 2;
  return (x * py - y * px) ** 2 / len2;
}

function boxDistance(s: Box, p: Point) {
  return Math.hypot(Math.max(s.x - p.x, 0, p.x - s.x - s.width), Math.max(s.y - p.y, 0, p.y - s.y - s.height));
}

function inside(points: Point[], p: Point) {
  let yes = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j], b = points[i];
    if ((a.y > p.y) !== (b.y > p.y) && (p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x)) yes = !yes;
  }
  return yes;
}

export function shapeDistance(s: CollisionShape, p: Point) {
  if (s.type === 'rect') return boxDistance(s, p);
  if (s.type === 'circle') return Math.max(0, Math.hypot(p.x - s.x, p.y - s.y) - s.radius);
  const pts = s.points;
  if (s.type === 'polygon' && inside(pts, p)) return 0;
  let d = Infinity;
  for (let i = s.type === 'polygon' ? 0 : 1; i < pts.length; i++)
    d = Math.min(d, distance2(pts[i ? i - 1 : pts.length - 1], pts[i], p));
  return Math.max(0, Math.sqrt(d) - (s.type === 'polyline' ? s.width / 2 : 0));
}

function close(a: Point, b: Point, c: Point, d: Point, r2: number) {
  return (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0)
    || distance2(a, b, c) <= r2 || distance2(a, b, d) <= r2
    || distance2(c, d, a) <= r2 || distance2(c, d, b) <= r2;
}

function segmentBox(a: Point, b: Point, box: Box, radius: number) {
  const x = box.x + box.width, y = box.y + box.height;
  if (Math.max(a.x, b.x) < box.x - radius || Math.min(a.x, b.x) > x + radius ||
    Math.max(a.y, b.y) < box.y - radius || Math.min(a.y, b.y) > y + radius) return false;
  if (a.x >= box.x && a.x <= x && a.y >= box.y && a.y <= y) return true;
  const tr = { x, y: box.y }, br = { x, y }, bl = { x: box.x, y }, r2 = radius ** 2;
  return close(a, b, box, tr, r2) || close(a, b, tr, br, r2) || close(a, b, br, bl, r2) || close(a, b, bl, box, r2);
}

// Inclusive contact, even at the ends of the path or on a round stroke cap.
export function shapeSweep(s: CollisionShape, a: Point, b: Point, radius = 0) {
  if (s.type === 'rect') return segmentBox(a, b, s, radius);
  if (s.type === 'circle') return distance2(a, b, s) <= (s.radius + radius) ** 2;
  const pts = s.points;
  if (s.type === 'polygon' && inside(pts, a)) return true;
  const r2 = (radius + (s.type === 'polyline' ? s.width / 2 : 0)) ** 2;
  for (let i = s.type === 'polygon' ? 0 : 1; i < pts.length; i++)
    if (close(a, b, pts[i ? i - 1 : pts.length - 1], pts[i], r2)) return true;
  return false;
}

export function shapeIntersects(s: CollisionShape, box: Box) {
  if (s.type === 'rect') return s.x <= box.x + box.width && s.y <= box.y + box.height &&
    s.x + s.width >= box.x && s.y + s.height >= box.y;
  if (s.type === 'circle') return boxDistance(box, s) <= s.radius;
  const pts = s.points;
  if (s.type === 'polygon' && inside(pts, box)) return true;
  const radius = s.type === 'polyline' ? s.width / 2 : 0;
  for (let i = s.type === 'polygon' ? 0 : 1; i < pts.length; i++)
    if (segmentBox(pts[i ? i - 1 : pts.length - 1], pts[i], box, radius)) return true;
  return false;
}

// A ballistic path against a line gives a quadratic. Round caps can give
// a quartic: its derivative splits the flight into monotone intervals, so
// isolate roots there instead of sampling frames (and missing thin stems).
function roots(coefficients: number[], limit: number): number[] {
  while (coefficients.length && !coefficients.at(-1)) coefficients.pop();
  if (coefficients.length < 2) return [];
  const [c, b, a] = coefficients;
  const within = (t: number) => t >= 0 && t <= limit;
  if (coefficients.length === 2) return [-c / b].filter(within);
  if (coefficients.length === 3) {
    const d = b * b - 4 * a * c;
    if (d < 0) return [];
    const q = -.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(d));
    return (q ? [q / a, c / q] : [0]).filter(within).sort((l, r) => l - r);
  }
  const cuts = roots(coefficients.slice(1).map((v, i) => v * (i + 1)), limit);
  const evalAt = (t: number) => coefficients.reduceRight((n, k) => n * t + k, 0);
  const result: number[] = [];
  let start = 0;
  for (const end of [...cuts, limit]) {
    const first = evalAt(start);
    if (!first) result.push(start);
    if (first * evalAt(end) < 0) {
      let lo = start, hi = end;
      for (let i = 0; i < 50; i++) {
        const mid = (lo + hi) / 2;
        if (first * evalAt(mid) > 0) lo = mid;
        else hi = mid;
      }
      result.push((lo + hi) / 2);
    }
    start = end;
  }
  if (!evalAt(limit)) result.push(limit);
  return result;
}

type Impact = { time: number; point: Point; normal: Point };

// Sweep an axis-aligned body by its center. Each segment has two offset
// sides and an end cap at each vertex. Expanding it by the body adds flat
// faces to the caps and moves the oblique sides by a supporting corner.
export function shapeCast(s: Exclude<CollisionShape, { type: 'rect' }>, from: Point,
  v: Point, duration: number, gravity = 0, halfWidth = 0, halfHeight = 0) {
  const r = s.type === 'circle' ? s.radius : s.type === 'polyline' ? s.width / 2 : 0;
  const signs = s.type === 'polygon' ? [winding(s.points)] : [-1, 1];
  let hit: Impact | undefined;
  const x = (t: number) => from.x + v.x * t;
  const y = (t: number) => from.y + (v.y + gravity * t / 2) * t;
  // Cheap swept bounds reject remote segments before root finding.
  const padX = r + halfWidth, padY = r + halfHeight;
  const left = Math.min(from.x, x(duration)) - padX, right = Math.max(from.x, x(duration)) + padX;
  const top = gravity && v.y < 0 && v.y + gravity * duration > 0
    ? y(-v.y / gravity) - padY : Math.min(from.y, y(duration)) - padY;
  const bottom = Math.max(from.y, y(duration)) + padY;
  function accept(t: number, nx: number, ny: number, px: number, py: number) {
    if (hit && hit.time <= t) return;
    const approach = v.x * nx + (v.y + gravity * t) * ny;
    if (approach < 0 || (!approach && !t && gravity * ny < 0))
      hit = { time: t, normal: { x: nx || 0, y: ny || 0 }, point: { x: px, y: py } };
  }
  function cap(p: Point) {
    const dx = from.x - p.x, dy = from.y - p.y;
    for (const i of [-1, 1]) {
      if (halfHeight && v.x * i < 0) {
        const t = (i * (r + halfWidth) - dx) / v.x;
        if (t >= 0 && t <= duration && Math.abs(y(t) - p.y) <= halfHeight)
          accept(t, i, 0, p.x + i * r, p.y);
      }
      if (halfWidth) {
        for (const t of roots([dy - i * (r + halfHeight), v.y, gravity / 2], duration))
          if (Math.abs(x(t) - p.x) <= halfWidth) accept(t, 0, i, p.x, p.y + i * r);
      }
    }
    if (!r) return;
    for (const i of halfWidth ? [-1, 1] : [0]) for (const j of halfHeight ? [-1, 1] : [0]) {
      const a = dx - i * halfWidth, b = dy - j * halfHeight;
      for (const t of roots([a * a + b * b - r * r, 2 * (a * v.x + b * v.y),
        v.x * v.x + v.y * v.y + gravity * b, gravity * v.y, gravity * gravity / 4], duration)) {
        const nx = (a + v.x * t) / r, ny = (b + (v.y + gravity * t / 2) * t) / r;
        if (i * nx >= 0 && j * ny >= 0) accept(t, nx, ny, p.x + nx * r, p.y + ny * r);
      }
    }
  }
  if (s.type === 'circle') cap(s);
  else for (let i = 0; i < s.points.length; i++) {
    const a = s.points[i];
    if (a.x >= left && a.x <= right && a.y >= top && a.y <= bottom) cap(a);
    if (!i && s.type === 'polyline') continue;
    const b = s.points[i ? i - 1 : s.points.length - 1];
    if (Math.max(a.x, b.x) < left || Math.min(a.x, b.x) > right ||
      Math.max(a.y, b.y) < top || Math.min(a.y, b.y) > bottom) continue;
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (!length) continue;
    for (const sign of signs) {
      const nx = -dy / length * sign, ny = dx / length * sign;
      const ox = Math.sign(nx) * halfWidth, oy = Math.sign(ny) * halfHeight;
      const d = nx * (from.x - a.x - ox) + ny * (from.y - a.y - oy) - r;
      for (const t of roots([d, nx * v.x + ny * v.y, ny * gravity / 2], duration)) {
        const px = x(t) - ox, py = y(t) - oy;
        const u = (px - a.x) * dx + (py - a.y) * dy;
        if (u >= 0 && u <= dx * dx + dy * dy) accept(t, nx, ny, px, py);
      }
    }
  }
  return hit;
}
