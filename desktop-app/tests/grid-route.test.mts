import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { createGrid }: typeof import('../src/interactive/grid-route') = require('../src/interactive/grid-route');
const { shapeSweep } = require('../src/interactive/collision-shape');

const p = (x: number, y: number) => ({ x, y });
const map = { width: 90, height: 50, cellSize: 10 };
const from = p(5, 25), to = p(85, 25);

test('a cheap road wins over the shortest route, but cannot open a blocked tile', () => {
  const areas = [{ shape: { type: 'rect' as const, x: 0, y: 0, width: 90, height: 10 }, cost: 0.1 }];
  const costs = new Uint8Array(45).fill(1);
  const grid = createGrid({ ...map, costs, areas });
  assert(grid.findPath(from, to)!.some(q => q.y === 5));
  for (let i = 4; i < costs.length; i += 9) costs[i] = 0;
  assert.equal(createGrid({ ...map, costs, areas }).findPath(from, to), null);
  assert(grid.findPath(to, from));
});

test('closed corners, narrow gaps and invalid endpoints fail without stale results for other bodies', () => {
  const corner = createGrid({ width: 20, height: 20, cellSize: 10, costs: [1, 0, 0, 1] });
  assert.equal(corner.findPath(p(5, 5), p(15, 15)), null);
  assert.equal(corner.findPath(p(5, 5), p(18, 5)), null);
  const costs = Array.from({ length: 45 }, (_, i) => i % 9 === 4 && i !== 22 ? 0 : 1);
  const grid = createGrid({ ...map, costs });
  assert.deepEqual(grid.findPath(from, to, 4), [from, to]);
  assert.equal(grid.findPath(from, to, 5), null);
  assert.deepEqual(grid.findPath(from, to, 4), [from, to]);
  assert.equal(grid.findPath(from, p(89, 25), 2), null);
  assert.equal(grid.findPath(from, p(NaN, 25)), null);
});

test('thin obstacles between centres block every crossing including the final partial cell', () => {
  const wall = { type: 'polyline' as const, width: 1, points: [p(40, 0), p(40, 32)] };
  const grid = createGrid({ ...map, width: 93, obstacles: [wall] });
  const goal = p(91, 20);
  const path = grid.findPath(from, goal, 1)!;
  assert.deepEqual(path[0], from);
  assert.deepEqual(path.at(-1), goal);
  assert(path.length > 2);
  for (let i = 1; i < path.length; i++) assert(!shapeSweep(wall, path[i - 1], path[i], 1));
  wall.points[1].y = 50;
  assert.deepEqual(grid.findPath(from, goal, 1), path);
  assert.equal(createGrid({ ...map, obstacles: [wall] }).findPath(from, to), null);
  assert.equal(grid.findPath(from, p(40, 25)), null);
  const fence = { ...wall, points: [p(42, 0), p(42, 50)] };
  assert.equal(createGrid({ ...map, obstacles: [fence] }).findPath(p(41, 5), p(44, 5)), null);
  const short = { ...wall, points: [p(45, 0), p(45, 10)] };
  assert.deepEqual(createGrid({ ...map, obstacles: [short] }).findPath(p(41, 5), p(49, 5)),
    [p(41, 5), p(45, 15), p(49, 5)]);
});

test('invalid grids fail before planning', () => {
  assert.throws(() => createGrid({ ...map, cellSize: 0 }), RangeError);
  assert.throws(() => createGrid({ ...map, width: 0 }), RangeError);
  assert.throws(() => createGrid({ ...map, cellSize: Number.MIN_VALUE }), RangeError);
  assert.throws(() => createGrid({ ...map, costs: [1] }), RangeError);
  assert.throws(() => createGrid({ ...map, costs: new Float32Array(45).fill(-1) }), RangeError);
  assert.throws(() => createGrid({ width: 1000, height: 1000, cellSize: 1 }), RangeError);
});

test('interleaved residents, cancellation and synchronous requests keep independent routes', t => {
  const obstacles = Array.from({ length: 20 }, (_, i) =>
    ({ type: 'rect' as const, x: 80, y: i * 8, width: 3, height: 8 }));
  const grid = createGrid({ width: 200, height: 200, cellSize: 5, obstacles });
  const a = p(5, 5), b = p(195, 5);
  const expected = grid.findPath(a, b, 2);
  assert(expected && expected.some(q => q.y > 160));
  let time = 0;
  t.mock.method(performance, 'now', () => time += 3);
  const first = grid.pathSteps(a, b, 2), cancelled = grid.pathSteps(b, a, 4);
  assert(!first.next().done && !cancelled.next().done);
  cancelled.return(null);
  assert(grid.findPath(b, a, 3));
  b.x = 0;
  let step = first.next();
  while (!step.done) step = first.next();
  assert.deepEqual(step.value, expected);
});
