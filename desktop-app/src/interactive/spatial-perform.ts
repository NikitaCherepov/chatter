import type { effectWorld, WorldAnchor, WorldObject } from './effect-world';
import { traveller } from './linear-route';
import type { Travel, TravelResult } from './spatial-travel';

export type ActionWorld = Pick<ReturnType<typeof effectWorld>['world'], 'findInteraction' | 'reserveInteraction'>;
export type PerformOptions = Omit<Travel, 'size' | 'turnRadius' | 'waypoints'> & {
  radius?: number;
  duration?: number;
  payload?: unknown;
  onStart?(target: WorldAnchor, result: unknown): void;
  onEnd?(target: WorldAnchor): void;
};
export type PerformResult = Exclude<TravelResult, 'arrived'> | 'completed' | 'declined';

function stay(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

// A single intent owns the search, journey and stay. The reservation belongs
// to the same lifetime even while the actor is stationary or across displays.
export async function perform(world: ActionWorld, actorId: string, bounds: WorldObject['bounds'],
  move: (target: WorldAnchor, options: Travel) => Promise<TravelResult>,
  action: string, options: PerformOptions, signal: AbortSignal): Promise<PerformResult> {
  const { duration = 0, payload, radius, onStart, onEnd, ...route } = options;
  if (!Number.isFinite(duration) || duration < 0 || duration > 2147483647) throw RangeError('invalid_duration');
  const { width, height } = bounds;
  const feet = { x: bounds.x + width / 2, y: bounds.y + height };
  const skip = new Set<number>();
  while (!signal.aborted) {
    const target = await world.findInteraction(feet, action, {
      ...route, radius, signal, skip, reachable: true, size: { width, height }, [traveller]: actorId,
    });
    if (signal.aborted) return 'cancelled';
    if (!target || skip.has(target.id)) return 'unavailable';
    skip.add(target.id);
    if (target.self && target.objectId === actorId) continue;
    const lease = await world.reserveInteraction(target, action, { signal, autoRenew: true });
    if (!lease) continue; // Lost a race. Check another location before giving up.
    let started = false;
    try {
      if (lease.signal.aborted) return 'cancelled';
      const trip = await move(target, { ...route, signal: lease.signal });
      if (lease.signal.aborted) return 'cancelled';
      if (trip !== 'arrived') return trip;
      const result = await lease.interact(payload);
      if (lease.signal.aborted) return 'cancelled';
      if (result === false) return 'declined';
      started = true;
      onStart?.(target, result);
      if (duration && !lease.signal.aborted) await stay(duration, lease.signal);
      return lease.signal.aborted ? 'cancelled' : 'completed';
    } catch (error) {
      if (lease.signal.aborted) return 'cancelled';
      throw error;
    } finally {
      lease.release();
      if (started) onEnd?.(target);
    }
  }
  return 'cancelled';
}
