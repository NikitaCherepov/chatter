import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { effectWorld } = require('../src/interactive/effect-world');
const { travel } = require('../src/interactive/spatial-travel');
const platform = (id: number, x: number, y: number, width = 60, height = 1) =>
  ({ id, kind: 'ledge', rect: { x, y, width, height } });
function scene(anchors: any[], displays: any[] = [], windows: any[] = []) {
  return effectWorld(() => anchors, () => () => {}, [], async () => {}, () => windows, () => displays).world;
}
const from = { x: 0, y: 400 };
const opts = { maxJumpDistance: 200, maxJumpHeight: 100, size: { width: 20, height: 24 } };

test('continuous trajectory chooses first impact, including an apex and a lateral rebound', () => {
  const world = scene([platform(1, -30, 240), platform(2, -30, 100), platform(3, 110, 0, 1, 150)]);
  const drop = world.trajectory({ x: 0, y: 0, velocity: { x: 0, y: 0 }, gravity: 200, duration: 5, bounce: .5 });
  assert.equal(drop.duration, 1);
  assert.equal(drop.hit.anchor.id, 2);
  assert.equal(drop.velocity.y, -100);
  const resting = world.trajectory({ x: 0, y: 100, velocity: { x: 0, y: 0 }, gravity: 200, duration: 1 });
  assert.equal(resting.duration, 0);
  assert.equal(resting.point.y, 100);
  const arc = world.trajectory({ x: -100, y: 150, velocity: { x: 55, y: -200 }, gravity: 200, duration: 2 });
  assert.equal(arc.hit.edge, 'top');
  assert.equal(arc.point.y, 100);
  const side = world.trajectory({ x: 50, y: 50, velocity: { x: 100, y: 0 }, gravity: 0, duration: 1, bounce: .8, size: opts.size });
  assert.equal(side.hit.edge, 'left');
  assert.equal(side.point.x, 100);
  assert.equal(side.velocity.x, -80);
});

test('direct reach combines height and range, continuous ledges allow run-up, seams exclude gaps', () => {
  const world = scene([]);
  assert(world.canReach(from, { x: 100, y: 300 }, opts));
  assert(!world.canReach(from, { x: 120, y: 300 }, opts));
  const displays = [-200, 0].map((x, id) => ({ id, workArea: { x, y: 0, width: 200, height: 500 } }));
  const two = scene([], displays);
  assert(two.canReach({ ...from, x: -80 }, { x: 80, y: 400 }, opts));
  displays[1].workArea.x = 5;
  assert(!two.canReach({ ...from, x: -80 }, { x: 80, y: 400 }, opts));
  const goal = platform(2, 450, 350);
  const route = scene([platform(1, -20, 400, 400), goal]).planRoute(from, goal, opts);
  assert.deepEqual(route.map((l: any) => l.type), ['walk', 'jump']);
  assert.equal(route[0].to.x, 370);
});

test('a wall jump needs a real exposed wall and opt-in', () => {
  const wall = platform(1, 60, 200, 40, 200);
  const goal = { x: -20, y: 230 };
  const world = scene([wall]);
  assert(!world.canReach(from, goal, opts));
  assert.deepEqual(world.planRoute(from, goal, { ...opts, wallJump: true }).map((l: any) => l.type), ['jump', 'wallJump']);
  assert(!scene([]).canReach(from, goal, { ...opts, wallJump: true }));
});

test('particle batches reuse geometry until an update, and abort removes the frame callback', () => {
  let reads = 0;
  const anchors = [platform(1, 0, 100)];
  const runtime = effectWorld(() => { reads++; return anchors; }, () => () => {}, [], async () => {});
  const drop = { x: 20, y: 0, velocity: { x: 0, y: 200 }, duration: 1 };
  for (let i = 0; i < 50; i++) assert.equal(runtime.world.trajectory(drop).hit.anchor.id, 1);
  assert.equal(reads, 1);
  anchors.pop();
  runtime.invalidate();
  assert.equal(runtime.world.trajectory(drop).hit, undefined);
  const abort = new AbortController();
  let active = true;
  const results: string[] = [];
  travel({ ...runtime.world, animate: () => () => { active = false; } }, from, {x: 40, y: 360},
    { signal: abort.signal }, () => assert.fail('aborted before first tick'), (s: string) => results.push(s));
  abort.abort();
  assert.equal(active, false);
  assert.deepEqual(results, ['cancelled']);
});

test('the owning clock reacquires goals, cancels cleanly and stops at unavailable supports', () => {
  const goal = platform(3, 400, 250);
  const anchors = [platform(1, 120, 350), platform(2, 260, 300), goal];
  const world = scene(anchors);
  assert(!world.canReach(from, goal, opts));
  assert(!world.planRoute(from, goal, { ...opts, cost: () => Infinity }));
  const run = (fps: number, action: () => void) => {
    let tick: Function | undefined, result: string | undefined, last: any;
    const owner = { ...world, animate(step: Function) { tick = step; return () => { tick = undefined; }; } };
    const stop = travel(owner, from, goal, opts, (p: any) => { last = p; }, (value: string) => { result = value; });
    tick!(1 / fps, false);
    action();
    for (let i = 0; i < fps * 5 && tick; i++) tick(1 / fps, false);
    assert(!tick);
    stop();
    return { result, last };
  };
  for (const fps of [16, 60, 120]) {
    goal.rect.x = 400;
    assert.deepEqual(run(fps, () => { goal.rect.x += 12; }), { result: 'arrived', last: { x: 442, y: 250 } });
  }
  assert.equal(run(60, () => anchors.splice(1, 1)).result, 'unreachable');
});
