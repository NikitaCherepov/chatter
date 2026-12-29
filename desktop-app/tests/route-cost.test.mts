import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Leg } from '../src/interactive/route-planner';
const require = createRequire(import.meta.url);
const { effectWorld } = require('../src/interactive/effect-world');
const { positionAt } = require('../src/interactive/trajectory');
const { travel } = require('../src/interactive/spatial-travel');
const start = { x: 0, y: 300 };
const ramps = { speed: 360, acceleration: 60, braking: 80, inertia: 0 };
const object = (id: number, x: number, y: number, width: number, height = 10) =>
  ({ id, kind: 'object', objectId: String(id), rect: { x, y, width, height } });
const scene = (items: unknown[]) => effectWorld(() => items, () => () => {}, [], async () => {}, () => [], () => []).world;

test('default route prices include run-up time without retiming jumps or overriding an explicit cost', () => {
  const end = object(4, 240, 200, 40);
  const world = scene([object(1, -5, 300, 65), object(2, 40, 250, 60), object(3, 110, 235, 60), end]);
  const limits = { maxJumpDistance: 180, maxJumpHeight: 90, gravity: 1200, size: { width: 10, height: 20 } };
  const constant = world.planRoute(start, end, { ...limits, speed: ramps.speed });
  const route: Leg[] = world.planRoute(start, end, { ...limits, ...ramps });
  assert.equal(constant[1].anchor.id, 2);
  assert.equal(route[1].anchor?.id, 3);
  assert.deepEqual(world.planRoute(start, end, { ...limits, ...ramps, cost: (leg: Leg) => leg.duration }), constant);
  for (const leg of route) {
    const p = positionAt(leg.from, leg, leg.duration);
    assert(Math.hypot(p.x - leg.to.x, p.y - leg.to.y) < 1e-6);
  }
});

test('a longer flight with fewer stops wins when braking, but not when carrying speed', () => {
  const world = scene([object(1, 30, 270, 20, 120), object(2, 110, 280, 60, 20)]);
  const end = { x: 260, y: 300 };
  const options = { ...ramps, movement: 'fly' };
  assert.equal(world.planRoute(start, end, options)[0].to.y, 390);
  assert.equal(world.planRoute(start, end, { ...options, inertia: 1 })[0].to.y, 270);
  function fly(cost?: (leg: Leg) => number) {
    let update: Function, result = '', ticks = 0;
    travel({ ...world, animate(step: Function) { update = step; return () => {}; } },
      start, end, { ...options, cost }, () => {}, (value: string) => { result = value; });
    while (!result && ++ticks < 1000) update!(.01, false);
    assert.equal(result, 'arrived');
    return ticks;
  }
  assert(fly() < fly(leg => leg.duration));
});
