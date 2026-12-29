import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { effectWorld, prepareExternalControls } = require('../src/interactive/effect-world');
const { travel } = require('../src/interactive/spatial-travel');
const { traveller } = require('../src/interactive/linear-route');
const { positionAt } = require('../src/interactive/trajectory');
const { autoWindow } = require('../src/interactive/spatial-plane');
const platform = (id: number, x: number, y: number, width = 60, height = 1) =>
  ({ id, kind: 'ledge', rect: { x, y, width, height } });
function scene(anchors: any[], displays: any[] = [], windows: any[] = []) {
  return effectWorld(() => anchors, () => () => {}, [], async () => {}, () => windows, () => displays).world;
}
const from = { x: 0, y: 400 };
const opts = { maxJumpDistance: 200, maxJumpHeight: 100, size: { width: 20, height: 24 } };

test('stride speed, phase and braking depend on travel distance, not frame rate', () => {
  const world = scene([platform(1, -20, 400, 300)]);
  const goal = { x: 200, y: 400 };
  assert.equal(world.planRoute(from, goal, { speed: 100 })[0].duration, 2);
  for (const hz of [20, 60, 120]) {
    let tick: Function, frame: any, last = from, result = '';
    const owner = { ...world, animate(step: Function) { tick = step; return () => {}; } };
    travel(owner, from, goal, { speed: 100, acceleration: 100, strideLength: 50,
      gaits: { idle: 0, walk: 1, run: 80 }, onMotion: (value: any) => { frame = value; } },
      (p: any) => { last = p; }, (value: string) => { result = value; });
    const advance = (n: number) => { for (let i = 0; i < n; i++) tick(1 / hz, false); };
    advance(hz / 2);
    assert(Math.abs(last.x - 12.5) < 1e-6 && Math.abs(frame.velocity.x - 50) < 1e-6);
    assert.equal(frame.gait, 'walk');
    assert(Math.abs(frame.phase - .25) < 1e-6);
    advance(hz);
    assert.equal(frame.gait, 'run');
    advance(hz);
    assert(Math.abs(last.x - 187.5) < 1e-6 && Math.abs(frame.speed - 50) < 1e-6);
    advance(hz / 2 + 1);
    assert.equal(result, 'arrived');
    assert.deepEqual(last, goal);
    assert.equal(frame.gait, 'idle');
    assert.equal(frame.type, 'idle');
  }
});

test('custom acceleration ramps preserve entry speed on compatible legs and never retime a jump', () => {
  const walk = (x: number) => ({ type: 'walk', from: { x, y: 400 }, to: { x: x + 100, y: 400 },
    velocity: { x: 100, y: 0 }, gravity: 0, duration: 1 });
  const jump = { ...walk(200), type: 'jump', velocity: { x: 100, y: -100 }, gravity: 200 };
  let tick: Function, current: any, frame: any;
  const route = [walk(0), walk(100), jump];
  const stop = travel({ planRoute: (at: any) => route.slice(at.x / 100),
    animate(step: Function) { tick = step; return () => {}; } }, from, jump.to,
    { acceleration: 100, curve: (u: number) => u * u, onMotion: (value: any) => { frame = value; } },
    (p: any) => { current = p; }, () => {});
  tick!(.5, false);
  assert(Math.abs(frame.speed - 25) < 1e-6);
  tick!(1.2, false);
  assert.equal(frame.speed, 100);
  assert(current.x > 100 && current.x < 104);
  tick!(1 + .5 - (current.x - 100) / 100, false); // finish cruising, then half the jump
  assert.equal(frame.type, 'jump');
  assert(Math.abs(current.x - 250) < .02 && Math.abs(current.y - 375) < .02);
  stop();
  assert.equal(frame.type, 'idle');
});

test('auto preserves the source plane until the body leaves, and only enters an app by moving', () => {
  const win = { id: 1, visible: true, kind: 'main', rect: { x: -300, y: 0, width: 300, height: 400 } };
  const cover = { ...win, id: 2, kind: 'external' };
  const windows = [cover, win];
  const bounds = { x: -10, y: 50, width: 40, height: 40 };
  const resting = { bounds, windowId: -1 };
  assert.equal(autoWindow(windows, bounds, { bounds }), win); // granted after initial local paint
  assert.equal(autoWindow(windows, bounds, resting), undefined);
  assert.equal(autoWindow(windows, { ...bounds, x: -3 }, { bounds, windowId: 1 }), win);
  assert.equal(autoWindow(windows, { ...bounds, x: -3 }, { bounds, windowId: 1 }, 2), cover);
  const outside = { ...bounds, x: 1 };
  assert.equal(autoWindow(windows, outside, { bounds, windowId: 1 }), undefined);
  assert.equal(autoWindow(windows, bounds, { bounds: outside, windowId: -1 }), win);
  assert.equal(autoWindow([{ ...win, minimized: true }], bounds, { bounds, windowId: 1 }), undefined);
});

test('auto follows a visible desktop card on arrival without lifting over other windows', () => {
  const card = { kind: 'widget', id: 8, visible: true, rect: {x:-220, y:30, width:200, height:160} };
  const cover = { ...card, id: 9, kind: 'external' };
  const outside = {x:-300,y:40,width:30,height:30};
  const inside = {...outside,x:-230};
  const windows = [cover,card];
  assert.equal(autoWindow(windows, inside), card);
  assert.equal(autoWindow(windows, inside, {bounds:outside,windowId:-1}), card);
  assert.equal(autoWindow(windows, inside, {bounds:inside,windowId:-1}), undefined);
  assert.equal(autoWindow(windows, outside, {bounds:inside,windowId:8}), undefined);
  assert.equal(autoWindow([{...card,visible:false}],inside), undefined);
});

test('external controls keep stable edges and pins through partial and full window occlusion', () => {
  const owner = { ...platform(40, -500, 0, 460, 420), kind: 'external', visible: true, minimized: false };
  const top = { ...platform(41, -500, 0, 260, 250), kind: 'external', visible: true };
  const displays = [{ id: 1, workArea: platform(0, -500, 0, 500, 450).rect }];
  const win = [top, owner];
  const control = { ...platform(-1, -450, 200, 320, 30), kind: 'external-control', properties: { role: 'tab' }, windowId: owner.id };
  const message = { ...platform(90, -440, 220), kind: 'message-user' };
  const update = () => [...prepareExternalControls([control], win, displays), message];
  let anchors = update();
  const { world, resolveGoal } = effectWorld(() => anchors, () => () => {}, [], async () => {}, () => win, () => displays);
  const filter = { kind: control.kind, properties: control.properties, visible: true };
  const [target] = world.query(filter);
  const center = world.attach(target), right = world.attach(target, { x: .75, y: 0 });
  assert.deepEqual(target.rect, control.rect);
  assert.equal(center.reason, 'hidden');
  assert.deepEqual(right.current, { x: -210, y: 200 });
  assert.equal(world.query({ ...filter, near: { x: -310, y: 215, radius: 65 } }).length, 0);
  assert.equal(world.at(-310, 215, control.kind).length, 0);
  assert.equal(world.intersect(platform(0, -420, 200).rect).length, 0);
  const probe = { ...filter, x: -310, y: 130, size: opts.size };
  assert.equal(world.nearestSurface(probe), undefined);
  const hit = world.nearestSurface({ ...probe, searchRadius: 100 });
  assert.deepEqual(hit.point, { x: -230, y: 200 });
  const start = { x: -200, y: 120 };
  for (const movement of ['fly', 'direct', 'platformer']) {
    assert.deepEqual(world.planRoute(start, target, { ...opts, movement }).at(-1).to, hit.point);
  }
  top.rect.width = 460;
  anchors = update();
  assert.equal(right.current, null);
  assert.equal(world.query(filter).length, 0);
  assert.equal(world.query({ kind: control.kind, visible: false })[0].collidable, false);
  assert.equal(world.query({ kind: message.kind, visible: true })[0], message);
  assert.equal(world.nearestSurface({ ...probe, searchRadius: 300 }), undefined);
  assert.equal(world.planRoute(start, target, { movement: 'fly' }), undefined);
  assert.equal(resolveGoal(target), undefined);
  top.visible = false;
  anchors = update();
  assert.deepEqual(center.current, { x: -290, y: 215 });
  owner.minimized = true;
  anchors = update();
  assert.equal(center.reason, 'minimized');
  assert.equal(world.query(filter).length, 0);
  win.pop();
  anchors = update();
  assert.equal(center.reason, 'window-missing');
  assert.equal(world.query(filter).length, 0);
});

test('nearest window edge finds room for the whole body beyond the foreground app', () => {
  const main = { ...platform(1, 0, 0, 400, 400), kind: 'main', visible: true };
  const back = { ...platform(2, 100, 100, 200, 200), kind: 'external', visible: true };
  const right = { ...back, id: 3, rect: { x: 420, y: 120, width: 180, height: 240 } };
  const windows = [main, back, right];
  const world = scene([], [{ id: 1, workArea: platform(0, 0, 0, 700, 400).rect }], windows);
  const probe = { x: 250, y: 270, size: opts.size };
  const hit = world.nearestWindowEdge(probe);
  assert.equal(hit.anchor.windowId, right.id);
  assert.deepEqual(hit.point, { x: 430, y: 120 });
  assert.equal(world.nearestWindowEdge({ ...probe, maxDistance: hit.distance - 1 }), undefined);
  assert.equal(world.nearestSurface({ ...probe, kind: 'window' }), undefined);
  main.rect.width = 530;
  const partial = world.nearestWindowEdge(probe);
  assert.deepEqual(partial.point, { x: 540, y: 120 });
  const route = world.planRoute(probe, partial.anchor, { movement: 'fly', size: opts.size });
  assert.deepEqual(route.at(-1).to, partial.point);
  main.rect.width = 581;
  assert.equal(world.nearestWindowEdge(probe), undefined);
  const side = world.nearestWindowEdge({ ...probe, edge: 'right' });
  assert.equal(side.anchor.id, right.id);
  const wall = world.planRoute({ x: 650, y: 200 }, side.anchor, { movement: 'fly', size: opts.size, edge: side.edge });
  assert.deepEqual(wall.at(-1).to, { x: 610, y: 252 });
});

test('a flight between displays reacquires a partly covered window and ignores a ledge without headroom', () => {
  const displays = [-400, 0].map((x, id) => ({ id, workArea: platform(0, x, 0, 400, 400).rect }));
  const main = { ...platform(1, -400, 0, 460, 400), kind: 'main', visible: true };
  const top = { ...platform(2, -180, 8, 100, 75), kind: 'external', visible: true };
  const target = { ...top, id: 3, rect: { x: 10, y: 120, width: 160, height: 210 } };
  const windows = [top, main, target];
  const { world, resolveGoal } = effectWorld(() => [], () => () => {}, [], async () => {}, () => windows, () => displays);
  const start = { x: -150, y: 110 };
  const hit = world.nearestWindowEdge({ ...start, size: opts.size });
  assert.equal(hit.anchor.id, target.id);
  let tick: Function | undefined, result: string | undefined, last = start;
  const owner = { ...world, resolveGoal, animate(step: Function) { tick = step; return () => { tick = undefined; }; } };
  travel(owner, start, hit.anchor, { movement: 'fly', size: opts.size },
    (p: typeof start) => { last = p; }, (value: string) => { result = value; });
  tick!(.05, false);
  target.rect.x -= 50;
  for (let i = 0; i < 50 && tick; i++) tick(.05, false);
  assert.equal(result, 'arrived');
  assert.deepEqual(last, { x: 70, y: 120 });
  Object.assign(target, { minimized: true });
  assert.equal(world.nearestWindowEdge({ ...start, size: opts.size }), undefined);
});

test('crawl follows the perimeter and reports each contact normal, never cuts through a wall', () => {
  const support = platform(1, 0, 200, 200, 120);
  const world = scene([support]);
  const options = { ...opts, movement: 'crawl', edge: 'right', speed: 100 };
  const start = { x: 40, y: 200 };
  const legs = world.planRoute(start, support, options);
  assert.deepEqual(legs.map((l:any) => l.edge), ['top', 'right']);
  assert.deepEqual(legs[0].to, { x: 210, y: 200 });
  assert.deepEqual(legs[1].normal, { x: 1, y: 0 });
  assert.equal(legs[0].duration, 1.7);
  assert(!world.canReach(start, support, options));
  assert(world.canReach(start, {x: 150,y: 200}, options));
  assert(!world.planRoute(start, { x: 340, y: 270 }, options));
});

test('fly detours around an obstacle with room for its body and respects gaps between displays', () => {
  const world = scene([platform(1, 100, 100, 100, 100)]);
  const options = { ...opts, movement: 'fly', kind:'ledge' };
  const a = {x: 0, y: 160}, b = {x: 300, y: 160};
  assert(!world.canReach(a,b,options));
  const legs = world.planRoute(a,b,options);
  assert.deepEqual(legs.map((l:any)=>l.to), [{x:90,y:100},{x:210,y:100},b]);
  const monitors = [0, 200].map((x, id) => ({id,workArea:{x,y:0,width:150,height:400}}));
  assert(!scene([],monitors).planRoute({x:40,y:100},b,options));
});

test('dynamic flight replans only for an obstacle on the remaining swept body', () => {
  const blocker = { ...platform(8, 160, 240, 40, 30), kind: 'object', objectId: 'gate', properties: { solid: true } };
  const actor = { ...blocker, self: true, id: 9, objectId: 'bird', rect: { x: -10, y: 136, width: 20, height: 24 } };
  let items = [actor, blocker], plans = 0, checks = 0, result = '', tick: Function;
  const { world } = effectWorld(() => items, () => () => {}, [], async () => {}, () => [], () => []);
  const control = {
    getWorld: () => items,
    query: (filter: any) => { checks++; return world.query(filter); },
    planRoute: (...args: any[]) => { plans++; return world.planRoute(...args); },
    animate(step: Function) { tick = step; return () => {}; },
  };
  const goal = { x: 300, y: 160 };
  const options = { ...opts, movement: 'fly', speed: 100, acceleration: 400, dynamicObstacles: true,
    excludeSelf: false, [traveller]: 'bird', properties: { solid: true } };
  let pos = { x: 0, y: 160 };
  travel(control, pos, goal, options, (p: any) => { pos = p; }, (v: string) => { result = v; });
  for (let i = 0; i < 50; i++) tick!(.02, false);
  assert.equal(checks, 0);
  const across = { ...blocker, rect: { ...blocker.rect, y: 112 } }; // clips the head but not the feet
  for (const extra of [{ ...across, visible: false }, { ...across, collidable: false },
    { ...across, properties: { solid: false } }, { ...across, rect: { ...across.rect, x: 0 } }]) {
    items = [actor, extra];
    tick!(.02, false);
    assert.equal(plans, 1);
  }
  items = [actor, across];
  const before = pos;
  tick!(.02, false);
  assert.equal(plans, 2);
  assert(pos.y > before.y && pos.x - before.x > 1.8);
  for (let i = 0; i < 240 && !result; i++) {
    items = [...items];
    tick!(.02, false);
    if (pos.x > 150 && pos.x < 210) assert(pos.y >= 166);
  }
  assert.equal(result, 'arrived');
  assert.deepEqual(pos, goal);
});

test('explicit local destination does not add other local obstacles', () => {
  const local = { ...platform(1, 200, 200), kind: 'object', objectId: 'seat', self: true };
  const world = scene([local, { ...local, id: 2, objectId: 'actor', rect: { x: 40, y: 120, width: 40, height: 140 } }]);
  const start = { x: 60, y: 200 };
  assert.equal(world.planRoute(start, local, { movement: 'fly' }).length, 1);
  assert.equal(world.planRoute(start, local, { movement: 'fly', excludeSelf: true }), undefined);
  assert.equal(world.planRoute(start, local, { movement: 'fly', excludeSelf: false, [traveller]: 'actor' }).length, 1);
});

test('a moving window can trigger repeated detours without consuming the leg budget', () => {
  const win = { ...platform(8, 530, 180, 130, 200), kind: 'external', visible: true };
  const world = scene([], [], [win]);
  let result = '', plans = 0, tick: Function;
  const control = { ...world, animate(step: Function) { tick = step; return () => {}; } };
  travel(control, { x: 20, y: 200 }, { x: 600, y: 200 }, { speed: 100, movement: 'fly',
    dynamicObstacles: true, onStep: () => plans++ }, () => {}, (r: string) => { result = r; });
  tick!(.01, false);
  win.rect.x = 510; // Still encloses the goal. The actor can enter that window.
  tick!(.01, false);
  assert.equal(plans, 1);
  win.rect.x = 350;
  for (let i = 0; i < 90; i++) {
    win.rect.x -= .1;
    win.rect.y -= .1;
    tick!(1 / 60, false);
  }
  assert(plans > 64);
  for (let i = 0; i < 500 && !result; i++) tick!(1 / 60, false);
  assert.equal(result, 'arrived');
});

const direct = { movement: 'direct', arcHeight: 40, speed: 500, size: opts.size };

test('direct travel crosses a message in one arc above the sloping line between endpoints', () => {
  const bubble = { ...platform(1, 150, 140, 100, 200), kind: 'message-user' };
  const to = { x: 400, y: 100 };
  const legs = scene([bubble]).planRoute(from, to, direct);
  assert.equal(legs.length, 1);
  assert.deepEqual(legs[0].to, to);
  assert.equal(legs[0].duration, 1);
  assert.deepEqual(positionAt(from, legs[0], .5), { x: 200, y: 210 });
  assert.equal(scene([]).planRoute(from, to, { ...direct, cost: () => -1 }), undefined);
  const [hop] = scene([]).planRoute(from, from, direct);
  assert.deepEqual(positionAt(from, hop, hop.duration / 2), { x: 0, y: 360 });
});

test('direct travel follows scrolling without restarting the arc and stops on a missing message', () => {
  for (const removed of [false, true]) {
    const goal = { ...platform(1, 490, 400, 20, 50), kind: 'message-assistant' };
    const anchors = [goal];
    const { world, resolveGoal } = effectWorld(() => anchors, () => () => {}, [], async () => {});
    let tick: Function | undefined, result: string | undefined, last = from, steps = 0;
    const owner = { ...world, resolveGoal, animate(step: Function) { tick = step; return () => { tick = undefined; }; } };
    travel(owner, from, goal, { ...direct, onStep: () => steps++ },
      (p: typeof from) => { last = p; }, (value: string) => { result = value; });
    tick!(.25, false);
    anchors[0] = { ...goal, rect: { ...goal.rect, y: 320 } };
    tick!(.25, false);
    assert.deepEqual(last, { x: 250, y: 320 });
    if (removed) anchors.pop();
    else anchors[0].rect = { ...goal.rect, x: -10 }; // destination crosses the takeoff point
    tick!(.25, false);
    if (!removed) {
      assert.deepEqual(last, { x: 0, y: 370 });
      anchors[0].rect = { ...goal.rect, y: 240 };
      tick!(.25, false);
    }
    assert.equal(result, removed ? 'unreachable' : 'arrived');
    assert.deepEqual(last, removed ? { x: 250, y: 320 } : { x: 500, y: 240 });
    assert.equal(steps, 1);
    assert(!tick);
  }
});

test('a flight rechecks work areas when a stationary destination leaves the desktop', () => {
  const workArea = { x: 0, y: 0, width: 900, height: 800 };
  const world = scene([], [{ id: 1, workArea }]);
  let tick: Function, result: string | undefined;
  travel({ ...world, animate(step: Function) { tick = step; return () => {}; } },
    {x: 30, y: 300}, {x: 530, y: 300}, direct, () => {}, (value: string) => { result = value; });
  tick!(.25, false);
  workArea.width = 210;
  tick!(.75, false);
  assert.equal(result, 'unreachable');
});

test('a flight can leave an enclosing window and land on a dialog over a message', () => {
  const main = { ...platform(1, 50, 50, 900, 600), kind: 'main', visible: true };
  const dialog = { ...platform(2, 150, 150, 700, 400), kind: 'settings' };
  const message = { ...platform(3, 380, 120, 200, 80), kind: 'message-user' };
  const world = scene([dialog, message], [], [main]);
  const fly = { ...opts, movement: 'fly' };
  const start = { x: 510, y: 460 };
  assert.ok(world.planRoute(start, world.query({ kind: 'window' })[0], fly));
  assert.ok(world.planRoute(start, dialog, fly));
  assert.equal(world.planRoute(start, dialog, { ...fly, kind: 'message-user' }), undefined);
});

test('crawl works for a point, respects coincident corners and avoids shared display seams', () => {
  const displays = [0, 300].map((x, id) => ({id, workArea:{x,y:0,width:300,height:400}}));
  const world = scene([], displays);
  const opts = { movement:'crawl', kind:'display' };
  assert(world.canReach({x:0,y:20},{x:0,y:80},opts));
  assert(!world.canReach({x:300,y:20},{x:300,y:80},opts));
  const repeated = scene([platform(2, 0, 100, 100, 100), platform(3, 0, 100, 100, 100)]);
  assert.equal(repeated.planRoute({x:50,y:100},{x:100,y:180},{...opts,kind:'ledge'}).length,2);
});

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

test('builders can climb beside a window, use its roof and bridge a gap', () => {
  const roof = { ...platform(7, 130, 180, 240, 200), kind: 'external', visible: true };
  const display = { id: 1, workArea: { x: 0, y: 0, width: 900, height: 500 } };
  const start = { x: 50, y: 500 }, end = { x: 680, y: 180 };
  const world = scene([], [display], [roof]);
  const build = { ladderHeight: 350, bridgeLength: 330 };
  assert.equal(world.planRoute(start, end, opts), undefined);
  const route = world.planRoute(start, end, { ...opts, build, cost: (s: any) =>
    s.type === 'ladder' && s.from.x > 400 ? Infinity : s.duration });
  assert.deepEqual(route.map((l: any) => l.type), ['walk', 'ladder', 'walk', 'walk', 'bridge']);
  assert.equal(route[1].to.x, 120);
  assert.equal(route[1].to.y, roof.rect.y);
  assert.equal(route.at(-1).to.x, end.x);
  assert.equal(world.planRoute(start, end, { ...opts, build: { ...build, ladderHeight: 319 } }), undefined);
});

test('a builder uses a window roof instead of running a ladder through its interior', () => {
  const roof = { ...platform(7, 120, 300, 200, 100), kind: 'external', visible: true };
  const display = { id: 1, workArea: { x: 0, y: 0, width: 900, height: 500 } };
  const route = scene([], [display], [roof]).planRoute({ x: 20, y: 500 }, { x: 200, y: 130 },
    { ...opts, build: { ladderHeight: 400 } });
  assert.deepEqual(route.filter((s: any) => s.type === 'ladder').map((s: any) => s.to.y), [300, 130]);
});

test('a full body clears a staggered desktop seam in both directions', () => {
  const world = scene([], [
    { id: 1, workArea: { x: -1920, y: 351, width: 1920, height: 1040 } },
    { id: 2, workArea: { x: 0, y: 0, width: 2560, height: 1400 } },
  ]);
  const left = { x: -240, y: 1391 }, right = { x: 341, y: 1400 };
  for (const [a, b] of [[left, right], [right, left]]) {
    const route = world.planRoute(a, b, { ...opts, size: { width: 32, height: 44 } });
    assert.deepEqual(route.map((s: any) => s.type), ['walk', 'jump', 'walk']);
    assert.deepEqual(route.at(-1).to, b);
    assert.equal(world.planRoute(a, b, { ...opts, maxJumpDistance: 19 }), undefined);
  }
});

test('construction respects drop limits, excluded surfaces, prices and monitor gaps', () => {
  const build = { ladderHeight: 400, bridgeLength: 500, bridgeRise: 20 };
  const options = { ...opts, build, maxDrop: 40 };
  const floor = { x: 0, y: 500 };
  assert.equal(scene([]).planRoute(from, floor, options)[0].type, 'ladder');
  assert.equal(scene([]).planRoute(from, floor, { ...opts, maxDrop: 40 }), undefined);
  const across = { x: 410, y: 400 };
  const world = scene([platform(2, 170, 400, 80)]);
  assert(world.planRoute(from, across, { ...options, cost: (s: any) => s.type === 'bridge' ? Infinity : 1 })
    .every((s: any) => s.type !== 'bridge'));
  assert.equal(world.planRoute(from, across, { ...options, build: { ...build, platform: () => false } })[0].type, 'bridge');
  const displays = [-40, 260].map((x, id) => ({ id, workArea: { x, y: 0, width: 240, height: 600 } }));
  assert.equal(scene([], displays).planRoute(from, across, options), undefined);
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

test('flight turns from its current position and stops immediately if the destination disappears', () => {
  const goal = platform(1, 300, 400);
  const anchors = [goal];
  const world = scene(anchors);
  let tick: Function | undefined, result: string | undefined, last = from;
  let plans = 0, steps = 0;
  const owner = {
    resolveGoal: () => anchors[0]?.rect,
    planRoute(...args: any[]) { plans++; return world.planRoute(...args); },
    animate(step: Function) { tick = step; return () => { tick = undefined; }; },
  };
  travel(owner, from, goal, { movement: 'fly', speed: 100, onStep: () => steps++ },
    (p: typeof from) => { last = p; }, (value: string) => { result = value; });
  tick!(.05, false);
  tick!(.05, false);
  assert.equal(plans, 1);
  assert.equal(last.x, 10);
  // Drag the target across the actor, then keep moving it for more than 64 frames.
  for (let i = 0; i < 80; i++) {
    goal.rect.x = -500 - i;
    tick!(.05, false);
    assert.equal(last.x, 5 - i * 5);
  }
  assert.equal(steps, 1);
  anchors.pop();
  tick!(.05, false);
  assert.equal(result, 'unreachable');
  assert.equal(last.x, -390);
  assert(!tick);
});

test('retargeting keeps velocity and phase, turns through a waypoint without stopping', () => {
  const world = scene([]);
  const frames: any[] = [], results: string[] = [], steps: any[] = [];
  let tick: Function, last = from;
  const owner = { ...world, animate(step: Function) { tick = step; return () => {}; } };
  const opts = { movement: 'direct', speed: 100, acceleration: 100, inertia: 1, turnRadius: 40,
    onStep: (leg: any) => steps.push(leg.to), onMotion: (value: any) => frames.push(value) };
  const move = (p: any) => { last = p; };
  const finish = (result: string) => results.push(result);
  const old = travel(owner, last, { x: 300, y: 400 }, opts, move, finish);
  tick!(1.2, false);
  assert(Math.abs(last.x - 70) < 1e-6);
  const handoff = old.handoff();
  assert.equal(frames.length, 1);
  const goal = { x: 220, y: 560 }, via = { x: 70, y: 550 };
  travel(owner, handoff.feet, goal, { ...opts, waypoints: [via] }, move, finish, handoff);
  tick!(.016, false);
  assert(frames[1].velocity.x > 98 && frames[1].phase > .875);
  let nearest = Infinity;
  for (let i = 0; i < 500 && results.length < 2; i++) {
    tick!(.01, false);
    const d = Math.hypot(last.x - via.x, last.y - via.y);
    nearest = Math.min(d, nearest);
    if (d < 5) assert(frames.at(-1).speed > 99);
  }
  assert(nearest < 1);
  assert.deepEqual(results, ['cancelled', 'arrived']);
  assert.deepEqual(steps.slice(1), [via, goal]);
  assert.deepEqual(last, goal);
  assert.equal(frames.filter(f => f.type === 'idle').length, 1);
});

test('direct steering rejects incompatible or unsafe turns before the first move', () => {
  const display = { id: 1, workArea: { x: 0, y: 0, width: 500, height: 500 } };
  const owner = { ...scene([], [display]), animate(step: Function) { tick = step; return () => {}; } };
  let tick: Function, result: any;
  const run = (options: any) => {
    travel(owner, { x: 5, y: 100 }, { x: 5, y: 300 }, { size: { width: 10, height: 10 }, ...options },
      () => assert.fail('unsafe motion'), (value: string, err: any) => { result = err ?? value; },
      { velocity: { x: -100, y: 0 }, phase: 0 });
    tick!(.02, false);
    return result;
  };
  assert.equal(run({ movement: 'direct', turnRadius: 60 }), 'unreachable');
  assert(run({ movement: 'crawl', turnRadius: 60 }) instanceof RangeError);
  assert(run({ movement: 'direct', waypoints: [{ x: 15, y: 20 }], arcHeight: 40 }) instanceof RangeError);
});
