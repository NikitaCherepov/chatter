import type { Point } from '../renderer/lib/native-effect-scene';

type Pin = Point | { readonly current: Point | null };
type Particle = Point & { mass: number };
type State = { previous: Point; rest?: Point; pin?: Pin; held: boolean };
type LinkOptions = { length?: number; stiffness?: number; breakRatio?: number };
type Link = Required<LinkOptions> & { a: Particle; b: Particle; broken: boolean };
type Options = { gravity?: Point; damping?: number; iterations?: number; shapeMemory?: number };
export const tick = 1 / 120;
const read = (pin: Pin) => 'current' in pin ? pin.current : pin;
const valid = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);
const positive = (n: number) => Number.isFinite(n) && n > 0;

// A controller owns the simulation. No timers, DOM nodes or per-display state.
// Only positions and link indices need to cross a projection boundary.
export function createNetwork(options: Options = {}) {
  return createParticleSystem(options).network;
}

// Rigid bodies and rope nodes share positions, pins, masses and the same
// fixed-step constraint solver. Keep integration hooks off the public network.
export function createParticleSystem({ gravity = { x: 0, y: 980 }, damping = 2, iterations = 8, shapeMemory = 0 }: Options) {
  if (!valid(gravity) || !Number.isFinite(damping) || damping < 0 ||
    !Number.isFinite(shapeMemory) || shapeMemory < 0 || shapeMemory > 1 ||
    !Number.isInteger(iterations) || iterations < 1 || iterations > 64) throw new RangeError('Invalid network options');
  const points: Particle[] = [], links: Link[] = [];
  const states = new Map<Particle, State>();
  const drag = Math.exp(-damping * tick);
  let remainder = 0;
  function state(p: Particle) {
    const s = states.get(p);
    if (!s) throw new Error('Point does not belong to this network');
    return s;
  }
  function point(at: Point, mass = 1) {
    if (!valid(at) || !positive(mass)) throw new RangeError('Invalid point or mass');
    const p = { x: at.x, y: at.y, mass };
    points.push(p);
    states.set(p, { previous: { x: p.x, y: p.y }, held: false, rest: shapeMemory ? { x: p.x, y: p.y } : undefined });
    return p;
  }
  function follow(p: Particle, s: State) {
    const at = s.pin && read(s.pin);
    s.held = !!at && valid(at);
    if (at && s.held) {
      p.x = s.previous.x = at.x;
      p.y = s.previous.y = at.y;
    }
  }
  function bind(p: Particle, source: Pin | null) {
    const s = state(p);
    s.pin = source ?? undefined;
    follow(p, s);
  }
  function pin(source: Pin) {
    const at = read(source);
    if (!at) throw new Error('Pin unavailable. Use point() and bind() for an initial fallback position.');
    const p = point(at);
    bind(p, source);
    return p;
  }
  function impulse(p: Particle, impulse: Point) {
    const s = state(p);
    if (!valid(impulse)) throw new RangeError('Invalid impulse');
    if (s.held) return;
    s.previous.x -= impulse.x * tick / p.mass;
    s.previous.y -= impulse.y * tick / p.mass;
  }
  function checkLink(a: Particle, b: Particle, { length = Math.hypot(b.x - a.x, b.y - a.y),
    stiffness = 1, breakRatio = Infinity }: LinkOptions = {}) {
    state(a);
    state(b);
    if (a === b || !positive(length) || !positive(stiffness) || stiffness > 1 || !(breakRatio >= 1))
      throw new RangeError('Invalid link');
    return { length, stiffness, breakRatio };
  }
  function link(a: Particle, b: Particle, options?: LinkOptions) {
    const wire = { a, b, ...checkLink(a, b, options), broken: false };
    links.push(wire);
    return wire;
  }
  function rope(a: Particle, b: Particle, { segments = 12, length = Math.hypot(b.x - a.x, b.y - a.y),
    ...options }: LinkOptions & { segments?: number } = {}) {
    if (!Number.isInteger(segments) || segments < 1 || segments > 4096)
      throw new RangeError('Invalid rope');
    const wire = checkLink(a, b, { ...options, length: length / segments });
    const chain = [a];
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const next = i === segments ? b : point({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      links.push({ a: chain[i - 1], b: next, ...wire, broken: false });
      chain.push(next);
    }
    return chain;
  }
  function advance(dt: number, before?: () => boolean, after?: () => void) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid time step');
    const broken: Link[] = [];
    // Sample moving supports once per frame. A temporarily missing pin falls
    // freely until the same attachment becomes available again.
    for (const [p, s] of states) {
      if (!positive(p.mass)) throw new RangeError('Mass must be positive');
      if (s.pin) follow(p, s);
    }
    remainder += Math.min(dt, .1);
    while (remainder + 1e-10 >= tick) {
      remainder -= tick;
      if (before && !before()) continue;
      for (const [p, { held, previous, rest }] of states) {
        if (held) continue;
        const x = p.x, y = p.y;
        p.x += (x - previous.x) * drag + gravity.x * tick * tick;
        p.y += (y - previous.y) * drag + gravity.y * tick * tick;
        // A spring to the rest pose, once per fixed tick regardless of solver iterations.
        if (rest) {
          p.x += (rest.x - x) * shapeMemory;
          p.y += (rest.y - y) * shapeMemory;
        }
        previous.x = x;
        previous.y = y;
      }
      for (let i = 0; i < iterations; i++) for (const wire of links) {
        if (wire.broken) continue;
        const { a, b, length, stiffness, breakRatio } = wire;
        const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy);
        if (distance > length * breakRatio) {
          wire.broken = true;
          broken.push(wire);
          continue;
        }
        const wa = states.get(a)!.held ? 0 : 1 / a.mass;
        const wb = states.get(b)!.held ? 0 : 1 / b.mass;
        if (!(wa + wb)) continue;
        const correction = (distance - length) * stiffness / (wa + wb);
        const x = (distance ? dx / distance : 1) * correction, y = (distance ? dy / distance : 0) * correction;
        a.x += wa * x;
        a.y += wa * y;
        b.x -= wb * x;
        b.y -= wb * y;
      }
      after?.();
    }
    return broken;
  }
  function remove(p: Particle) {
    state(p);
    for (let i = links.length - 1; i >= 0; i--) {
      if (links[i].a === p || links[i].b === p) links.splice(i, 1);
    }
    points.splice(points.indexOf(p), 1);
    states.delete(p);
  }
  function clear() { points.length = links.length = remainder = 0; states.clear(); }
  const network = { point, pin, bind, impulse, link, rope, step: (dt: number) => advance(dt), clear, points, links };
  return { network, state, remove, advance };
}
