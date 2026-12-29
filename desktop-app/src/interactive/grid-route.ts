import type { Point } from '../renderer/lib/native-effect-scene';
import { shapeBounds, shapeDistance, shapeSweep, validShape, type CollisionShape } from './collision-shape';

export type GridOptions = {
  width: number; height: number; cellSize?: number;
  costs?: ArrayLike<number>;
  obstacles?: readonly CollisionShape[];
  areas?: readonly { shape: CollisionShape; cost: number }[];
};

// Unlike the desktop's small, densely connected set of ledges, a tile has
// at most eight neighbours. Keep only the A* frontier in a binary min-heap.
type Visit = { id: number; cost: number; estimate: number };
function push(heap: Visit[], visit: Visit) {
  let i = heap.length;
  while (i) {
    const parent = (i - 1) >> 1;
    if (heap[parent].estimate <= visit.estimate) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = visit;
}
function pop(heap: Visit[]) {
  const first = heap[0], last = heap.pop()!;
  if (heap.length) {
    let i = 0;
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1;
      if (child + 1 < heap.length && heap[child + 1].estimate < heap[child].estimate) child++;
      if (heap[child].estimate >= last.estimate) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
  }
  return first;
}

export function createGrid({ width, height, cellSize = 16, costs, obstacles = [], areas = [] }: GridOptions) {
  const cols = Math.ceil(width / cellSize), rows = Math.ceil(height / cellSize), n = cols * rows;
  if (![width, height, cellSize].every(v => Number.isFinite(v) && v >= 1e-6 && v <= 1_000_000)
    || n < 1 || n > 262144
    || (costs && costs.length !== n)) throw new RangeError('invalid_grid_size');
  const col = (x: number) => Math.min(cols - 1, Math.floor(x / cellSize));
  const row = (y: number) => Math.min(rows - 1, Math.floor(y / cellSize));
  function center(i: number) {
    const x = i % cols * cellSize, y = Math.floor(i / cols) * cellSize;
    return { x: (x + Math.min(width, x + cellSize)) / 2, y: (y + Math.min(height, y + cellSize)) / 2 };
  }
  const weights = new Float64Array(n);
  const validCost = (v: number) => Number.isFinite(v) && v >= 0;
  if (!costs) weights.fill(1);
  else for (let i = 0; i < n; i++) {
    const v = costs[i];
    if (!validCost(v)) throw new RangeError('invalid_grid_cost');
    weights[i] = v;
  }
  // Terrain is sampled once at the cell centre. A road may override grass,
  // never a blocked tile. Thin solid obstacles are tested continuously below.
  for (const { shape, cost } of areas) {
    if (!validShape(shape) || !validCost(cost)) throw new RangeError('invalid_grid_area');
    const b = shapeBounds(shape);
    for (let y = Math.max(0, row(b.y)); y <= row(b.y + b.height); y++)
      for (let x = Math.max(0, col(b.x)); x <= col(b.x + b.width); x++) {
        const i = y * cols + x;
        if (weights[i] && !shapeDistance(shape, center(i))) weights[i] = cost;
      }
  }
  // Bucket small obstacles by chunks of 8x8 cells. A long wall or river
  // spanning the map stays in one common list instead of every bucket.
  type Solid = { shape: CollisionShape; bounds: ReturnType<typeof shapeBounds> };
  const common: Solid[] = [], buckets = new Map<number, Solid[]>();
  const stride = Math.ceil(cols / 8) + 1, chunk = (x: number) => Math.floor(x / (8 * cellSize));
  const snapshot = obstacles.map(shape => {
    if (!validShape(shape)) throw new RangeError('invalid_grid_obstacle');
    return structuredClone(shape);
  });
  for (const shape of snapshot) {
    const b = shapeBounds(shape);
    if (b.x > width || b.y > height || b.x + b.width < 0 || b.y + b.height < 0) continue;
    const solid = { shape, bounds: b };
    const l = chunk(Math.max(0, b.x)), r = chunk(Math.min(width, b.x + b.width));
    const t = chunk(Math.max(0, b.y)), d = chunk(Math.min(height, b.y + b.height));
    if (obstacles.length < 16 || (r - l + 1) * (d - t + 1) > 16) common.push(solid);
    else for (let y = t; y <= d; y++) for (let x = l; x <= r; x++) {
      const key = y * stride + x;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(solid);
    }
  }
  let lowest = 1, highest = 1;
  if (costs || areas.length) {
    lowest = Infinity;
    highest = 0;
    for (let i = 0; i < n; i++) if (weights[i]) {
      lowest = Math.min(lowest, weights[i]);
      highest = Math.max(highest, weights[i]);
    }
  }
  const hasWalls = weights.includes(0);
  function clear(a: Point, b: Point, radius: number) {
    const l = Math.min(a.x, b.x) - radius, r = Math.max(a.x, b.x) + radius;
    const t = Math.min(a.y, b.y) - radius, d = Math.max(a.y, b.y) + radius;
    if (!(l >= 0 && t >= 0 && r <= width && d <= height)) return false;
    const hit = ({ shape, bounds: box }: Solid) => box.x <= r && box.y <= d
      && box.x + box.width >= l && box.y + box.height >= t && shapeSweep(shape, a, b, radius);
    if (common.some(hit)) return false;
    if (buckets.size) {
      for (let y = chunk(t); y <= chunk(d); y++) for (let x = chunk(l); x <= chunk(r); x++)
        if (buckets.get(y * stride + x)?.some(hit)) return false;
    }
    if (hasWalls) {
      for (let y = Math.max(0, Math.ceil(t / cellSize) - 1); y <= row(d); y++)
        for (let x = Math.max(0, Math.ceil(l / cellSize) - 1); x <= col(r); x++)
          if (!weights[y * cols + x] && shapeSweep({ type: 'rect', x: x * cellSize, y: y * cellSize,
            width: cellSize, height: cellSize }, a, b, radius)) return false;
    }
    return true;
  }

  // Keep one spare buffer. Concurrent residents can suspend mid-search
  // without sharing their frontier, predecessors or clearance masks.
  const allocate = () => ({
    seen: new Uint32Array(n + 1), dist: new Float64Array(n + 1), prev: new Int32Array(n + 1), generation: 0,
    known: new Uint8Array(n), open: new Uint8Array(n), radius: 0,
  });
  type Scratch = ReturnType<typeof allocate>;
  let spare: Scratch | undefined;
  function* pathSteps(from: Point, to: Point, radius = 0, congestion?: (p: Point) => number): Generator<void, Point[] | null> {
    const deadline = performance.now() + 2;
    if (![from.x, from.y, to.x, to.y, radius].every(Number.isFinite)
      || radius < 0 || !clear(from, from, radius) || !clear(to, to, radius)) return null;
    const start = row(from.y) * cols + col(from.x), end = row(to.y) * cols + col(to.x);
    if ((start === end || (!congestion && !hasWalls && lowest === highest)) && clear(from, to, radius)) return [from, to];
    const state = spare ?? allocate();
    spare = undefined;
    try {
      return yield* search({ ...from }, { ...to }, start, end, radius, state, deadline, congestion);
    } finally { spare = state; }
  }
  function* search(from: Point, to: Point, start: number, target: number, radius: number, state: Scratch,
    deadline: number, congestion?: (p: Point) => number): Generator<void, Point[] | null> {
    // Two points in the same tile can be separated by a thin fence. Give
    // the destination its own node so the actor may leave and re-enter.
    const end = target === start ? n : target;
    const { seen, dist, prev, known, open } = state;
    if (state.radius !== radius) { state.radius = radius; known.fill(0); open.fill(0); }
    if (++state.generation > 0xffffffff) { state.generation = 1; seen.fill(0); }
    const generation = state.generation;
    const point = (i: number) => i === start ? from : i === end ? to : center(i);
    const heap: Visit[] = [{ id: start, cost: 0, estimate: 0 }];
    seen[start] = generation;
    dist[start] = 0;
    let checks = 0;
    while (heap.length) {
      if (++checks % 32 === 0 && performance.now() >= deadline) {
        yield;
        deadline = performance.now() + 2;
      }
      const { id, cost } = pop(heap);
      if (cost !== dist[id]) continue;
      if (id === end) {
        // Drop only collinear waypoints. Smoothing across bends can cut
        // corners or bypass a cheap stretch of road selected by the search.
        const path = [to];
        for (let i = end; i !== start;) {
          if (++checks % 128 === 0 && performance.now() >= deadline) {
            yield;
            deadline = performance.now() + 2;
          }
          i = prev[i];
          const a = path.at(-2), b = path.at(-1)!, c = point(i);
          if (a && (a.x - b.x) * (b.y - c.y) === (a.y - b.y) * (b.x - c.x)) path.pop();
          path.push(c);
        }
        return path.reverse();
      }
      const x = id % cols, y = Math.floor(id / cols), a = point(id);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || x + dx < 0 || x + dx >= cols || y + dy < 0 || y + dy >= rows) continue;
        const cell = id + dx + dy * cols;
        if (!weights[cell] || (dx && dy && (!weights[id + dx] || !weights[id + dy * cols]))) continue;
        const j = cell === target ? end : cell;
        if (seen[j] === generation && dist[j] <= cost) continue;
        const b = point(j);
        const weight = (weights[id] + weights[cell]) / 2;
        const next = cost + Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2) * weight * (congestion ? 1 + congestion(b) : 1);
        if (seen[j] === generation && dist[j] <= next) continue;
        const direction = 3 * dy + dx;
        const index = direction < 0 ? direction + 4 : direction + 3;
        const bit = 1 << index;
        // Only centre-to-centre edges are cacheable. The exact start and
        // destination can be anywhere inside their respective cells.
        if (id === start || j === end) {
          if (!clear(a, b, radius)) continue;
        } else {
          if (!(known[id] & bit)) {
            const reverse = 1 << (7 - index);
            known[id] |= bit;
            known[j] |= reverse;
            if (clear(a, b, radius)) { open[id] |= bit; open[j] |= reverse; }
          }
          if (!(open[id] & bit)) continue;
        }
        seen[j] = generation;
        dist[j] = next;
        prev[j] = id;
        const estimate = next + lowest * Math.sqrt((to.x - b.x) ** 2 + (to.y - b.y) ** 2);
        push(heap, { id: j, cost: next, estimate });
      }
    }
    return null;
  }
  function findPath(from: Point, to: Point, radius = 0) {
    const work = pathSteps(from, to, radius);
    let step = work.next();
    while (!step.done) step = work.next();
    return step.value;
  }
  // Integrate terrain along an already cleared route. A straight segment
  // may span many differently weighted tiles after waypoint reduction.
  function pathCost(points: readonly Point[]) {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!(Math.min(a.x, b.x, a.y, b.y) >= 0 && Math.max(a.x, b.x) <= width && Math.max(a.y, b.y) <= height))
        return Infinity;
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
      let x = col(a.x), y = row(a.y), t = 0;
      while (t < 1) {
        const tx = dx ? ((dx > 0 ? x + 1 : x) * cellSize - a.x) / dx : Infinity;
        const ty = dy ? ((dy > 0 ? y + 1 : y) * cellSize - a.y) / dy : Infinity;
        const end = Math.min(1, tx, ty);
        if (end > t) {
          const cost = weights[y * cols + x];
          if (!cost) return Infinity;
          total += length * (end - t) * cost;
        }
        if (tx === end) x += Math.sign(dx);
        if (ty === end) y += Math.sign(dy);
        t = end;
      }
    }
    return total;
  }
  const terrain = { width, height, cellSize, weights: weights as ArrayLike<number> };
  function sameTerrain(other: typeof terrain) {
    if (width !== other.width || height !== other.height || cellSize !== other.cellSize) return false;
    for (let i = 0; i < n; i++) if (weights[i] !== other.weights[i]) return false;
    return true;
  }
  return { findPath, pathSteps, clear, pathCost, obstacles: snapshot, terrain, sameTerrain };
}
