import type { ScreenDisplay, ScreenView } from '../main/effect-desktop';
import { DESKTOP_PLANE, visibleParts, windowPlane } from '../renderer/lib/window-attachment';
import type { Point } from '../renderer/lib/native-effect-scene';
import type { WorldAnchor, Query } from './effect-world';
import { intersects, type Box } from './spatial';

type Surface = Pick<WorldAnchor, 'kind' | 'id' | 'rect' | 'windowId' | 'owner' | 'objectId'>;
const directions = {
  down: { x: 0, y: 1, outer: 'top', inner: 'bottom' },
  up: { x: 0, y: -1, outer: 'bottom', inner: 'top' },
  left: { x: -1, y: 0, outer: 'right', inner: 'left' },
  right: { x: 1, y: 0, outer: 'left', inner: 'right' },
} as const;
type Direction = keyof typeof directions;
type Options = Pick<Query, 'kind' | 'properties' | 'excludeSelf'>;
type Probe = Options & Point & { direction?: Direction; maxDistance?: number; size?: Pick<Box, 'width' | 'height'> };
export type SurfaceHit = { anchor: Surface; point: Point; distance: number; normal: Point; edge: string };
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
  function nearestSurface({ x, y, direction = 'down', maxDistance = Infinity, size, ...options }: Probe) {
    const d = directions[direction];
    const w = size?.width ?? 0, h = size?.height ?? 0;
    if (!d || ![x, y, w, h].every(Number.isFinite) || w < 0 || h < 0 || !(maxDistance >= 0)) return;
    const horizontal = !!d.x, sign = d.x || d.y;
    const along = horizontal ? x : y, across = horizontal ? y : x;
    const breadth = Math.max(epsilon, horizontal ? h : w);
    let best: SurfaceHit | undefined;
    for (const anchor of candidates(options)) {
      const r = anchor.rect, inside = anchor.kind === 'display';
      const face = edge(r, horizontal, inside ? sign : -sign);
      const distance = (face - along) * sign;
      if (distance < 0 || distance > maxDistance || (best && distance >= best.distance)) continue;
      if (across - breadth / 2 < start(r, !horizontal) || across + breadth / 2 > end(r, !horizontal)) continue;
      const point = horizontal ? { x: face, y } : { x, y: face };
      const body = { x: point.x - (1 + d.x) * w / 2, y: point.y - (1 + d.y) * h / 2, width: w, height: h };
      const strip = horizontal
        ? { x: face + Math.min(0, sign * epsilon), y: y - breadth / 2, width: epsilon, height: breadth }
        : { x: x - breadth / 2, y: face + Math.min(0, sign * epsilon), width: breadth, height: epsilon };
      if (!exposed(anchor, strip, w && h ? body : undefined)) continue;
      best = { anchor, point, distance, normal: { x: -d.x || 0, y: -d.y || 0 }, edge: inside ? d.inner : d.outer };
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
  return { nearestSurface, contacts };
}
