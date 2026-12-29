import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const { WorldObjects } = createRequire(import.meta.url)('../src/renderer/lib/world-objects') as typeof import('../src/renderer/lib/world-objects');

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const bounds = { x: -40, y: 0, width: 20, height: 10 };
const spec = { id: 'buddy', bounds, properties: { species: 'cat' } };
function controller(world: InstanceType<typeof WorldObjects>, surface: number, widget?: import('../src/main/widget-native-tools-types').WidgetIdentity) {
  const messages: any[][] = [];
  const port = { postMessage: ({ worldObjects }: any) => messages.push(worldObjects) } as unknown as MessagePort;
  return { ...world.connect(port, surface, widget), messages, read: () => messages.at(-1)! };
}

test('world objects batch movement, keep identity scoped to a controller and clear on disconnect', async () => {
  const world = new WorldObjects();
  const a = controller(world, 7);
  assert.deepEqual(a.read(), []);
  a.update(spec);
  a.update({ ...spec, bounds: { ...bounds, x: 1, hidden: true }, owner: 'forged', surface: 42, kind: 'widget' });
  await tick();
  assert.equal(a.messages.length, 2);
  const [cat] = a.read();
  assert.equal(cat.kind, 'object');
  assert.equal(cat.surface, 7);
  assert.notEqual(cat.owner, 'forged');
  assert.equal(cat.self, true);
  assert.equal(cat.objectId, 'buddy');
  assert.deepEqual(cat.rect, { ...bounds, x: 1 });
  const b = controller(world, 7);
  assert.equal(b.read()[0].self, false);
  b.update({ ...spec, owner: cat.owner, self: false });
  a.update(spec);
  await tick();
  assert.deepEqual(b.read().map(obj => obj.self), [false, true]);
  assert.deepEqual(a.read().map(obj => obj.self), [true, false]);
  assert.equal(a.read()[0].id, cat.id);
  assert.notEqual(b.read()[1].id, cat.id);
  assert.notEqual(b.read()[1].owner, cat.owner);
  a.update(spec);
  await tick();
  assert.equal(a.messages.length, 3);
  b.update({ id: 'buddy', owner: cat.owner, remove: true });
  await tick();
  assert.deepEqual(b.read().map(obj => obj.id), [cat.id]);
  a.dispose();
  a.update(spec);
  await tick();
  assert.deepEqual(b.read(), []);
  b.dispose();
});

test('objects use the controller channel even when registration follows the first frame', async () => {
  const world = new WorldObjects();
  const widget = { name: 'Pond', projectId: 'pond', instanceId: 'east' };
  const a = controller(world, 7, widget), b = controller(world, 7, { ...widget, instanceId: 'west' });
  a.update({ ...spec, peer: 'wrong', instanceId: 'west' });
  await tick();
  const old = b.read()[0];
  assert.equal(old.peer, undefined);
  assert.equal(old.instanceId, 'east');
  a.setPeer('one');
  await tick();
  assert.equal(b.read()[0].id, old.id);
  assert.equal(b.read()[0].peer, 'one');
  b.setPeer('two');
  b.update(spec);
  a.update({ ...spec, bounds: { ...bounds, x: 15 }, peer: 'two' });
  await tick();
  assert.deepEqual(b.read().map(x => [x.peer, x.instanceId]), [['one', 'east'], ['two', 'west']]);
  a.dispose();
  a.setPeer('late');
  await tick();
  assert.deepEqual(b.read().map(x => x.peer), ['two']);
  b.dispose();
});

test('world rejects invalid bounds, non-JSON and excessive public data without replacing the last good object', async () => {
  const a = controller(new WorldObjects(), 1);
  a.update(spec);
  await tick();
  const cyclic: any = {};
  cyclic.loop = cyclic;
  for (const properties of [cyclic, { n: NaN }, { long: 'x'.repeat(16384) }, [], { map: new Map() }])
    a.update({ ...spec, properties });
  for (const patch of [{ x: Infinity }, { x: -1000001 }, { y: NaN }, { width: 0 }, { height: -1 }])
    a.update({ ...spec, bounds: { ...bounds, ...patch } });
  await tick();
  assert.equal(a.messages.length, 2);
  for (let i = 0; i < 257; i++) a.update({ ...spec, id: String(i) });
  a.update({ ...spec, collidable: false });
  await tick();
  assert.equal(a.read().length, 256);
  assert.equal(a.read()[0].collidable, false);
  a.dispose();
});

test('dense worlds retain the aggregate properties budget and release it on removal', async () => {
  const a = controller(new WorldObjects(), 1);
  const large = { ...spec, properties: { data: 'x'.repeat(16200) } };
  for (let i = 0; i < 65; i++) a.update({ ...large, id: String(i) });
  await tick();
  assert.equal(a.read().length, 64);
  a.update({ id:'1', remove:true });
  a.update({ ...large, id:'64' });
  await tick();
  assert.equal(a.read().at(-1).objectId, '64');
  a.dispose();
});
