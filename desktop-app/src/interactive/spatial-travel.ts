import type { Point } from '../renderer/lib/native-effect-scene';
import type { Goal, Leg, TravelOptions } from './route-planner';
import { positionAt } from './trajectory';

export type Travel = TravelOptions & {
  signal?: AbortSignal;
  onStep?: (leg: Leg) => void;
};
export type TravelResult = 'arrived' | 'unreachable' | 'cancelled' | 'unavailable';
export type MotionControl = {
  planRoute(from: Point, to: Goal, options: TravelOptions): Leg[] | undefined;
  animate(step: (dt: number, reduced: boolean) => void): () => void;
};

// Runs only on the owning controller's existing frame clock. A callback can
// interrupt a route (including from onStep) without scheduling another frame.
export function travel(control: MotionControl, start: Point, goal: Goal, options: Travel,
  move: (feet: Point, arrived: boolean) => void, finish: (result: TravelResult, error?: unknown) => void) {
  let here = start, elapsed = 0, count = 0, done = false;
  let route: Leg[] = [];
  let stop: (() => void) | undefined;
  function end(result: TravelResult, error?: unknown) {
    if (done) return;
    done = true;
    stop?.();
    options.signal?.removeEventListener('abort', cancel);
    if (result === 'arrived') move(here, true);
    finish(result, error);
  }
  function cancel() { end('cancelled'); }
  function tick(dt: number, reduced: boolean) {
    while (!done) {
      if (!route.length) {
        const plan = control.planRoute(here, goal, options);
        if (!plan || ++count > 64) return end('unreachable');
        if (!plan.length) return end('arrived');
        route = plan;
        if (reduced) {
          here = plan.at(-1)!.to;
          return end('arrived');
        }
        options.onStep?.(route[0]);
        if (done) return;
      }
      const leg = route[0];
      elapsed += dt;
      if (!reduced && elapsed < leg.duration) {
        move(positionAt(leg.from, leg, elapsed), false);
        return;
      }
      here = leg.to;
      move(here, false);
      dt = Math.max(0, elapsed - leg.duration);
      elapsed = 0;
      route.shift();
      // Reacquire moving goals and supports after landing, not in mid-air.
      if (route[0]?.type === 'wallJump') options.onStep?.(route[0]);
      else route = [];
    }
  }
  if (options.signal?.aborted) cancel();
  else {
    options.signal?.addEventListener('abort', cancel, { once: true });
    stop = control.animate((dt, reduced) => {
      // An extension callback must not take down the shared frame loop.
      try { tick(dt, reduced); } catch (error) { end('cancelled', error); }
    });
  }
  return cancel;
}
