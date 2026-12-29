import type { ScreenDisplay, ScreenView } from '../main/effect-desktop';
import { DESKTOP_PLANE, visibleParts, windowPlane } from '../renderer/lib/window-attachment';
import type { Point } from '../renderer/lib/native-effect-scene';
import type { WorldAnchor, Query } from './effect-world';
import { shapeCast, shapeIntersects } from './collision-shape';
import { contains, intersects, type Box } from './spatial';

export type Surface = Pick<WorldAnchor, 'kind' | 'id' | 'rect' | 'windowId' | 'owner' | 'objectId' | 'shape'> & {
  windowKind?: ScreenView['kind'];
};
const directions = {
  down: { x: 0, y: 1, outer: 'top', inner: 'bottom' },
  up: { x: 0, y: -1, outer: 'bottom', inner: 'top' },
  left: { x: -1, y: 0, outer: 'right', inner: 'left' },
  right: { x: 1, y: 0, outer: 'left', inner: 'right' },
} as const;
type Direction = keyof typeof directions;
export type SurfaceFilter = Pick<Query, 'kind' | 'properties' | 'excludeSelf'>;
type Options = SurfaceFilter;
type Probe = Options & Point & { direction?: Direction; maxDistance?: number; size?: Pick<Box, 'width' | 'height'>;
  searchRadius?: number; sameDisplay?: boolean; avoid?: Box[] };
export type WindowEdgeProbe = Pick<Probe, 'x' | 'y' | 'size' | 'maxDistance'> & {
  edge?: typeof directions[Direction]['outer']; windowKind?: ScreenView['kind'];
};
export type SurfaceHit = { anchor: Surface; point: Point; distance: number; normal: Point; edge: string };
export function contactEdge({ x, y }: Point) {
  return Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : (y < 0 ? 'top' : 'bottom');
}
const axes = Object.values(directions);
const end = (r: Box, horizontal: boolean) => horizontal ? r.x + r.width : r.y + r.height;
const start = (r: Box, horizontal: boolean) => horizontal ? r.x : r.y;
const edge = (r: Box, horizontal: boolean, sign: number) => sign > 0 ? end(r, horizontal) : start(r, horizontal);
const epsilon = .001;

// A ray starts at the middle of the leading edge. Probe the entire landing
// strip as well as the space occupied by the body on the near side.
export function surfaceSearch(query: (filter: Query) => Surface[], windows: () => ScreenView[], displays: () => ScreenDisplay[]) {
  function candidates({ kind, properties, excludeSelf = true }: Options) {
    const list = query({ kind, properties, excludeSelf, visible: true, collidable: true });
    if ((!kind || kind === 'display') && !properties)
      for (const { id, workArea } of displays()) list.push({ kind: 'display', id, rect: workArea });
    return list;
  }
  function exposed(a: Surface, strip: Box, body?: Box) {
    const screens = displays();
    if (screens.length) {
      const areas = screens.map(d => d.workArea);
      if (body && visibleParts(body, areas).length) return false;
      // A shared edge with a neighbouring display isn't a wall.
      if (a.kind === 'display' && areas.some(r => r !== a.rect && intersects(strip, r))) return false;
      if (a.kind !== 'display' && visibleParts(strip, areas).length) return false;
    }
    const id = a.kind === 'display' ? DESKTOP_PLANE : a.windowId;
    if (id == null) return true;
    const plane = windowPlane(windows(), id);
    if (!plane || plane.covers.some(r => intersects(strip, r) || (body && intersects(body, r)))) return false;
    return a.kind === 'display' || !visibleParts(strip, [plane.rect]).length;
  }
  function controls() {
    return query({ visible: true, excludeSelf: true })
      .filter(a => a.kind.endsWith('-button') || ['settings-close', 'new-chat', 'model-select'].includes(a.kind));
  }
  function nearestSurface({ direction = 'down', ...probe }: Probe) {
    return search(probe, directions[direction]);
  }
  function windowEdge({ x, y, size, maxDistance, edge = 'top', windowKind = 'external' }: WindowEdgeProbe, target?: Surface) {
    const d = axes.find(axis => axis.outer === edge);
    if (!d) return;
    const edges = target ? [target] : candidates({ kind: 'window' }).filter(a => a.windowKind === windowKind);
    return search({ x, y, size, maxDistance }, d, edges);
  }
  function search({ x, y, maxDistance = Infinity, size, searchRadius = 0, sameDisplay = false, avoid = [], ...options }: Probe,
    d: typeof axes[number], edges?: Surface[]) {
    const w = size?.width ?? 0, h = size?.height ?? 0;
    if (!d || ![x, y, w, h, searchRadius].every(Number.isFinite) || w < 0 || h < 0 || searchRadius < 0 || !(maxDistance >= 0)) return;
    // A window edge can be reached from either side, anywhere along its visible span.
    if (edges) searchRadius = Infinity;
    const horizontal = !!d.x, sign = d.x || d.y;
    const along = horizontal ? x : y, across = horizontal ? y : x;
    const breadth = Math.max(epsilon, horizontal ? h : w);
    const screens = displays();
    const home = sameDisplay && screens.find(({ rect, workArea }) => {
      const r = rect ?? workArea;
      return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
    });
    if (sameDisplay && !home) return;
    const buttons = searchRadius ? controls() : [];
    let best: SurfaceHit | undefined;
    for (const anchor of edges ?? candidates(options)) {
      const r = anchor.rect, inside = anchor.kind === 'display';
      const shape = anchor.shape?.type === 'rect' ? undefined : anchor.shape;
      const front = edge(r, horizontal, inside ? sign : -sign);
      const travel = edges ? Math.abs(front - along) : (front - along) * sign;
      const far = shape ? (edge(r, horizontal, sign) - along) * sign : travel;
      if (far < 0 || travel > maxDistance || (best && travel >= best.distance)) continue;
      if (home && inside && home.id !== anchor.id) continue;
      const half = breadth / 2;
      // Rectangular ledges require a full landing strip. A free-form collider
      // can touch either corner of the moving body even if its center misses.
      const padding = shape ? -half : half;
      const lo = Math.max(start(r, !horizontal) + padding, across - searchRadius);
      const hi = Math.min(end(r, !horizontal) - padding, across + searchRadius);
      if (lo > hi) continue;
      const blockers = buttons.filter(a => a.windowId === anchor.windowId && a.id !== anchor.id).map(a => a.rect).concat(avoid);
      // The nearest valid center is the projection onto the edge or a boundary
      // of a free interval. Test those exact coordinates, never scan pixels.
      const centers = new Set([Math.max(lo, Math.min(hi, across))]);
      if (searchRadius) {
        const limits = screens.map(s => s.workArea);
        const id = inside ? DESKTOP_PLANE : anchor.windowId;
        const plane = id == null ? null : windowPlane(windows(), id);
        if (plane && !inside) limits.push(plane.rect);
        const add = (n: number) => { if (n >= lo && n <= hi) centers.add(n); };
        if (shape) {
          // Project both corners of the leading edge onto sloping segments
          // and round caps, measured from the actual stroke boundary.
          const vertices = shape.type === 'circle' ? [shape] : shape.points;
          const radius = shape.type === 'circle' ? shape.radius : shape.type === 'polyline' ? shape.width / 2 : 0;
          const extent = (horizontal ? h : w) / 2;
          for (const offset of extent ? [-extent, extent] : [0]) {
            const px = horizontal ? x : x + offset, py = horizontal ? y + offset : y;
            const offer = (cx: number, cy: number) => {
              const delta = (horizontal ? cy : cx) - offset - across;
              const k = radius ? Math.min(1, radius / Math.hypot(cx - px, cy - py)) : 0;
              add(across + delta * (1 - k));
            };
            for (let i = 0; i < vertices.length; i++) {
              const a = vertices[i], b = vertices[i ? i - 1 : vertices.length - 1];
              offer(a.x, a.y);
              if (!i && shape.type !== 'polygon') continue;
              const dx = b.x - a.x, dy = b.y - a.y;
              const u = ((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy);
              if (u > 0 && u < 1) offer(a.x + u * dx, a.y + u * dy);
            }
          }
          add(lo);
          add(hi);
        }
        for (const limit of limits) {
          add(start(limit, !horizontal) + half);
          add(end(limit, !horizontal) - half);
        }
        for (const block of [...blockers, ...(plane?.covers ?? []), ...limits]) {
          add(start(block, !horizontal) - half);
          add(end(block, !horizontal) + half);
        }
      }
      for (const center of centers) {
        if (shape && Math.abs(center - across) >= (best?.distance ?? Infinity)) continue;
        const impact = shape && shapeCast(shape, horizontal ? { x, y: center } : { x: center, y }, d,
          far + epsilon, 0, horizontal ? 0 : w / 2, horizontal ? h / 2 : 0);
        if (shape && !impact) continue;
        const distance = Math.hypot(impact?.time ?? travel, center - across);
        if (distance > maxDistance || (best && distance >= best.distance)) continue;
        const face = impact ? along + sign * impact.time : front;
        const point = horizontal ? { x: face, y: center } : { x: center, y: face };
        const body = { x: point.x - (1 + d.x) * w / 2, y: point.y - (1 + d.y) * h / 2, width: w, height: h };
        const strip = horizontal
          ? { x: face + Math.min(0, sign * epsilon), y: center - half, width: epsilon, height: breadth }
          : { x: center - half, y: face + Math.min(0, sign * epsilon), width: breadth, height: epsilon };
        if (home && !contains(home.workArea, body)) continue;
        if (blockers.some(b => intersects(strip, b) || (w && h && intersects(body, b)))) continue;
        if (!exposed(anchor, strip, w && h ? body : undefined)) continue;
        best = { anchor, point: impact?.point ?? point, distance,
          normal: impact?.normal ?? { x: -d.x || 0, y: -d.y || 0 }, edge: inside ? d.inner : d.outer };
      }
    }
    return best;
  }

  // Sweep relative to each moving face, so even a thin ledge crossed
  // between two pointer events can report contact. No physics tick.
  function contacts() {
    let last: Box | undefined;
    let previous = new Map<string, Box>();
    return (box: Box | null, options: Options = {}) => {
      const hits: SurfaceHit[] = [];
      const next = new Map<string, Box>();
      if (box) for (const anchor of candidates(options)) {
        const key = JSON.stringify([anchor.kind, anchor.owner, anchor.objectId ?? anchor.id]);
        const old = previous.get(key), r = anchor.rect;
        next.set(key, r);
        if (!old || !last) continue;
        if (anchor.shape && anchor.shape.type !== 'rect') {
          // Express the previous center in this frame, relative to a translating object.
          const from = { x: last.x + r.x - old.x, y: last.y + r.y - old.y, width: last.width, height: last.height };
          if (shapeIntersects(anchor.shape, from)) continue;
          const center = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
          const v = { x: box.x + box.width / 2 - center.x, y: box.y + box.height / 2 - center.y };
          const hit = shapeCast(anchor.shape, center, v, 1, 0, box.width / 2, box.height / 2);
          if (hit && exposed(anchor, { ...hit.point, width: epsilon, height: epsilon })) {
            const { point, normal } = hit;
            hits.push({ anchor, point, normal, edge: contactEdge(normal), distance: hit.time * Math.hypot(v.x, v.y) });
          }
          continue;
        }
        const inside = anchor.kind === 'display';
        let contact: SurfaceHit | undefined;
        for (const d of axes) {
          const axis = !!d.x, sign = d.x || d.y;
          const side = inside ? sign : -sign;
          const before = (edge(old, axis, side) - edge(last, axis, sign)) * sign;
          const after = (edge(r, axis, side) - edge(box, axis, sign)) * sign;
          if (before <= 0 || after > 0) continue;
          const t = before / (before - after);
          const mix = (a: number, b: number) => a + t * (b - a);
          const lo = Math.max(mix(start(old, !axis), start(r, !axis)), mix(start(last, !axis), start(box, !axis)));
          const hi = Math.min(mix(end(old, !axis), end(r, !axis)), mix(end(last, !axis), end(box, !axis)));
          if (hi <= lo) continue;
          const face = edge(r, axis, side);
          const middle = (lo + hi) / 2 + (1 - t) * (start(r, !axis) - start(old, !axis));
          const point = axis ? { x: face, y: middle } : { x: middle, y: face };
          const strip = { x: point.x + Math.min(0, d.x * epsilon), y: point.y + Math.min(0, d.y * epsilon),
            width: epsilon, height: epsilon };
          if (!exposed(anchor, strip)) continue;
          contact = { anchor, point, distance: before, normal: { x: -d.x || 0, y: -d.y || 0 }, edge: inside ? d.inner : d.outer };
          break;
        }
        if (contact) hits.push(contact);
      }
      last = box ?? undefined;
      previous = next;
      return hits;
    };
  }
  return { nearestSurface, windowEdge, contacts, candidates, exposed, controls, displays, windows };
}
export type SurfaceSearch = ReturnType<typeof surfaceSearch>;
