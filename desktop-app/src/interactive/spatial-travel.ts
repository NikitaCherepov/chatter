import type { Point } from '../renderer/lib/native-effect-scene';
import type { ScreenDisplay } from '../main/effect-desktop';
import type { createGrid } from './grid-route';
import { resolveTransition, type Goal, type Leg, type TravelOptions } from './route-planner';
import type { Surface } from './surface-search';
import type { Query } from './effect-world';
import { flightBlocked } from './linear-route';
import { positionAt } from './trajectory';
import { directPath } from './direct-path';
import { journey, speedProfile, motionReporter, type MotionOptions } from './motion-profile';

export type Travel = TravelOptions & MotionOptions & {
  waypoints?: readonly Point[];
  turnRadius?: number;
  dynamicObstacles?: boolean;
  signal?: AbortSignal;
  onStep?: (leg: Leg) => void;
};
type Destination = Surface['rect'] & Pick<Surface, 'shape'>;
type Momentum = { feet: Point; velocity: Point; phase: number };
export type TravelResult = 'arrived' | 'unreachable' | 'cancelled' | 'unavailable';
export type MotionControl = {
  // A local map supplies collision-checked waypoints. Playback stays on the
  // same timeline as desktop movement, without the public manual-waypoint cap.
  navigation?(): ReturnType<typeof createGrid>;
  planRoute(from: Point, to: Goal, options: TravelOptions): Leg[] | undefined;
  searchSteps?(from: Point, to: Goal, options: TravelOptions, pause: () => boolean): Generator<void, Leg[] | undefined>;
  livePoint?(): Point | undefined;
  resolveGoal?(goal: Surface): Destination | undefined;
  displays?(): ScreenDisplay[];
  getWorld?(): Surface[];
  query?(filter: Query): Surface[];
  animate(step: (dt: number, reduced: boolean) => void): () => void;
};

// Runs only on the owning controller's existing frame clock. A callback can
// interrupt a route (including from onStep) without scheduling another frame.
export function travel(control: MotionControl, start: Point, goal: Goal, options: Travel & { navigationRadius?: number },
  move: (feet: Point, arrived: boolean) => void, finish: (result: TravelResult, error?: unknown) => void,
  incoming?: Momentum) {
  let here = start, elapsed = 0, count = 0, done = false;
  let route: Leg[] = [];
  let profile: ReturnType<typeof speedProfile> | undefined;
  let timing: ReturnType<ReturnType<typeof speedProfile>> | undefined;
  let report: ReturnType<typeof motionReporter>;
  const stride = { phase: incoming?.phase ?? 0 };
  const entry = incoming ? { x: incoming.velocity.x * (options.inertia ?? 1), y: incoming.velocity.y * (options.inertia ?? 1) }
    : { x: 0, y: 0 };
  let velocity = entry, distance = 0;
  let path: ReturnType<typeof directPath>, stepIndex = 0;
  const { waypoints = [], turnRadius = 0 } = options;
  const customPath = !Array.isArray(waypoints) || !!waypoints.length || turnRadius !== 0;
  let directDuration: number | undefined;
  let destination: Destination | undefined;
  let areas: Surface['rect'][] = [];
  let geometry: Surface[] | undefined;
  let pending: Generator<void, Point[] | null> | undefined;
  let retriedMiss = false;
  let search: Generator<void, Leg[] | undefined> | undefined;
  let deadline = 0;
  let navigation: ReturnType<typeof createGrid> | undefined;
  const radius = options.navigationRadius ?? 0;
  const changed = (a: Surface['rect'] | undefined, b: Surface['rect']) =>
    !a || a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height;
  let stop: (() => void) | undefined;
  function end(result: TravelResult, error?: unknown, replaced = false) {
    if (done) return;
    done = true;
    pending?.return(null);
    search = undefined;
    stop?.();
    options.signal?.removeEventListener('abort', cancel);
    try {
      if (result === 'arrived') move(here, true);
      if (!replaced && !error) report?.({ x: 0, y: 0 }, 'idle', distance);
    } catch (e) { error = e; }
    finish(result, error);
  }
  function cancel() { end('cancelled'); }
  function handoff() {
    if (done) return;
    end('cancelled', undefined, true);
    return { feet: here, velocity, phase: stride.phase };
  }
  function tick(dt: number, reduced: boolean) {
    // A moving target can steer a flight many times within a single leg.
    let steering = false, rerouting = false;
    const direct = options.movement === 'direct';
    if (control.livePoint && !('rect' in goal)) {
      const current = control.livePoint();
      if (!current) return end('unavailable');
      if (current.x !== goal.x || current.y !== goal.y) {
        goal = current;
        if (direct || route[0]?.type === 'fly') {
          steering = !!route.length;
          route = [];
          if (!direct) elapsed = 0;
        }
      }
    }
    if (control.navigation && direct && !('rect' in goal)) {
      const current = control.navigation();
      // Finish a sliced search even when unrelated decorations move every frame.
      // Only a blocked segment warrants restarting the current trip.
      if (current !== navigation && !pending) {
        navigation = current;
        if (route.length && path) {
          for (let i = stepIndex; i < path.legs.length; i++) {
            const leg = path.legs[i];
            if (current.clear(i === stepIndex ? here : leg.from, leg.to, radius)) continue;
            start = here;
            elapsed = stepIndex = 0;
            directDuration = undefined;
            route = [];
            break;
          }
        }
      }
    } else if (direct || options.movement === 'fly') {
      const anchor = 'rect' in goal ? goal : undefined;
      const rect = anchor && control.resolveGoal?.(anchor);
      if (anchor && control.resolveGoal && !rect) return end('unreachable');
      const displays = control.displays?.();
      const resized = displays && (displays.length !== areas.length ||
        displays.some((d, i) => changed(areas[i], d.workArea)));
      const reshaped = rect && rect.shape !== destination?.shape
        && JSON.stringify(rect.shape) !== JSON.stringify(destination?.shape);
      if (resized || reshaped || (rect && changed(destination, rect))) {
        if (resized) areas = displays.map(d => ({ ...d.workArea }));
        if (rect) destination = { ...rect };
        steering = !!route.length;
        route = [];
        if (!direct) elapsed = 0;
      } else if (rect && destination) destination.shape = rect.shape;
      if (!direct && options.dynamicObstacles && control.query) {
        // The controller replaces the world snapshot on screen or object
        // updates. Later legs are planned afresh at every corner anyway.
        const snapshot = control.getWorld?.();
        // A custom crossing owns its geometry. Its chord can cut through
        // obstacles even when the sampled path stays clear.
        if (route[0]?.type === 'fly' && (!snapshot || snapshot !== geometry)) {
          const { kind, properties, excludeSelf = true } = options;
          const obstacles = control.query({ kind, properties, excludeSelf, visible: true, collidable: true });
          if (flightBlocked(obstacles, here, route, options)) {
            // A moving wall can shift a corner every frame. Replacing the
            // current leg does not consume another leg of the route budget.
            rerouting = true;
            elapsed = 0;
            route = [];
          }
        }
        geometry = snapshot;
      }
    }
    while (!done) {
      if (!route.length) {
        // Keep the original takeoff and clock while a direct target scrolls.
        const request = profile ? { ...options, [journey]: { profile, velocity } } : options;
        if (navigation && !('rect' in goal)) {
          pending ??= navigation.pathSteps(start, goal, radius);
          let next = pending.next();
          // Reduced motion gets only one frame. Other searches can yield until the next tick.
          while (reduced && !next.done) next = pending.next();
          if (!next.done) return;
          pending = undefined;
          const current = control.navigation!();
          if (current !== navigation) {
            navigation = current;
            // A gate may have opened during the search. Check a stale miss once
            // so unrelated motion cannot keep a genuinely blocked trip pending.
            if (!next.value && !retriedMiss) {
              retriedMiss = true;
              continue;
            }
            if (next.value?.some((p, i, points) => i > 0 && !current.clear(points[i - 1], p, radius))) continue;
          }
          if (!next.value) return end('unreachable');
          retriedMiss = false;
          path = directPath(control, start, goal, request, next.value.slice(1, -1), 0, velocity);
        } else if (customPath) path = directPath(control, start, goal, request, waypoints, turnRadius, entry);
        let plan: Leg[] | undefined;
        if (navigation || customPath) plan = path?.legs;
        else if (control.searchSteps && !direct && !reduced) {
          // Keep heavy searches off the critical path of other frame subscribers.
          // Preserve the frontier across frames, even if unrelated anchors move.
          deadline = performance.now() + 2;
          search ??= control.searchSteps(here, goal, request, () => performance.now() >= deadline);
          const step = search.next();
          if (!step.done || done) return;
          search = undefined;
          plan = step.value;
        } else plan = control.planRoute(direct ? start : here, goal, request);
        // Never execute an unbuilt route passed by an untyped caller.
        if (plan?.some(step => step.proposed || step.type === 'ladder' || step.type === 'bridge')) return end('unreachable');
        if (!plan || (!steering && !rerouting && ++count > 64 && !navigation)) return end('unreachable');
        if (!plan.length) {
          if (direct) here = start;
          return end('arrived');
        }
        route = path?.timeline ? [path.timeline] : plan;
        if (reduced) {
          here = plan.at(-1)!.to;
          return end('arrived');
        }
        // Keep ballistic trajectories and collision tests in physical time.
        // A scrolling direct goal retains its original normalized timeline.
        if (!direct || directDuration === undefined) {
          timing = profile && !route[0].gravity ? profile(route[0], route[1], velocity) : undefined;
          if (direct) directDuration = timing?.duration ?? route[0].duration;
        }
        if (!steering) options.onStep?.(plan[0]);
        steering = rerouting = false;
        if (done) return;
      }
      let leg = route[0];
      // A crossing follows its anchors, but its clock belongs to the original
      // takeoff. Stretching a link keeps the progress along it unchanged.
      const link = leg.type === 'transition' ? options.transitions?.find(t => t.id === leg.transitionId) : undefined;
      if (leg.type === 'transition') {
        const live = link && resolveTransition(link, leg.reverse, options.walkSpeed ?? options.speed ?? 300);
        if (!live) return end('unreachable');
        leg = { ...live, duration: leg.duration, velocity: {
          x: (live.to.x - live.from.x) / leg.duration, y: (live.to.y - live.from.y) / leg.duration,
        } };
      }
      const duration = directDuration ?? timing?.duration ?? leg.duration;
      elapsed += dt;
      if (!reduced && elapsed < duration) {
        const sample = timing?.at(elapsed);
        const t = sample ? sample.progress * leg.duration : direct ? elapsed / duration * leg.duration : elapsed;
        const along = path?.at?.(t / leg.duration);
        const p = link?.sample ? link.sample(leg.reverse ? 1 - t / leg.duration : t / leg.duration)
          : along?.point ?? positionAt(leg.from, leg, t);
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return end('unreachable');
        if (link?.sample && dt > 0) {
          velocity = { x: (p.x - here.x) / dt, y: (p.y - here.y) / dt };
        } else if (along && path?.distance) {
          const speed = sample && timing ? sample.speed * path.distance / timing.distance : path.distance / duration;
          velocity = { x: along.direction.x * speed, y: along.direction.y * speed };
        } else {
          const ratio = sample && timing ? sample.speed * leg.duration / timing.distance : leg.duration / duration;
          velocity = { x: leg.velocity.x * ratio, y: (leg.velocity.y + leg.gravity * t) * ratio };
        }
        if (report) distance += Math.hypot(p.x - here.x, p.y - here.y);
        here = p;
        move(here, false);
        if (along && path) while (!done && stepIndex < along.index) { stepIndex++; options.onStep?.(path.legs[stepIndex]); }
        const travelled = distance;
        distance = 0;
        if (!done) report?.(velocity, leg.type, travelled);
        return;
      }
      if (report && !reduced) distance += Math.hypot(leg.to.x - here.x, leg.to.y - here.y);
      if (profile) {
        // Exit already accounts for inertia. Carry horizontal momentum on
        // landing but discard the normal component after impact.
        const factor = timing ? timing.exit * leg.duration / timing.distance : options.inertia ?? 1;
        velocity = { x: leg.velocity.x * factor, y: leg.gravity ? 0 : leg.velocity.y * factor };
      }
      here = leg.to;
      if (direct) {
        if (path) while (!done && stepIndex + 1 < path.legs.length) { stepIndex++; options.onStep?.(path.legs[stepIndex]); }
        return end('arrived');
      }
      move(here, false);
      dt = Math.max(0, elapsed - duration);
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
      try {
        if (!count && !pending && !search) {
          if (customPath && (!Array.isArray(waypoints) || waypoints.length > 64 ||
            !waypoints.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y)) ||
            !Number.isFinite(turnRadius) || turnRadius < 0 || options.movement !== 'direct' || options.arcHeight))
            throw new RangeError('waypoints (up to 64) and turnRadius require straight direct travel');
          report = motionReporter(options, stride);
          if (turnRadius || options.acceleration != null || options.braking != null || options.curve || options.inertia != null)
            profile = speedProfile(options);
        }
        tick(dt, reduced);
      } catch (error) { end('cancelled', error); }
    });
  }
  return Object.assign(cancel, { handoff });
}
