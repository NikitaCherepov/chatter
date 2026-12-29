import type { Point } from '../renderer/lib/native-effect-scene';
import type { Box } from './spatial';
import { routeSteps, type RouteBatch, type TravelOptions, type Leg } from './route-planner';
import type { SurfaceSearch } from './surface-search';
import { travel, type MotionControl, type Travel, type TravelResult } from './spatial-travel';
import { localGrid, type localMap, type localTrips } from './local-space';

type Stop = {
  space: Pick<ReturnType<typeof localMap>['api'], 'toWorld' | typeof localGrid> & { readonly viewport?: Box;
    travelTo: ReturnType<typeof localTrips>['travelTo'] };
  view?: Box | (() => Box | undefined);
  point: Point;
  exits: readonly Point[];
};
type Place = Point | Stop;
type Options = TravelOptions & { signal?: AbortSignal; localSpeed?: number; radius?: number };
type Phase = 'departure' | 'desktop' | 'arrival';
type Playback = Options & Omit<Travel, 'waypoints' | 'turnRadius'> & {
  onMove(point: Point, phase: Phase, local?: Point): void;
};
type Passage = { path: Point[]; door: Point; cost: number };
type Plan = { departure: Point[]; route: Leg[]; arrival: Point[]; cost: number };

function project(place: Place, door: Point) {
  if (!('space' in place)) return place;
  const view = typeof place.view === 'function' ? place.view() : place.view ?? place.space.viewport;
  return view && place.space.toWorld(door, view);
}

// Search each local door once, even when comparing many pairs. Keep all
// coordinates local until the handoff so moving the card cannot drag the goal.
function* doors(place: Place, leaving: boolean, options: Options, pause: () => boolean) {
  if (!('space' in place)) return [{ door: place, path: [], cost: 0 }];
  const speed = options.localSpeed ?? options.speed ?? 300;
  if (!Number.isFinite(speed) || speed <= 0) throw RangeError('Expected positive localSpeed');
  const grid = place.space[localGrid]();
  const result: Passage[] = [];
  if (grid) for (const door of place.exits) {
    if (pause()) yield;
    const start = leaving ? place.point : door, goal = leaving ? door : place.point;
    const path = yield* grid.pathSteps(start, goal, options.radius);
    if (path) result.push({ door, path, cost: grid.pathCost(path) / speed });
  }
  return result;
}

export function journeys(space: SurfaceSearch, control: MotionControl, nextFrame: (signal?: AbortSignal) => Promise<void>) {
  function* search(from: Place, to: Place, options: Options, pause: () => boolean) {
    const starts = yield* doors(from, true, options, pause);
    if (!starts.length) return;
    const ends = yield* doors(to, false, options, pause);
    let best: Plan | undefined;
    let snapshot = control.getWorld?.(), batch: RouteBatch = { pause };
    for (const start of starts) for (const end of ends) {
      if (pause()) yield;
      let cost = start.cost + end.cost;
      if (best && cost >= best.cost) continue;
      const a = project(from, start.door), b = project(to, end.door);
      if (!a || !b) continue;
      const scene = control.getWorld?.();
      if (snapshot !== scene) { snapshot = scene; batch = { pause }; }
      const route = yield* routeSteps(space, a, b, options, batch);
      if (!route) continue;
      for (const leg of route) cost += options.cost ? options.cost(leg) : leg.transitionCost ?? leg.duration;
      if (Number.isFinite(cost) && (!best || cost < best.cost))
        best = { departure: start.path, route, arrival: end.path, cost };
    }
    return best;
  }

  async function planJourney(from: Place, to: Place, options: Options = {}) {
    const { signal } = options;
    let deadline = performance.now() + 2;
    const work = search(from, to, options, () => !!signal?.aborted || performance.now() >= deadline);
    try {
      while (!signal?.aborted) {
        const step = work.next();
        if (step.done) return signal?.aborted ? undefined : step.value;
        if (!signal?.aborted) await nextFrame(signal);
        deadline = performance.now() + 2;
      }
    } finally { work.return(undefined); }
  }

  async function travelBetween(from: Place, to: Place, options: Playback): Promise<TravelResult> {
    const { signal, onMove, localSpeed, radius, ...motion } = options;
    if (typeof onMove !== 'function') throw TypeError('Expected onMove');
    let plan = await planJourney(from, to, options);
    if (signal?.aborted) return 'cancelled';
    if (!plan) return 'unreachable';
    let here: Point = 'space' in from ? from.point : from;
    let localPoint: Point | undefined;
    const lost = Symbol('view unavailable');
    async function local(place: Stop, start: Point, goal: Point, phase: Phase): Promise<TravelResult> {
      try {
        return await place.space.travelTo(start, goal, {
          speed: localSpeed ?? motion.speed, radius, signal, acceleration: motion.acceleration, braking: motion.braking,
          inertia: motion.inertia, curve: motion.curve, gaits: motion.gaits, strideLength: motion.strideLength,
          onMotion: motion.onMotion,
          onMove(p) {
            const screen = project(place, p);
            if (!screen) throw lost;
            here = screen;
            localPoint = { ...p };
            onMove({ ...screen }, phase, p);
          },
        });
      } catch (e) {
        if (e === lost) return 'unavailable';
        throw e;
      }
    }
    function cross(target: Point) {
      return new Promise<TravelResult>((resolve, reject) => {
        travel({ ...control, livePoint: () => project(to, entry) }, here, target, { dynamicObstacles: true, ...motion, signal }, p => {
          here = p;
          onMove({ ...p }, 'desktop');
        }, (result, error) => error ? reject(error) : resolve(result));
      });
    }
    // A gate may close after selection. Try another exit from the last local
    // pose, and bound retries if a controller keeps changing both maps.
    let retries = 8;
    if ('space' in from) {
      for (;;) {
        const start = localPoint ?? from.point;
        const result = await local(from, start, plan.departure.at(-1)!, 'departure');
        if (result === 'arrived') break;
        if (result !== 'unreachable' || !retries--) return result;
        plan = await planJourney({ ...from, point: localPoint ?? start }, to, options);
        if (signal?.aborted) return 'cancelled';
        if (!plan) return 'unreachable';
      }
    }
    // A changed entrance never replays the departure. Reacquire from the
    // actor's current feet, including after a moving platform has landed.
    let entry = plan.arrival[0];
    for (;;) {
      if (signal?.aborted) return 'cancelled';
      const target = project(to, entry);
      if (!target) return 'unavailable';
      const result = await cross(target);
      if (result === 'cancelled' || result === 'unavailable' || !('space' in to)) return result;
      const live = project(to, entry);
      if (!live) return 'unavailable';
      if (result === 'arrived' && Math.hypot(live.x - here.x, live.y - here.y) < .001) {
        localPoint = undefined;
        const arrival = await local(to, entry, to.point, 'arrival');
        // Once inside, only the local map can change the remaining path.
        if (arrival !== 'unreachable' || localPoint) return arrival;
      }
      if (!retries--) return 'unreachable';
      const revised = await planJourney(here, to, options);
      if (signal?.aborted) return 'cancelled';
      if (!revised) return 'unreachable';
      entry = revised.arrival[0];
    }
  }
  return { planJourney, travelBetween };
}
