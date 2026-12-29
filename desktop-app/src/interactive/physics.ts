import type { Point } from '../renderer/lib/native-effect-scene';
import type { Box } from './spatial';
import { validShape, shapeBounds, type CollisionShape } from './collision-shape';
import { createParticleSystem, tick } from './link-network';

type Options = { gravity?: Point; damping?: number; iterations?: number };
type BodyOptions = {
  type?: 'dynamic' | 'static' | 'kinematic'; mass?: number; velocity?: Point;
  angle?: number; spin?: number; friction?: number; restitution?: number;
};
type Body = Point & Required<BodyOptions> & { sleeping: boolean };
type Contact = { a: Body; b: Body; point: Point; normal: Point; impulse: number };
type Part = { points: Point[]; radius: number };
type Collider = {
  body: Body; shape: (body: Body) => CollisionShape; bounds: Box; parts: Part[]; inertia: number;
  weight: number; rotation: number; quiet: number; angle: number;
};

const valid = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);
const cross = (at: Point, center: Point, direction: Point) =>
  (at.x - center.x) * direction.y - (at.y - center.y) * direction.x;
const corners = ({ x, y, width: w, height: h }: Box) =>
  [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

// Keep a private local outline. Rotated boxes publish as polygons so the
// controller can pass the actual footprint to space or world unchanged.
function outline(s: CollisionShape, center: Point, bounds: Box): (body: Body) => CollisionShape {
  if (s.type === 'circle') {
    const radius = s.radius;
    return ({ x, y }) => ({ type: 'circle', x, y, radius });
  }
  const rect = s.type === 'rect';
  const points = (rect ? corners(s) : s.points).map(p => ({ x: p.x - center.x, y: p.y - center.y }));
  if (s.type === 'polygon') {
    let sign = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      for (const p of points) {
        const side = Math.sign(cross(b, a, { x: p.x - a.x, y: p.y - a.y }));
        if (sign && side && side !== sign) throw new RangeError('Physics polygons must be convex');
        sign ||= side;
      }
    }
  }
  const width = s.type === 'polyline' ? s.width : 0;
  return ({ x, y, angle }) => {
    if (rect && !angle) return { type: 'rect', ...bounds, x: x - bounds.width / 2, y: y - bounds.height / 2 };
    const c = Math.cos(angle), d = Math.sin(angle);
    const rotated = points.map(p => ({ x: x + c * p.x - d * p.y, y: y + d * p.x + c * p.y }));
    return width ? { type: 'polyline', points: rotated, width } : { type: 'polygon', points: rotated };
  };
}

function parts(s: CollisionShape): Part[] {
  if (s.type === 'circle') return [{ points: [s], radius: s.radius }];
  if (s.type === 'polyline') return s.points.slice(1).map((p, i) => ({ points: [s.points[i], p], radius: s.width / 2 }));
  return [{ points: s.type === 'rect' ? corners(s) : s.points, radius: 0 }];
}

function span(p: Part, x: number, y: number) {
  let lo = Infinity, hi = -Infinity;
  for (const v of p.points) {
    const projection = x * v.x + y * v.y;
    lo = Math.min(lo, projection);
    hi = Math.max(hi, projection);
  }
  return { lo: lo - p.radius, hi: hi + p.radius };
}

// Separating axes of the two convex cores, plus axes through round caps.
// Keep the least translation and clip the two touching features along it.
function manifold(a: Part, b: Part) {
  let depth = Infinity, nx = 0, ny = 0, plane = 0;
  function separated(x: number, y: number) {
    const length = Math.hypot(x, y);
    if (!length) return false;
    x /= length;
    y /= length;
    const left = span(a, x, y), right = span(b, x, y);
    const forward = left.hi - right.lo, reverse = right.hi - left.lo;
    if (Math.min(forward, reverse) < -1e-7) return true;
    if (Math.min(forward, reverse) < depth) {
      depth = Math.min(forward, reverse);
      const sign = forward <= reverse ? 1 : -1;
      nx = sign * x;
      ny = sign * y;
      plane = (sign > 0 ? left.hi : -left.lo) - depth / 2;
    }
    return false;
  }
  for (const { points } of [a, b]) for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    if (separated(q.y - p.y, p.x - q.x)) return;
  }
  if (a.radius || b.radius) for (const p of a.points) for (const q of b.points)
    if (separated(q.x - p.x, q.y - p.y)) return;
  if (depth === Infinity && separated(1, 0)) return;
  function feature(p: Part, sign: number) {
    let lo = Infinity, hi = -Infinity;
    for (const v of p.points) {
      // Subpixel tilt still supports both corners of a box. A single corner
      // at rest would produce a new torque on every gravity tick.
      if (Math.abs(nx * v.x + ny * v.y - plane + sign * (p.radius - depth / 2)) > .2) continue;
      const t = nx * v.y - ny * v.x;
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
    }
    return { lo, hi };
  }
  const f = feature(a, 1), g = feature(b, -1);
  const lo = Math.max(f.lo, g.lo), hi = Math.min(f.hi, g.hi);
  const at = (t: number) => ({ x: nx * plane - ny * t, y: ny * plane + nx * t });
  const point = at((lo + hi) / 2);
  return { normal: { x: nx, y: ny }, depth, point, points: hi - lo > .01 ? [at(lo), at(hi)] : [point] };
}

function push(c: Collider, at: Point, direction: Point, amount: number) {
  const b = c.body;
  b.velocity.x += direction.x * amount * c.weight;
  b.velocity.y += direction.y * amount * c.weight;
  b.spin += cross(at, b, direction) * amount * c.rotation;
}

// Relative speed at the contact includes each wheel's rim velocity. Accumulate
// impulses over the solver passes so friction cannot exceed the normal load.
function constraint(a: Collider, b: Collider, at: Point, contact: Contact, threshold: number) {
  const n = contact.normal, t = { x: -n.y, y: n.x };
  const mass = (d: Point) => a.weight + b.weight + cross(at, a.body, d) ** 2 * a.rotation + cross(at, b.body, d) ** 2 * b.rotation;
  const speed = (d: Point) => (b.body.velocity.x - a.body.velocity.x) * d.x + (b.body.velocity.y - a.body.velocity.y) * d.y
    + cross(at, b.body, d) * b.body.spin - cross(at, a.body, d) * a.body.spin;
  const normalMass = mass(n), tangentMass = mass(t), initial = speed(n);
  const bounce = initial < -threshold ? -initial * Math.max(a.body.restitution, b.body.restitution) : 0;
  const friction = Math.sqrt(a.body.friction * b.body.friction);
  let normal = 0, tangent = 0;
  return () => {
    const next = Math.max(0, normal + (bounce - speed(n)) / normalMass);
    push(a, at, n, normal - next);
    push(b, at, n, next - normal);
    contact.impulse += next - normal;
    normal = next;
    const limit = normal * friction;
    const slide = Math.max(-limit, Math.min(limit, tangent - speed(t) / tangentMass));
    push(a, at, t, tangent - slide);
    push(b, at, t, slide - tangent);
    tangent = slide;
  };
}

function validate(b: Body) {
  if (!['dynamic', 'static', 'kinematic'].includes(b.type) || !valid(b) || !valid(b.velocity)
    || ![b.angle, b.spin, b.friction, b.restitution, b.mass].every(Number.isFinite)
    || b.friction < 0 || b.restitution < 0 || b.restitution > 1 || b.mass <= 0)
    throw new RangeError('Invalid physics body');
}

export function createPhysics({ gravity = { x: 0, y: 980 }, damping = 0, iterations = 8 }: Options = {}) {
  const { network, state, remove, advance } = createParticleSystem({ gravity, damping, iterations });
  const drag = Math.exp(-damping * tick);
  const bodies: Body[] = [];
  const colliders = new Map<Point, Collider>();
  let idle = false, gx = gravity.x, gy = gravity.y;
  const wake = (c: Collider) => { c.quiet = 0; c.body.sleeping = false; };
  function body(shape: CollisionShape, { type = 'dynamic', velocity = { x: 0, y: 0 }, mass = 1,
    angle = 0, spin = 0, friction = .5, restitution = 0 }: BodyOptions = {}) {
    if (!validShape(shape)) throw new RangeError('Invalid physics shape');
    const bounds = shapeBounds(shape), { x, y, width, height } = bounds;
    const init = { x: x + width / 2, y: y + height / 2, mass, type, velocity: { ...velocity },
      angle, spin, friction, restitution, sleeping: false };
    validate(init);
    const inertia = shape.type === 'circle' ? shape.radius ** 2 / 2 : (width ** 2 + height ** 2) / 12;
    if (!inertia) throw new RangeError('Invalid physics size');
    const read = outline(shape, init, bounds);
    const b = Object.assign(network.point(init, mass), init);
    colliders.set(b, { body: b, shape: read, inertia, bounds, parts: [], weight: 0, rotation: 0, quiet: 0, angle });
    idle = false;
    bodies.push(b);
    return b;
  }
  function shape(b: Body) {
    const c = colliders.get(b);
    if (!c) throw new Error('Body does not belong to this simulation');
    return c.shape(b);
  }
  function impulse(p: Parameters<typeof network.impulse>[0], momentum: Point, at: Point = p) {
    const c = colliders.get(p);
    if (!c) return network.impulse(p, momentum);
    if (!valid(at) || !valid(momentum)) throw new RangeError('Invalid impulse');
    const s = state(p);
    if (c.body.type !== 'dynamic' || (s.pin && s.held)) return;
    wake(c);
    c.body.velocity.x += momentum.x / p.mass;
    c.body.velocity.y += momentum.y / p.mass;
    c.body.spin += cross(at, p, momentum) / (p.mass * c.inertia);
  }
  function before() {
    // A settled scene still consumes the fixed-step clock. Any moved support,
    // edited velocity, new link or external impulse resumes the whole scene.
    if (idle && gravity.x === gx && gravity.y === gy && !network.links.length && network.points.length === bodies.length
      && bodies.every(b => {
        const { previous, pin, held } = state(b);
        return !pin && held === (b.type !== 'dynamic') && !b.spin && !b.velocity.x && !b.velocity.y
          && previous.x === b.x && previous.y === b.y
          && colliders.get(b)!.angle === b.angle;
      })) return false;
    gx = gravity.x;
    gy = gravity.y;
    for (const c of colliders.values()) {
      const b = c.body, s = state(b);
      s.held = b.type !== 'dynamic' || (!!s.pin && s.held);
      c.weight = s.held ? 0 : 1 / b.mass;
      c.rotation = c.weight / c.inertia;
      if (!s.held) {
        s.previous.x = b.x - b.velocity.x * tick;
        s.previous.y = b.y - b.velocity.y * tick;
        b.spin *= drag;
      } else if (b.type === 'kinematic') {
        b.x += b.velocity.x * tick;
        b.y += b.velocity.y * tick;
      } else {
        b.velocity.x = b.velocity.y = b.spin = 0;
      }
      b.angle += b.spin * tick;
    }
    return true;
  }
  function step(dt: number) {
    for (const b of bodies) validate(b);
    if (!valid(gravity)) throw new RangeError('Invalid gravity');
    const contacts = new Map<Collider, Map<Collider, Contact>>();
    const threshold = 2 * tick * Math.hypot(gravity.x, gravity.y);
    function after() {
      const sorted = Array.from(colliders.values());
      for (const c of sorted) {
        const b = c.body, { previous } = state(b);
        if (c.weight) {
          b.velocity.x = (b.x - previous.x) / tick;
          b.velocity.y = (b.y - previous.y) / tick;
        }
        const s = c.shape(b);
        c.bounds = shapeBounds(s);
        c.parts = parts(s);
      }
      sorted.sort((a, b) => a.bounds.x - b.bounds.x);
      const solve: Array<() => void> = [];
      const active: Contact[] = [];
      for (let i = 0; i < sorted.length; i++) {
        const a = sorted[i], r = a.bounds;
        for (let j = i + 1; j < sorted.length; j++) {
          const b = sorted[j], s = b.bounds, total = a.weight + b.weight;
          if (s.x > r.x + r.width + 1e-7) break;
          if (!total || s.y > r.y + r.height + 1e-7 || r.y > s.y + s.height + 1e-7) continue;
          let best: ReturnType<typeof manifold>;
          for (const p of a.parts) for (const q of b.parts) {
            const hit = manifold(p, q);
            if (hit && (!best || hit.depth > best.depth)) best = hit;
          }
          if (!best) continue;
          const { normal, point, depth, points } = best;
          const correction = Math.max(depth, 0) / total;
          a.body.x -= normal.x * correction * a.weight;
          a.body.y -= normal.y * correction * a.weight;
          b.body.x += normal.x * correction * b.weight;
          b.body.y += normal.y * correction * b.weight;
          const contact = { a: a.body, b: b.body, normal, point, impulse: 0 };
          active.push(contact);
          for (const at of points) solve.push(constraint(a, b, at, contact, threshold));
        }
      }
      for (let i = 0; i < iterations; i++) for (const apply of solve) apply();
      for (const hit of active) {
        const a = colliders.get(hit.a)!, b = colliders.get(hit.b)!;
        const previous = contacts.get(a)?.get(b) ?? contacts.get(b)?.get(a);
        if (previous) {
          if (hit.impulse > previous.impulse) Object.assign(previous, hit);
        } else {
          if (!contacts.has(a)) contacts.set(a, new Map());
          contacts.get(a)!.set(b, hit);
        }
      }
      idle = true;
      for (const c of sorted) {
        const b = c.body;
        if (!c.weight || Math.hypot(b.velocity.x, b.velocity.y) > .5 || Math.abs(b.spin) > .02) wake(c);
        else if ((c.quiet += tick) >= .4) {
          b.sleeping = true;
          b.velocity.x = b.velocity.y = b.spin = 0;
        }
        if (b.type === 'dynamic' && !b.sleeping) idle = false;
        const { previous } = state(b);
        previous.x = b.x;
        previous.y = b.y;
        c.angle = b.angle;
      }
    }
    const broken = advance(dt, before, after);
    return { contacts: Array.from(contacts.values()).flatMap(map => [...map.values()]), broken };
  }
  return {
    ...network, bodies, body, shape, impulse, step,
    remove(p: Parameters<typeof remove>[0]) {
      remove(p);
      idle = false;
      if (colliders.delete(p)) bodies.splice(bodies.indexOf(p as Body), 1);
    },
    clear() { network.clear(); bodies.length = 0; colliders.clear(); idle = false; },
  };
}
