import type { Point } from '../renderer/lib/native-effect-scene';
import { shapeSweep, validShape, type CollisionShape } from './collision-shape';
import { createGrid, type GridOptions } from './grid-route';

type Options = GridOptions & { crossings?: readonly { shape: CollisionShape; capacity: number }[] };
type Agent = Point & { radius: number; speed: number;
  status: 'idle' | 'planning' | 'moving' | 'queued' | 'arrived' | 'blocked' };
type Trip = { to: Point; path?: Point[]; next: number; best: number; stalled: number; retries: number;
  waitingFor?: Agent; retriedMiss?: boolean };
const tick = 1 / 60;
const turns = [30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180].map(degrees => {
  const radians = degrees * Math.PI / 180;
  return { cos: Math.cos(radians), sin: Math.sin(radians) };
});
const positive = (n: number) => Number.isFinite(n) && n > 0;
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

function makeMap(options: Options, agents: Agent[]) {
  const crossings = (options.crossings ?? []).map(({ shape, capacity }) => {
    if (!validShape(shape) || !Number.isSafeInteger(capacity) || capacity < 1)
      throw RangeError('Invalid crossing');
    const inside = new Set(agents.filter(a => shapeSweep(shape, a, a, a.radius)));
    if (inside.size > capacity) throw RangeError('Crossing already over capacity');
    return { shape: structuredClone(shape), capacity, inside, queue: new Set<Agent>() };
  });
  return { grid: createGrid(options), crossings, cell: options.cellSize ?? 16 };
}

// Frozen for the duration of a search, even if it yields to the next frame.
// Keep occupied cells passable so a line of walkers never seals off a corridor.
function congestion(agents: Agent[], self: Agent, size: number) {
  const counts = new Map<number, number>();
  const stride = Math.ceil(1_000_000 / size) + 3;
  const key = (p: Point) => Math.floor(p.y / size) * stride + Math.floor(p.x / size);
  for (const a of agents) if (a !== self) {
    const center = key(a);
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      const k = center + y * stride + x;
      counts.set(k, Math.min(12, (counts.get(k) ?? 0) + (x || y ? 2 : 8)));
    }
  }
  const scale = 2 * self.radius / size;
  return (p: Point) => (counts.get(key(p)) ?? 0) * scale;
}

export function createCrowd(options: Options) {
  const agents: Agent[] = [];
  const trips = new Map<Agent, Trip>();
  const stats = { searches: 0, cacheHits: 0, replans: 0, neighborChecks: 0 };
  let { grid, crossings, cell } = makeMap(options, agents);
  const routes = new Map<string, Point[]>();
  const pending = new Set<Agent>();
  let job: { agent: Agent; key: string; grid: typeof grid; work: ReturnType<typeof grid.pathSteps> } | undefined;
  let remainder = 0;

  function add({ x, y, radius = 3, speed = 48 }: Point & { radius?: number; speed?: number }) {
    const a: Agent = { x, y, radius, speed, status: 'idle' };
    if (!positive(radius) || !positive(speed) || !grid.clear(a, a, radius)) throw RangeError('Invalid crowd agent');
    const occupied = crossings.filter(c => shapeSweep(c.shape, a, a, radius));
    if (occupied.some(c => c.inside.size >= c.capacity)) throw RangeError('Crossing full');
    for (const c of occupied) c.inside.add(a);
    agents.push(a);
    return a;
  }
  function stop(a: Agent) {
    if (!agents.includes(a)) throw Error('Agent does not belong to this crowd');
    if (job?.agent === a) { job.work.return(null); job = undefined; }
    for (const c of crossings) c.queue.delete(a);
    pending.delete(a);
    trips.delete(a);
    a.status = 'idle';
  }
  function remove(a: Agent) {
    stop(a);
    for (const c of crossings) c.inside.delete(a);
    agents.splice(agents.indexOf(a), 1);
  }
  function plan(a: Agent, to: Point, retries = 0) {
    trips.set(a, { to, next: 1, best: Infinity, stalled: 0, retries });
    a.status = 'planning';
    pending.add(a);
  }
  function moveTo(a: Agent, { x, y }: Point) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw RangeError('Invalid destination');
    stop(a);
    plan(a, { x, y });
  }
  function remainingClear(a: Agent, t: Trip, path: Point[]) {
    let from: Point = a;
    for (let i = t.next; i < path.length; i++) {
      const end = i === path.length - 1 ? t.to : path[i];
      if (!grid.clear(from, end, a.radius)) return false;
      from = end;
    }
    return true;
  }
  function setMap(next: Options) {
    const updated = makeMap(next, agents);
    const sameTerrain = grid.sameTerrain(updated.grid.terrain);
    if (sameTerrain) {
      updated.crossings.forEach((c, i) => {
        const old = crossings[i];
        if (old && JSON.stringify(old.shape) === JSON.stringify(c.shape)) c.queue = old.queue;
      });
    } else {
      job?.work.return(null);
      job = undefined;
    }
    ({ grid, crossings, cell } = updated);
    routes.clear();
    for (const [a, t] of trips) {
      if (sameTerrain && (a.status === 'planning' || a.status !== 'blocked' && t.path && remainingClear(a, t, t.path))) continue;
      for (const c of crossings) c.queue.delete(a);
      stats.replans++;
      plan(a, t.to);
    }
  }
  function clear() {
    job?.work.return(null);
    job = undefined;
    for (const c of crossings) { c.inside.clear(); c.queue.clear(); }
    routes.clear();
    pending.clear();
    trips.clear();
    agents.length = remainder = 0;
    stats.searches = stats.cacheHits = stats.replans = stats.neighborChecks = 0;
  }

  // Serialise searches so even a hundred simultaneous requests share the
  // grid's spare A* buffer. Each agent keeps its own cursor into a shared path.
  function planFrame() {
    const deadline = performance.now() + 2;
    for (const a of pending) {
      const t = trips.get(a)!;
      if (!job) {
        const key = [a.radius, a.x, a.y, t.to.x, t.to.y].map((n, i) => i ? Math.floor(n / cell) : n).join(':');
        const path = !t.retries && routes.get(key);
        // Fences may split one tile. Check both exact connectors before reuse.
        if (path && (path.length === 2 ? grid.clear(a, t.to, a.radius)
          : grid.clear(a, path[1], a.radius) && grid.clear(path.at(-2)!, t.to, a.radius))) {
          t.path = path;
          stats.cacheHits++;
        } else {
          const avoid = t.retries ? congestion(agents, a, Math.max(cell, 2 * a.radius)) : undefined;
          job = { agent: a, key, grid, work: grid.pathSteps({ x: a.x, y: a.y }, t.to, a.radius, avoid) };
          stats.searches++;
        }
      }
      if (job) {
        const result = job.work.next();
        if (!result.done) return;
        // As in local travel, let a sliced search finish amid unrelated
        // changes. Recheck a stale miss once in case a gate opened.
        if (job.grid !== grid && (result.value ? !remainingClear(a, t, result.value) : !t.retriedMiss)) {
          t.retriedMiss = !result.value;
          stats.replans++;
          job = undefined;
          return;
        }
        t.path = result.value ?? undefined;
        if (t.path && !t.retries) {
          if (routes.size >= 256) routes.delete(routes.keys().next().value!);
          routes.set(job.key, t.path);
        }
        job = undefined;
      }
      pending.delete(a);
      a.status = t.path ? 'moving' : 'blocked';
      if (performance.now() >= deadline) return;
    }
  }

  // Reserve only when entering. Hold the queue back far enough for an
  // oncoming agent to exit. No permit survives leaving the shape.
  function pass(a: Agent, p: Point, goal: Point) {
    for (const c of crossings) {
      if (c.inside.has(a)) continue;
      if (!shapeSweep(c.shape, a, p, a.radius * 3)
        || (!shapeSweep(c.shape, a, p, a.radius) && !shapeSweep(c.shape, p, goal, a.radius))) {
        c.queue.delete(a);
        continue;
      }
      c.queue.add(a);
      let slots = c.capacity - c.inside.size;
      for (const waiting of c.queue) {
        if (slots-- <= 0) return false;
        if (waiting === a) break;
      }
    }
    for (const c of crossings) {
      if (shapeSweep(c.shape, p, p, a.radius)) { c.inside.add(a); c.queue.delete(a); }
      else c.inside.delete(a);
    }
    return true;
  }

  // Sweep against neighbors too. A tangent step away from a touching
  // neighbor is allowed, as is separating a pair spawned on the same spot.
  function free(a: Agent, p: Point, neighbors: Agent[]) {
    for (const b of neighbors) {
      if ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y) <= 0) continue;
      if (shapeSweep({ type: 'circle', x: b.x, y: b.y, radius: b.radius }, a, p, a.radius)) return false;
    }
    return grid.clear(a, p, a.radius);
  }
  function advance(a: Agent, t: Trip, neighbors: Agent[]) {
    const path = t.path!;
    // Let neighbors round a bend side by side instead of forcing them
    // through the same cell center. Never cut across a wall.
    if (t.next < path.length - 1 && distance(a, path[t.next]) < Math.min(cell / 2, 3 * a.radius)) {
      const after = t.next + 1 === path.length - 1 ? t.to : path[t.next + 1];
      if (grid.clear(a, after, a.radius)) {
        t.next++;
        t.best = Infinity;
      }
    }
    const goal = t.next === path.length - 1 ? t.to : path[t.next];
    const d = distance(a, goal), stride = Math.min(d, a.speed * tick);
    const scale = d ? stride / d : 0;
    const dx = (goal.x - a.x) * scale, dy = (goal.y - a.y) * scale;
    let p: Point | undefined = d === stride ? goal : { x: a.x + dx, y: a.y + dy };
    a.status = 'moving';
    t.waitingFor = undefined;
    if (!free(a, p, neighbors)) {
      // Wait behind a queue heading the same way. Leave opposing travelers
      // free to steer out and do not spend retries on an orderly wait.
      const line = neighbors.find(b => {
        if (b.status !== 'queued' || (b.x - a.x) * dx + (b.y - a.y) * dy <= 0) return false;
        const { to, waitingFor } = trips.get(b)!;
        return (to.x - b.x) * dx + (to.y - b.y) * dy > 0 && crossings.some(c => c.queue.has(waitingFor ?? b));
      });
      if (line && !crossings.some(c => c.queue.has(a) || c.inside.has(a))) {
        t.waitingFor = trips.get(line)!.waitingFor ?? line;
        a.status = 'queued';
        return;
      }
      p = undefined;
      // Both directions prefer their own right in head-on encounters.
      for (const { cos, sin } of turns) {
        if (cos < 0 && t.stalled < .1) break;
        const q = { x: a.x + dx * cos - dy * sin, y: a.y + dx * sin + dy * cos };
        if (free(a, q, neighbors)) { p = q; break; }
      }
    }
    if (p) {
      if (!pass(a, p, goal)) { a.status = 'queued'; return; }
      a.x = p.x;
      a.y = p.y;
      if (p === goal) {
        if (++t.next === path.length) {
          a.status = 'arrived';
          trips.delete(a);
          for (const c of crossings) c.queue.delete(a);
        }
        t.best = Infinity;
        t.stalled = 0;
        return;
      }
    }
    const left = distance(a, goal);
    if (left < t.best - stride * .25) { t.best = left; t.stalled = 0; }
    else if ((t.stalled += tick) > .6) {
      for (const c of crossings) c.queue.delete(a);
      if (t.retries >= 3) a.status = 'blocked';
      else { stats.replans++; plan(a, t.to, t.retries + 1); }
    }
  }

  function simulate() {
    // Buckets use positions at tick start. Include two strides in the
    // search radius because an earlier neighbor may have moved already.
    let reach = 0;
    for (const a of agents) reach = Math.max(reach, a.radius + a.speed * tick);
    const size = reach * 2, stride = Math.ceil(1_000_000 / size) + 2;
    const key = (p: Point) => Math.floor(p.y / size) * stride + Math.floor(p.x / size);
    const buckets = new Map<number, Agent[]>();
    for (const a of agents) {
      const k = key(a);
      let bucket = buckets.get(k);
      if (!bucket) buckets.set(k, bucket = []);
      bucket.push(a);
    }
    const neighbors: Agent[] = [];
    for (const a of agents) if (a.status === 'moving' || a.status === 'queued') {
      const k = key(a);
      neighbors.length = 0;
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        const bucket = buckets.get(k + y * stride + x);
        if (bucket) for (const b of bucket) if (b !== a) neighbors.push(b);
      }
      stats.neighborChecks += neighbors.length;
      advance(a, trips.get(a)!, neighbors);
    }
  }
  function step(dt: number) {
    if (!Number.isFinite(dt) || dt < 0) throw RangeError('Invalid time step');
    stats.neighborChecks = 0;
    remainder += Math.min(dt, .1);
    if (pending.size && dt) planFrame();
    while (remainder + 1e-10 >= tick) {
      remainder -= tick;
      if (trips.size) simulate();
    }
  }
  return { add, moveTo, stop, remove, step, clear, setMap, agents, stats };
}
