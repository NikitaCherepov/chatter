import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
const require = createRequire(import.meta.url);
const { localMap, localTrips, localGrid } = require('../src/interactive/local-space') as typeof import('../src/interactive/local-space');
const { effectWorld } = require('../src/interactive/effect-world') as typeof import('../src/interactive/effect-world');
const p = (x: number, y = 30) => ({ x, y });
const map = { width: 100, height: 60, cellSize: 10 };

function setup() {
  const ticks = new Set<(dt: number, reduced: boolean) => void>();
  function animate(fn: (dt: number, reduced: boolean) => void) {
    ticks.add(fn);
    return () => { ticks.delete(fn); };
  }
  const { world } = effectWorld(() => [], () => () => {}, [], async () => {}, undefined, undefined, animate);
  const a = localMap(map), b = localMap(map);
  const first = localTrips(animate), last = localTrips(animate);
  first.mount(a);
  last.mount(b);
  const from = { space: { ...a.api, [localGrid]: first.grid, travelTo: first.travelTo }, view: { ...map, x: -300, y: 0 },
    point: p(10), exits: [p(90)] };
  const rect = { ...map, x: 200, y: 0 };
  const to = { space: { ...b.api, [localGrid]: last.grid, travelTo: last.travelTo }, view: (): typeof rect | undefined => rect,
    point: p(90), exits: [p(10)] };
  async function run<T>(job: Promise<T>, reduced = false) {
    let finished = false;
    job.then(() => finished = true, () => finished = true);
    for (let i = 0; i < 300 && !finished; i++) {
      await new Promise(resolve => setImmediate(resolve));
      for (const tick of [...ticks]) tick(.02, reduced);
    }
    assert(finished, 'trip did not settle');
    assert.equal(ticks.size, 0);
    return job;
  }
  return { world, from, to, rect, run, first, last };
}

test('score the entire trip and reject unreachable exits, even on a weighted map', async () => {
  const { world, from, to } = setup();
  const grid = localMap({ ...map, areas: [{ shape: { type: 'rect', x: 60, y: 0, width: 40, height: 60 }, cost: 9 }] });
  assert.equal(grid.grid.pathCost([p(10), p(90)]), 320);
  assert.equal(grid.grid.pathCost([p(90), p(10)]), 320);
  const origin = { ...from, space: { ...from.space, ...grid.api }, exits: [p(99), p(90), p(50)] };
  const options = { movement: 'direct' as const, speed: 100, radius: 3 };
  const best = await world.planJourney(origin, to, options);
  assert.deepEqual(best?.departure.at(-1), p(50));
  assert.deepEqual(best?.route[0].from, p(-250));
  assert.equal(await world.planJourney({ ...origin, exits: [] }, to, options), undefined);
  assert.equal(await world.planJourney(origin, to, { ...options, signal: AbortSignal.abort() }), undefined);
});

test('moving an entrance during a crossing does not send the worker back to the old door', async () => {
  const { world, from, to, rect, run } = setup();
  const phases = new Set<string>();
  const trail: number[] = [];
  const result = await run(world.travelBetween(from, to, { speed: 220, maxJumpDistance: 200,
    transitions: [{ id: 'rail', from: p(-210), to: () => p(rect.x + 10) }],
    onMove(point, phase) {
      phases.add(phase);
      trail.push(point.x);
      if (phase === 'desktop') rect.x = 280;
    },
  }));
  assert.equal(result, 'arrived');
  assert.deepEqual([...phases], ['departure', 'desktop', 'arrival']);
  assert(trail.every((x, i) => !i || x >= trail[i - 1]));
  assert.equal(trail.at(-1), 370);
});

test('a moving card, closed destination, abort and reduced motion settle on the shared clock', async () => {
  const { world, from, to, run } = setup();
  const ac = new AbortController();
  const settings = { movement: 'direct' as const, speed: 240 };
  assert.equal(await run(world.travelBetween(from, to, { ...settings, signal: ac.signal,
    onMove(_, phase) { if (phase === 'desktop') ac.abort(); } })), 'cancelled');
  let end = p(0);
  assert.equal(await run(world.travelBetween(from, to, { ...settings, onMove(point) { end = point; } }), true), 'arrived');
  assert.deepEqual(end, p(290));
  assert.equal(await run(world.travelBetween(from, to, { ...settings,
    onMove(_, phase) { if (phase === 'departure') to.view = () => undefined; } })), 'unavailable');
});


test('closing a local door switches to an open one without restarting the completed phases', async () => {
  for (const phase of ['departure', 'desktop']) {
    const { world, from, to, run, first, last } = setup();
    from.exits.push(p(90, 8));
    to.exits.push(p(10, 8));
    let closed = false, previous = -Infinity;
    const result = await run(world.travelBetween(from, to, {
      movement: 'direct', speed: 220,
      onMove(point, current) {
        assert(point.x >= previous - 6, 'teleported back to original position');
        previous = point.x;
        if (closed || current !== phase) return;
        closed = true;
        const leaving = phase === 'departure';
        const obstacle = { type: 'circle' as const, ...p(leaving ? 90 : 10), radius: 7 };
        (leaving ? first : last).mount(localMap({ ...map, obstacles: [obstacle] }));
      },
    }));
    assert.equal(result, 'arrived', phase);
    assert.equal(previous, 290);
  }
});
