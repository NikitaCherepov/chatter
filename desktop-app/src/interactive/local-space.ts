import type { Point } from '../renderer/lib/native-effect-scene';
import type { Box } from './spatial';
import { shapeBounds, type CollisionShape } from './collision-shape';
import { createGrid, type GridOptions } from './grid-route';
import { planRoute } from './route-planner';
import { surfaceSearch } from './surface-search';
import { trajectories } from './trajectory';
import { travel, type MotionControl, type TravelResult } from './spatial-travel';
import type { MotionOptions } from './motion-profile';

export function projectShape(shape: CollisionShape, view: Point, s: Point = { x: 1, y: 1 }): CollisionShape {
  const point = (p: Point) => ({ x: view.x + p.x * s.x, y: view.y + p.y * s.y });
  switch (shape.type) {
    case 'rect': return { type: 'rect', ...point(shape), width: shape.width * s.x, height: shape.height * s.y };
    case 'polygon': return { type: 'polygon', points: shape.points.map(point) };
    // Keep round features round, inscribed in the scaled footprint.
    case 'circle': return { type: 'circle', ...point(shape), radius: shape.radius * Math.min(s.x, s.y) };
    case 'polyline': return { type: 'polyline', points: shape.points.map(point), width: shape.width * Math.min(s.x, s.y) };
  }
}

export type LocalTrip = MotionOptions & {
  speed?: number; radius?: number; signal?: AbortSignal; onMove(point: Point): void;
};

// A private map has no port, screen subscription or registry of its own.
// Tile costs control navigation. Only authored geometry participates in physics.
export const localGrid = Symbol('localGrid');
export function localMap(options: GridOptions) {
  const { width, height } = options;
  const grid = createGrid(options);
  const rect = { x: 0, y: 0, width, height };
  const display = [{ id: 0, rect, workArea: rect, scale: 1 }];
  const solids = grid.obstacles.map((shape, id) => ({
    id, kind: 'object', objectId: String(id), shape, rect: shapeBounds(shape),
  }));
  const surfaces = surfaceSearch(({ kind }) => !kind || kind === 'object' ? solids.slice() : [], () => [], () => display);
  const { trajectory } = trajectories(surfaces);
  function scale(view: Box) {
    const x = view.width / width, y = view.height / height;
    if (![view.x, view.y, x, y].every(Number.isFinite) || x <= 0 || y <= 0) throw RangeError('Invalid viewport');
    return { x, y };
  }
  function toWorld(p: Point, view: Box) {
    const s = scale(view);
    return { x: view.x + p.x * s.x, y: view.y + p.y * s.y };
  }
  function toLocal(p: Point, view: Box) {
    const s = scale(view);
    return { x: (p.x - view.x) / s.x, y: (p.y - view.y) / s.y };
  }
  function project(shape: CollisionShape, view: Box): CollisionShape {
    const s = scale(view);
    return projectShape(shape, view, s);
  }
  return { grid, surfaces, api: { [localGrid]: (): typeof grid | undefined => grid, findPath: grid.findPath, toLocal, toWorld, project, trajectory,
    nearestSurface: surfaces.nearestSurface } };
}

export function localTrips(animate: MotionControl['animate']) {
  let active: ReturnType<typeof localMap> | undefined;
  const trips = new Set<() => void>();
  function mount(map: ReturnType<typeof localMap>) { active = map; }
  function dispose() {
    active = undefined;
    for (const cancel of trips) cancel();
  }
  async function travelTo(from: Point, to: Point, options: LocalTrip): Promise<TravelResult> {
    if (!active || options.signal?.aborted) return 'cancelled';
    const { radius = 0, onMove, ...motion } = options;
    if (typeof onMove !== 'function') throw TypeError('Expected onMove');
    return new Promise((resolve, reject) => {
      const cancel = travel({
        animate, navigation: () => active!.grid,
        planRoute: (a, b, opts) => planRoute(active!.surfaces, a, b, opts),
      }, { ...from }, { ...to }, { ...motion, movement: 'direct', navigationRadius: radius },
      p => onMove({ ...p }), (result, error) => {
        trips.delete(cancel);
        if (error) reject(error);
        else resolve(result);
      });
      trips.add(cancel);
    });
  }
  return { mount, dispose, travelTo, grid: () => active?.grid };
}
