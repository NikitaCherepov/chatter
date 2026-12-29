import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Leg } from '../src/interactive/route-planner';
const require = createRequire(import.meta.url);
const { effectWorld } = require('../src/interactive/effect-world');
const { travel } = require('../src/interactive/spatial-travel');
const scene = (objects: unknown[] = []) => effectWorld(() => objects, () => () => {}, [], async () => {}).world;
const from = { x: 20, y: 460 }, to = { x: 460, y: 100 };
const limits = { maxJumpDistance: 15, maxJumpHeight: 20, maxDrop: 20 };

test('a live crossing joins floating ledges, follows its owner and recovers after removal', () => {
  const ledge = (id: number, x: number, y: number) => ({ kind: 'object', owner: 'other', objectId: String(id),
    id, rect: { x, y, width: 120, height: 10 } });
  const objects = [ledge(1, 0, 460), ledge(2, 400, 100)], world = scene(objects);
  const pin = world.attach(objects[1], { x: .25, y: 0 });
  let intact = true;
  const vine = { id: 'vine', from: world.attach(objects[0], { x: .75, y: 0 }), to: () => pin.current,
    available: () => intact, bidirectional: false };
  const opts = { ...limits, transitions: [vine] };
  const plan = () => world.planRoute(from, to, opts);
  assert.deepEqual(plan().map((leg: Leg) => leg.type), ['walk', 'transition', 'walk']);
  assert.equal(world.planRoute(to, from, opts), undefined);
  vine.bidirectional = true;
  assert.equal(world.planRoute(to, from, opts)[1].reverse, true);
  intact = false;
  assert.equal(plan(), undefined);
  intact = true;
  objects.pop();
  assert.equal(plan(), undefined);
  objects.push({ ...ledge(2, 410, 100), id: 8 });
  assert.equal(plan()[1].to.x, 440);
});

test('transition costs compete with ordinary moves, including ramps and explicit route prices', () => {
  const world = scene();
  const cheap = { id: 'web', from, to, cost: () => 0 };
  const transitions = [{ ...cheap, id: 'broken', cost: Infinity }, { ...cheap, id: 'lift', cost: 1 }, cheap];
  for (const movement of ['platformer', 'fly', 'crawl']) {
    const opts = { ...limits, movement, transitions, acceleration: 100 };
    assert.equal(world.planRoute(from, to, opts)[0].transitionId, 'web');
    const cost = (leg: Leg) => leg.transitionId === 'lift' ? 0 : 1;
    assert.equal(world.planRoute(from, to, { ...opts, cost })[0].transitionId, 'lift');
  }
  assert.equal(world.planRoute(from, to, { movement: 'fly', transitions: [{ ...cheap, cost: 100 }] })[0].type, 'fly');
  const mid = { x: 30, y: 460 };
  assert.equal(world.planRoute(from, { x: 40, y: 460 }, { ...limits, transitions: [{ ...cheap, from: mid }] }), undefined);
});

test('builders can propose vertical and sloping connections without enabling a built-in structure', () => {
  const world = scene();
  const build = { propose: ({ from, to }: Leg) => to.y < from.y
    ? { id: from.x === to.x ? 'vine' : 'thread', cost: 3 } : null };
  const plan = (goal: typeof to) => world.planRoute(from, goal, { ...limits, build })?.[0];
  assert.equal(plan(to).transitionId, 'thread');
  assert.equal(plan(to).proposed, true);
  assert.equal(plan({ ...to, x: from.x }).transitionId, 'vine');
  assert.equal(plan({ ...to, y: 500 }), undefined);
});

test('custom offers take precedence and only enabled presets can fill a declined gap', () => {
  const world = scene();
  const plan = (propose: () => { id: string; cost: number } | null) =>
    world.planRoute(from, to, { ...limits, build: { bridgeLength: 600, bridgeRise: 400, propose } })[0];
  const thread = plan(() => ({ id: 'silk', cost: 2 }));
  assert.equal(thread.type, 'transition');
  assert.equal(thread.transitionId, 'silk');
  assert.equal(thread.transitionCost, 2);
  assert.equal(plan(() => null).type, 'bridge');
  assert.equal(plan(() => ({ id: 'silk', cost: Infinity })).type, 'bridge');
});

test('a shared polyline follows its curve and removing it interrupts the trip', () => {
  const start = { x: 0, y: 100 }, middle = { x: 100, y: 200 }, end = { x: 200, y: 100 };
  const web = { kind: 'object', owner: 'other', objectId: 'web', surface: 1, id: 8, collidable: false,
    rect: { x: 0, y: 100, width: 200, height: 100 }, shape: { type: 'polyline', points: [start, middle, end] },
    properties: { transition: true, bidirectional: true } };
  const objects = [web, { ...web, id: 9, objectId: 'decor', properties: { ...web.properties, transition: false } }];
  const world = scene(objects), transitions = world.transitions();
  assert.equal(transitions.length, 1);
  let tick: Function, result = '', here = end, velocity = { x: 0, y: 0 };
  travel({ ...world, animate(step: Function) { tick = step; return () => {}; } },
    end, start, { ...limits, speed: 100, transitions, onMotion(frame: { velocity: typeof start }) {
      velocity = frame.velocity;
    } }, (at: typeof start) => { here = at; },
    (status: string) => { result = status; });
  tick!(1, false);
  assert.deepEqual(here, middle);
  assert(velocity.x < 0 && velocity.y > 0, 'follow the sag on the way down');
  tick!(.1, false);
  assert(velocity.x < 0 && velocity.y < 0, 'face uphill beyond the sag');
  const last = here;
  objects.shift();
  tick!(.1, false);
  assert.equal(result, 'unreachable');
  assert.deepEqual(here, last);
});

test('a moving obstacle above a sagging cable does not interrupt the rider', () => {
  const start = { x: 0, y: 100 }, goal = { x: 200, y: 100 };
  const transitions = [{ id: 'sag', from: start, to: goal, cost: 0,
    sample: (t: number) => ({ x: t * 200, y: 100 + 400 * t * (1 - t) }) }];
  let tick: Function, here = start, steps = 0;
  let walls: unknown[] = [];
  travel({ ...scene(), animate(step: Function) { tick = step; return () => {}; }, getWorld: () => walls, query: () => walls },
    start, goal, { movement: 'fly', speed: 100, dynamicObstacles: true, transitions, onStep: () => steps++ },
    (at: typeof start) => { here = at; }, () => {});
  tick!(.5, false);
  walls = [{ kind: 'window', id: 5, rect: { x: 95, y: 140, width: 10, height: 20 } }];
  tick!(.5, false);
  assert.deepEqual(here, { x: 100, y: 200 });
  assert.equal(steps, 1);
});
