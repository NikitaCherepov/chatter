import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { shapeSweep, shapeDistance, shapeIntersects, shapeBounds, validShape } = require('../src/interactive/collision-shape');
const { surfaceSearch } = require('../src/interactive/surface-search');
const { trajectories } = require('../src/interactive/trajectory');

const vine = { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 100, y: 100 }], width: 4 };
const corner = { type: 'polygon', points: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 20 },
  { x: 20, y: 20 }, { x: 20, y: 80 }, { x: 0, y: 80 }] };
const circle = { type: 'circle', x: 40, y: 110, radius: 10 };
const scene = (shape: any) => surfaceSearch(() => [{ kind: 'object', id: 1, shape, rect: shapeBounds(shape) }],
  () => [], () => []);
const near = (a: number, b: number) => assert(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('shapes have bounded payloads, round stroke caps and solid concave interiors', () => {
  for (const shape of [vine, corner, circle]) assert(validShape(shape));
  assert(!validShape({ ...corner, points: corner.points.map(p => ({ ...p, data: {} })) }));
  assert(!validShape({ ...vine, points: Array(257).fill(vine.points[0]) }));
  assert(!validShape({ ...circle, radius: Infinity }));
  assert.deepEqual(shapeBounds(vine), { x: -2, y: -2, width: 104, height: 104 });
  assert.equal(shapeDistance(vine, { x: -5, y: 0 }), 3);
  assert(!shapeIntersects(vine, { x: 0, y: 70, width: 10, height: 10 }));
  assert(shapeIntersects(corner, { x: 2, y: 40, width: 10, height: 10 }));
  assert(!shapeIntersects(corner, { x: 21, y: 21, width: 40, height: 40 }));
  assert(shapeSweep(vine, { x: 10, y: 30 }, { x: 80, y: 0 }));
  assert(shapeSweep(circle, { x: 0, y: 98 }, { x: 90, y: 98 }, 2));
  assert(!shapeSweep(circle, { x: 0, y: 98 }, { x: 90, y: 98 }, 1));
  assert(shapeSweep(corner, { x: 12, y: 15 }, { x: 12, y: 26 }));
});

test('rays and fast bodies hit the actual sloping stem, including inside the bounding box', () => {
  const space = scene(vine), probe = { x: 60, y: 10 };
  const expected = 60 - 2 * Math.SQRT2;
  near(space.nearestSurface(probe).point.y, expected);
  assert.equal(space.nearestSurface({ ...probe, maxDistance: 45 }), undefined);
  const sweep = space.contacts();
  sweep({ ...probe, width: 5, height: 8 });
  const [hit] = sweep({ ...probe, y: 180, width: 5, height: 8 });
  near(hit.point.y, expected);
  const drop = trajectories(space).trajectory({ ...probe, duration: 1, gravity: 0, velocity: { x: 0, y: 120 }, bounce: 1 });
  near(drop.point.y, expected);
  near(drop.velocity.x, 120);
  near(drop.velocity.y, 0);
});

test('ballistic impacts use the round surface and body footprint, not its bounding box', () => {
  const { trajectory } = trajectories(scene(circle));
  const drop = { x: 34, y: 0, duration: 2, gravity: 200, velocity: { x: 0, y: 0 } };
  near(trajectory(drop).point.y, 102);
  near(trajectory({ ...drop, size: { width: 16, height: 20 } }).point.y, 100);
  assert(!trajectory({ ...drop, duration: 1.005 }).hit);
  for (const points of [corner.points, [...corner.points].reverse()]) {
    const sceneWithCorner = scene({ ...corner, points });
    assert.equal(sceneWithCorner.nearestSurface({ x: 40, y: 50, direction: 'up' }).point.y, 20);
    assert(!trajectories(sceneWithCorner).trajectory({ x: 10, y: 0, velocity: { x: 0, y: -10 }, duration: 1, gravity: 0 }).hit);
  }
});

test('a corner of the leading edge can touch a round collider even when the center ray misses', () => {
  const shape = { type: 'circle', x: 50, y: 50, radius: 10 };
  const space = scene(shape);
  const probe = { x: 37, y: 5, size: { width: 10, height: 5 } };
  const hit = space.nearestSurface(probe);
  assert.deepEqual(hit.point, { x: 42, y: 44 });
  assert.deepEqual(trajectories(space).trajectory({ ...probe, velocity: { x: 0, y: 100 }, duration: 1, gravity: 0 }).hit.point, hit.point);
  const nearCircle = space.nearestSurface({ x: 30, y: 30, searchRadius: 30 });
  near(nearCircle.distance, Math.hypot(20, 20) - 10);
});
