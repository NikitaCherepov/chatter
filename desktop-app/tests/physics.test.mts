import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { createPhysics } from '../src/interactive/physics';

const physics: typeof createPhysics = createRequire(import.meta.url)('../src/interactive/physics').createPhysics;
const circle = (x: number, y: number) => ({ type: 'circle' as const, x, y, radius: 10 });
const zero = { x: 0, y: 0 };
const near = (a: number, b: number, tolerance = .01) => assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`);

test('a contact exchanges momentum once and an off-center impulse spins the body', () => {
  const p = physics({ gravity: zero });
  const a = p.body(circle(0, 0), { mass: 2, restitution: 1 }), b = p.body(circle(40, 0));
  p.impulse(a, { x: 600, y: 0 });
  const { contacts } = p.step(.1);
  assert.equal(contacts.length, 1);
  near(contacts[0].impulse, 400);
  near(a.velocity.x, 100);
  near(b.velocity.x, 400);
  p.impulse(a, { x: 0, y: 100 }, { x: a.x + 10, y: 0 });
  near(a.spin, 10);
  p.step(30);
  near(a.angle, 1); // long pause only advances 100 ms
});

test('friction carries a box, which sleeps at rest and wakes when its support disappears', () => {
  const p = physics();
  const box = p.body({ type: 'rect', x: -10, y: -10, width: 20, height: 20 });
  const floor = p.body({ type: 'rect', x: -200, y: 100, width: 400, height: 10 },
    { type: 'kinematic', velocity: { x: 50, y: 0 } });
  for (let i = 0; i < 60; i++) p.step(1 / 60);
  near(box.velocity.x, 50, .1);
  near(box.y, 90, .1);
  floor.velocity.x = 0;
  for (let i = 0; i < 90; i++) p.step(1 / 60);
  assert.ok(box.sleeping);
  p.remove(floor);
  p.step(.1);
  assert.ok(!box.sleeping && box.y > 94);
  assert.throws(() => p.impulse(floor, zero));
});

test('a static body released from an idle scene responds to the first impulse', () => {
  const p = physics(), b = p.body(circle(0, 0), { type: 'static' });
  p.step(.1);
  b.type = 'dynamic';
  p.impulse(b, { x: 10, y: 0 });
  p.step(.1);
  near(b.x, 1);
  assert.ok(b.y > 0);
});

test('a pendulum uses the network clock and a loaded rope can break on contact', () => {
  function swing(fps: number) {
    const p = physics(), pin = p.pin(zero), bob = p.body(circle(100, 0));
    p.link(pin, bob);
    for (let i = 0; i < fps; i++) p.step(1 / fps);
    near(Math.hypot(bob.x, bob.y), 100);
    assert.ok(bob.x < 0);
    return bob.y;
  }
  near(swing(30), swing(144));
  const p = physics({ gravity: zero }), pin = p.pin(zero), load = p.body(circle(0, 60));
  p.rope(pin, load, { segments: 3, breakRatio: 1.05 });
  p.body(circle(0, 39), { velocity: { x: 0, y: 800 } });
  assert.ok(p.step(.1).broken.length > 0);
  assert.equal(p.step(.1).broken.length, 0);
});

test('a loose ball loads a cord of linked circles without being tied to it', () => {
  function sag(loaded: boolean) {
    const p = physics({ damping: 3 }), cord = [p.pin({ x: 0, y: 80 })];
    for (let x = 10; x < 120; x += 10)
      cord.push(p.body({ ...circle(x, 80), radius: 5 }, { mass: .4 }));
    cord.push(p.pin({ x: 120, y: 80 }));
    for (let i = 1; i < cord.length; i++) p.link(cord[i - 1], cord[i], { length: 10.4 });
    const ball = loaded && p.body({ ...circle(60, 20), radius: 14 }, { mass: 3 });
    for (let i = 0; i < 180; i++) p.step(1 / 60);
    if (ball) near(cord[6].y - ball.y, 19, 1);
    return cord[6].y;
  }
  assert.ok(sag(true) > sag(false) + 2);
});

test('shape validation, rotation and a sloping stroke share the public collision format', () => {
  const p = physics();
  assert.throws(() => p.body(circle(0, 0), { mass: 0 }));
  assert.throws(() => p.step(NaN));
  assert.equal(p.points.length, 0);
  const ball = p.body(circle(0, 0));
  p.body({ type: 'polyline', points: [{ x: -100, y: 0 }, { x: 100, y: 100 }], width: 3 }, { type: 'static' });
  for (let i = 0; i < 30; i++) p.step(1 / 60);
  assert.ok(ball.x > 0 && ball.spin > 0);
  const box = p.body({ type: 'rect', x: 40, y: 0, width: 20, height: 10 }, { angle: Math.PI / 2 });
  assert.equal(p.shape(box).type, 'polygon');
  p.clear();
  assert.equal(p.points.length + p.bodies.length, 0);
  assert.throws(() => p.shape(box));
});
