import type { Point } from '../renderer/lib/native-effect-scene';
import type { Goal, Leg, TravelOptions } from './route-planner';
import { onScreens } from './route-planner';
import type { MotionControl } from './spatial-travel';

const length = (p: Point) => Math.hypot(p.x, p.y);
const scaled = (v: Point, amount: number) => ({ x: v.x * amount, y: v.y * amount });
const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y });
const unit = (p: Point) => scaled(p, 1 / (length(p) || 1));

// Only free direct trips may bend. Compile one distance timeline through all
// requested feet positions, then use the normal acceleration and gait clock.
export function directPath(control: MotionControl, start: Point, goal: Goal, options: TravelOptions,
  waypoints: readonly Point[], radius: number, entry: Point) {
  const legs: Leg[] = [];
  let from = start;
  for (const target of [...waypoints, goal]) {
    const plan = control.planRoute(from, target, options);
    if (!plan) return;
    if (plan.length) {
      legs.push(plan[0]);
      from = plan[0].to;
    }
  }
  if (!legs.length) return { legs };
  const areas = control.displays?.().map(d => d.workArea) ?? [];
  const speed = length(legs[0].velocity);
  const samples: { point: Point; direction: Point; distance: number; index: number }[] = [];
  const tangent = (i: number) => {
    if (!i) return unit(length(entry) ? entry : legs[0].velocity);
    const axis = unit(legs[i - 1].velocity);
    const sum = i < legs.length ? add(axis, unit(legs[i].velocity)) : axis;
    // At a full reversal the bisector vanishes. Choose a lateral tangent
    // so the curve turns around instead of tracing a cusp at full speed.
    if (length(sum) < 1e-6 || (i === 1 && length(add(axis, unit(entry))) < 1e-6))
      return { x: -axis.y, y: axis.x };
    return unit(sum);
  };
  let distance = 0, last = start;
  for (const [index, leg] of legs.entries()) {
    const lead = Math.min(radius, speed * leg.duration / 3);
    const a = add(leg.from, scaled(tangent(index), lead));
    const b = add(leg.to, scaled(tangent(index + 1), -lead));
    const direction = unit(leg.velocity);
    const bend = [tangent(index), tangent(index + 1)].some(v =>
      Math.abs(v.x - direction.x) > 1e-6 || Math.abs(v.y - direction.y) > 1e-6);
    const count = lead > 0 && bend ? 32 : 1;
    for (let j = 1; j <= count; j++) {
      // Sample more densely at the ends to preserve a short turn into a long leg.
      const t = (1 - Math.cos(Math.PI * j / count)) / 2, u = 1 - t;
      const p = j === count ? leg.to : add(
        add(scaled(leg.from, u ** 3), scaled(a, 3 * t * u * u)),
        add(scaled(b, 3 * t * t * u), scaled(leg.to, t ** 3)));
      const delta = { x: p.x - last.x, y: p.y - last.y };
      const d = length(delta);
      if (!d) continue;
      const direction = unit(delta);
      // The exact same chords are used by playback and the swept-body check.
      if (count > 1 && !onScreens({ ...leg, from: last, to: p, velocity: delta, duration: 1 },
        areas, options.size?.width ?? 0, options.size?.height ?? 0)) return;
      distance += d;
      samples.push({ point: last, direction, distance, index });
      last = p;
    }
  }
  const timeline = { ...legs[0], velocity: scaled(radius ? tangent(0) : samples[0].direction, speed),
    to: last, duration: distance / speed };
  function at(progress: number) {
    const d = progress * distance;
    let lo = 0, hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (d >= samples[mid].distance) lo = mid + 1;
      else hi = mid;
    }
    const { point, direction, index } = samples[lo];
    return { point: add(point, scaled(direction, d - (samples[lo - 1]?.distance ?? 0))), direction, index };
  }
  return { legs, timeline, at, distance };
}
