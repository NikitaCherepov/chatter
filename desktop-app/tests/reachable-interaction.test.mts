import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { effectWorld } = createRequire(import.meta.url)('../src/interactive/effect-world');
const from = { x: 0, y: 300 };
const size = { width: 20, height: 30 };
const scene = (objects: unknown[], displays?: () => unknown[]) =>
  effectWorld(() => objects, () => () => {}, [], async () => {}, undefined, displays).world;
function seat(id: number, x: number, y = 300, width = 40, action = 'sit') {
  const objectId = String(id);
  return { id, kind: 'object', owner: 'bar', peer: 'bar', objectId, rect: { x, y, width, height: 8 },
    properties: { interactions: { objectId, channel: 'spatial.bar', actions: [action] } } };
}

test('reachable interaction skips a narrow seat and uses intermediate platforms', () => {
  const narrow = seat(1, 35, 300, 12), upper = seat(2, 180, 200), step = seat(3, 60, 250, 70, 'stand');
  const world = scene([step, upper, narrow]);
  const options = { reachable: true, maxJumpHeight: 80, maxJumpDistance: 180, size };
  assert.equal(world.nearestInteraction(from, 'sit', 35), narrow);
  assert.equal(world.nearestInteraction(from, 'sit', { radius: 34 }), undefined);
  assert.equal(world.canReach(from, upper, options), false);
  assert.equal(world.nearestInteraction(from, 'sit', options), upper);
  assert.equal(world.nearestInteraction(from, 'sit', { ...options, allowIntermediateSurfaces: false }), undefined);
});

test('geometric lookup skips planning and reachable lookup stops at the first viable offer', () => {
  const a = seat(1, 40), b = seat(2, 80), c = seat(3, 120);
  let geometryReads = 0;
  const world = scene([c, b, a, { ...seat(4, 10), visible: false }, { ...seat(5, 15), collidable: false },
    seat(6, 20, 300, 40, 'stand')], () => { geometryReads++; return []; });
  const tried: number[] = [];
  const options = { movement: 'direct', size, cost: ({ to }: { to: typeof from }) => {
    tried.push(to.x);
    return to.x === 60 ? Infinity : 1;
  } };
  assert.equal(world.nearestInteraction(from, 'sit', options).id, 5);
  assert.equal(world.nearestInteraction(from, 'sit', { ...options, reachable: true, radius: 39 }), undefined);
  assert.equal(geometryReads, 0);
  assert.deepEqual(tried, []);
  assert.equal(world.nearestInteraction(from, 'sit', { ...options, reachable: true, radius: 79 }), undefined);
  assert.deepEqual(tried, [60]);
  tried.length = 0;
  assert.equal(world.nearestInteraction(from, 'sit', { ...options, reachable: true }), b);
  assert.deepEqual(tried, [60, 100]);
});

test('an explicit local seat at the current position needs no steps and can be excluded', () => {
  const here = { ...seat(1, -20), self: true }, next = seat(2, 60);
  const world = scene([next, here]);
  const options = { movement: 'direct', reachable: true, size };
  assert.deepEqual(world.planRoute(from, here, options), []);
  assert.equal(world.nearestInteraction(from, 'sit', { ...options, radius: 0 }), here);
  assert.equal(world.nearestInteraction(from, 'sit', { ...options, excludeSelf: true }), next);
});
