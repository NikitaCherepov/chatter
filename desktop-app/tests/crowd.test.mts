import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const { createCrowd }: typeof import('../src/interactive/crowd') = require('../src/interactive/crowd');
const map = { width: 200, height: 100, cellSize: 6 };
const p = (x: number, y: number) => ({ x, y });
const rect = (x: number, y: number, width: number, height: number) => ({ type: 'rect' as const, x, y, width, height });
const crossing = { shape: rect(80, 0, 40, 100), capacity: 1 };

test('opposing agents queue for a one-lane bridge and pass each other without overlap', () => {
  const c = createCrowd({ ...map, obstacles: [rect(90, 0, 20, 44), rect(90, 56, 20, 44)], crossings: [crossing] });
  for (const x of [10, 190]) {
    const a = c.add(p(x, 50));
    c.moveTo(a, p(200 - x, 50));
  }
  const [a, b] = c.agents;
  let queued = false;
  for (let i = 0; i < 450; i++) {
    c.step(1 / 60);
    assert(c.agents.filter(a => a.x >= 77 && a.x <= 123).length <= 1);
    assert(Math.hypot(a.x - b.x, a.y - b.y) >= 6);
    if (c.agents.some(a => a.status === 'queued')) queued = true;
  }
  assert(queued);
  assert.deepEqual(c.agents.map(a => [a.status, a.x]), [['arrived', 190], ['arrived', 10]]);
});

test('a stopped resident retains a crossing, cancelling a wait releases its turn', () => {
  const c = createCrowd({ ...map, crossings: [crossing] });
  const a = c.add(p(100, 50)), b = c.add(p(70, 30)), d = c.add(p(67, 60));
  const outside = c.add(p(20, 85));
  c.moveTo(outside, p(76, 85));
  assert.throws(() => c.add(p(90, 30)), RangeError);
  c.moveTo(b, p(190, 30));
  c.moveTo(d, p(190, 60));
  for (let i = 0; i < 50; i++) c.step(.1);
  assert.equal(b.status, 'queued');
  assert.equal(d.status, 'queued');
  assert.equal(outside.status, 'arrived');
  c.stop(b);
  c.remove(a);
  for (let i = 0; i < 40; i++) c.step(.1);
  assert.equal(d.status, 'arrived');
  assert.equal(b.status, 'idle');
  assert.throws(() => c.moveTo(a, p(1, 1)));
});

test('a stalled walker detours around a cluster of stationary residents', () => {
  const c = createCrowd(map), a = c.add(p(10, 50));
  for (const y of [35, 43, 51, 59, 67]) c.add({ x: 100, y, radius: 4 });
  c.moveTo(a, p(190, 50));
  for (let i = 0; i < 100; i++) c.step(.1);
  assert(c.stats.replans > 0);
  assert.equal(a.status, 'arrived');
});

test('map updates invalidate shared paths and retry blocked destinations', () => {
  const open = { ...map, cellSize: 20 };
  const c = createCrowd(open);
  for (const y of [44, 54]) c.moveTo(c.add(p(10, y)), p(190, y));
  for (let i = 0; i < 5; i++) c.step(.1);
  assert.equal(c.stats.cacheHits, 1);
  c.setMap({ ...open, obstacles: [rect(95, 0, 10, 100)] });
  for (let i = 0; i < 20; i++) c.step(.1);
  assert(c.agents.every(a => a.status === 'blocked' && a.x < 92));
  c.setMap(open);
  for (let i = 0; i < 50; i++) c.step(.1);
  assert.deepEqual(c.agents.map(a => [a.status, a.x, a.y]), [['arrived', 190, 44], ['arrived', 190, 54]]);
});

test('moving an obstacle retries only obstructed routes and preserves the order at a crossing', () => {
  const options = { ...map, crossings: [crossing] };
  const c = createCrowd(options);
  const hold = c.add(p(100, 50)), last = c.add(p(48, 30)), first = c.add(p(70, 60)), detour = c.add(p(10, 85));
  for (const a of [last, first, detour]) c.moveTo(a, p(190, a.y));
  for (let i = 0; i < 8; i++) c.step(.1);
  c.setMap({ ...options, obstacles: [rect(140, 80, 10, 10)] });
  assert.deepEqual([last.status, first.status, detour.status], ['queued', 'queued', 'planning']);
  assert.equal(c.stats.replans, 1);
  c.remove(hold);
  for (let i = 0; i < 5; i++) c.step(.1);
  assert(first.x > 80 && last.x < 80);
  for (let i = 0; i < 70; i++) c.step(.1);
  assert(c.agents.every(a => a.status === 'arrived'));
});

test('neighbors and shared searches on a crowded crossing', t => {
  for (const n of [10, 50, 100, 300]) {
    const c = createCrowd({ width: 800, height: 480, cellSize: 32,
      obstacles: [{ type: 'circle', x: 400, y: 220, radius: 36 }],
      crossings: [{ shape: rect(540, 0, 24, 480), capacity: 20 }] });
    for (let i = 0; i < n; i++) {
      const x = 16 + i % 10 * 14, y = 219 + (Math.floor(i / 10) - Math.floor(n / 20)) * 14;
      c.moveTo(c.add({ x, y, speed: 84 }), p(x + 620, y));
    }
    const times: number[] = [];
    let checks = 0;
    for (let frame = 0; frame < 1200 && c.agents.some(a => a.status !== 'arrived'); frame++) {
      const start = performance.now();
      c.step(1 / 60);
      times.push(performance.now() - start);
      checks = Math.max(checks, c.stats.neighborChecks);
    }
    const p95 = times.sort((a, b) => a - b)[Math.floor(times.length * .95)];
    t.diagnostic(`${n} agents, ${times.length} frames, p95 ${p95.toFixed(3)} ms, ${checks} peak neighbor checks, ${c.stats.cacheHits} cached routes`);
    assert(c.agents.every(a => a.status === 'arrived'));
    assert(checks < 16 * n);
  }
});
