import type { Point } from '../renderer/lib/native-effect-scene';
import type { Leg } from './route-planner';

export const journey = Symbol('journey');

export type MotionFrame = {
  speed: number; velocity: Point; gait: string; phase: number; type: Leg['type'] | 'idle';
};
export type MotionOptions = {
  acceleration?: number; braking?: number; inertia?: number;
  curve?: (t: number) => number;
  gaits?: Record<string, number>; strideLength?: number;
  onMotion?: (frame: MotionFrame) => void;
};

// Integrate a piecewise-linear speed ramp once per journey. Time sampling
// then follows the same path even when frames are dropped or dt varies.
function ramp(curve?: MotionOptions['curve']) {
  if (!curve) return { mean: .5, at: (t: number) => ({ speed: t, area: t * t / 2 }) };
  const n = 64, speeds: number[] = [], areas = [0];
  for (let i = 0; i <= n; i++) {
    const v = curve(i / n);
    if (!Number.isFinite(v) || (i === 0 && v !== 0) || (i === n && Math.abs(1 - v) > 1e-8) || v < speeds[i - 1] || v > 1)
      throw new RangeError('curve must rise monotonically from 0 to 1');
    speeds.push(v);
    if (i) areas.push(areas[i - 1] + (v + speeds[i - 1]) / (2 * n));
  }
  return { mean: areas[n], at(t: number) {
    const i = Math.min(n - 1, Math.floor(t * n)), u = t * n - i;
    const speed = speeds[i] + u * (speeds[i + 1] - speeds[i]);
    return { speed, area: areas[i] + (speeds[i] + speed) * u / (2 * n) };
  } };
}

export function speedProfile(options: MotionOptions) {
  const { acceleration = options.braking ?? 900, braking = acceleration, inertia = 1 } = options;
  if (![acceleration, braking].every(v => Number.isFinite(v) && v > 0) || !(inertia >= 0 && inertia <= 1))
    throw new RangeError('Expected positive acceleration and braking, inertia in [0, 1]');
  const shape = ramp(options.curve);
  return (leg: Leg, next: Leg | undefined, previous: Point) => {
    const v = leg.velocity, limit = Math.hypot(v.x, v.y), distance = limit * leg.duration;
    const project = (p: Point) => Math.min(limit, Math.max(0, (v.x * p.x + v.y * p.y) / limit));
    let entry = project(previous), exit = next ? inertia * project(next.velocity) : 0;
    // Unreachable boundary speeds on a short ledge must not overshoot.
    const reachable = (base: number, rate: number) =>
      base + 2 * rate * distance / (base + Math.sqrt(base ** 2 + 4 * shape.mean * rate * distance));
    if (entry > exit) entry = Math.min(entry, reachable(exit, braking));
    else exit = Math.min(exit, reachable(entry, acceleration));
    const length = (base: number, rate: number, peak: number) =>
      (base + shape.mean * (peak - base)) * (peak - base) / rate;
    const needed = (peak: number) => length(entry, acceleration, peak) + length(exit, braking, peak);
    let peak = limit;
    if (needed(limit) > distance) {
      // The shortest trips have no cruise section.
      let lo = Math.max(entry, exit), hi = limit;
      for (let i = 0; i < 32; i++) {
        const mid = (lo + hi) / 2;
        if (needed(mid) > distance) hi = mid;
        else lo = mid;
      }
      peak = lo;
    }
    const up = (peak - entry) / acceleration, down = (peak - exit) / braking;
    const duration = up + down + Math.max(0, distance - needed(peak)) / peak;
    if (!Number.isFinite(duration) || duration <= 0) throw new RangeError('Invalid motion duration');
    return { duration, exit, distance, at(t: number) {
      const reverse = t > duration - down;
      const base = reverse ? exit : entry, time = reverse ? duration - t : t, span = reverse ? down : up;
      if (time >= span) return { progress: (length(entry, acceleration, peak) + (t - up) * peak) / distance, speed: peak };
      const part = shape.at(time / span);
      const dx = base * time + (peak - base) * span * part.area;
      return { progress: reverse ? 1 - dx / distance : dx / distance, speed: base + (peak - base) * part.speed };
    } };
  };
}

export function motionReporter({ onMotion, gaits, strideLength = 80 }: MotionOptions, stride = { phase: 0 }) {
  if (!onMotion) return;
  const levels = Object.entries(gaits ?? {}).sort((a, b) => b[1] - a[1]);
  if (!(Number.isFinite(strideLength) && strideLength > 0) || levels.some(([, v]) => !Number.isFinite(v) || v < 0))
    throw new RangeError('Expected positive strideLength and nonnegative gait thresholds');
  return (velocity: Point, type: MotionFrame['type'], distance: number) => {
    const speed = Math.hypot(velocity.x, velocity.y);
    const gait = levels.find(([, threshold]) => speed >= threshold)?.[0] ?? (speed ? 'move' : 'idle');
    stride.phase = (stride.phase + distance / strideLength) % 1;
    onMotion({ velocity: { ...velocity }, speed, gait, phase: stride.phase, type });
  };
}
