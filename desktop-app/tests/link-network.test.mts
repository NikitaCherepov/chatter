import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { createNetwork } from '../src/interactive/link-network';
const { effectWorld } = createRequire(import.meta.url)('../src/interactive/effect-world');
const world = effectWorld(() => [], () => () => {}, [], async () => {}).world;
const network: typeof createNetwork = world.createNetwork;

test('shape memory restores the initial pose after a grab, independently of render rate', () => {
  for (const fps of [30, 60, 144]) {
    const net = network({ gravity: { x: 0, y: 0 }, damping: 10, shapeMemory: 0.03 });
    const point = net.point({ x: 20, y: 60 });
    net.link(net.pin({ x: 20, y: 0 }), point);
    net.bind(point, { x: 80, y: 0 });
    net.step(1 / fps);
    assert.equal(point.x, 80);
    net.bind(point, null);
    for (let i = 0; i < fps * 2; i++) net.step(1 / fps);
    assert.ok(Math.hypot(point.x - 20, point.y - 60) < 0.1);
  }
  for (const shapeMemory of [-1, 1.1, NaN]) assert.throws(() => network({ shapeMemory }), RangeError);
});

test('a pinned chain sags, carries weight and swings independently of render rate', () => {
  function simulate(fps: number, mass: number) {
    const web = network();
    const a = web.pin({ x: 0, y: 0 }), b = web.pin({ x: 200, y: 0 });
    const rope = web.rope(a, b, { segments: 10, length: 216 });
    rope[5].mass = mass;
    for (let i = 0; i < fps; i++) web.step(1 / fps);
    const y = rope[5].y;
    web.impulse(rope[5], { x: 0, y: -300 });
    for (let i = 0; i < fps; i++) web.step(1 / fps);
    assert.deepEqual([a.x, a.y, b.x, b.y], [0, 0, 200, 0]);
    assert(y > 0 && y !== rope[5].y);
    return y;
  }
  const sag = simulate(30, 1);
  assert.equal(sag, simulate(144, 1));
  assert(simulate(60, 12) > sag);
});

test('a load transfers between strands through a shared cross-link', () => {
  const net = network({ gravity: { x: 0, y: 0 } });
  const strand = (y: number) => net.rope(net.pin({ x: 0, y }), net.pin({ x: 120, y }), { segments: 6 });
  const top = strand(0), bottom = strand(40);
  net.link(top[3], bottom[3]);
  net.impulse(bottom[3], { x: 0, y: 300 });
  net.step(.025);
  assert(top[3].y > 0);
  assert(Math.abs(bottom[3].y - top[3].y - 40) < .1);
  assert.throws(() => net.rope(top[0], bottom[0], { stiffness: -1 }));
  assert.equal(net.points.length, 14);
});

test('moving pins can disappear, return, detach, break a link once and be cleared', () => {
  const net = network(), source = { current: { x: 0, y: 0 } as { x:number; y:number } | null };
  const a = net.pin(source), b = net.pin({ x: 100, y: 0 });
  const link = net.link(a, b, { breakRatio: 1.5 });
  source.current = null;
  net.step(.1);
  assert(a.y > 0);
  source.current = { x: -55, y: 0 };
  assert.deepEqual(net.step(.02), [link]);
  assert.equal(a.x, -55);
  assert(link.broken);
  assert.deepEqual(net.step(.02), []);
  net.bind(a, null);
  net.step(.02);
  assert(a.y > 0);
  assert.throws(() => net.link(a, network().point(a)));
  net.clear();
  assert.equal(net.points.length + net.links.length, 0);
  assert.throws(() => net.bind(a, source));
});
