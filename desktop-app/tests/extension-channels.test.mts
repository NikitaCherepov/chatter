import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const { ExtensionChannels } = createRequire(import.meta.url)('../src/main/extension-channels');
const { channels } = createRequire(import.meta.url)('../src/interactive/channels-sdk');

test('a missing spatial destination never falls back to another copy', async () => {
  for (const target of [undefined, { kind: 'object' }]) {
    await assert.rejects(channels.emit('fishing', 'catch', {}, target), /channel_invalid/);
  }
});

test('only the addressed active peer can receive and answer, including duplicate widgets', () => {
  const broker = new ExtensionChannels();
  const replies: any[] = [];
  const theme = broker.attach('theme', () => 'account', (v: unknown) => replies.push(v));
  function receiver(scope: string, instanceId: string) {
    const received: any[] = [];
    const peer = broker.attach('widget', () => scope, (v: unknown) => received.push(v),
      { projectId: 'scene', instanceId, name: 'Scene' });
    peer.receive({ type: 'subscribe', channel: 'scene', id: 'key', events: [{ name: 'enter' }] });
    return { ...peer, received };
  }
  const a = receiver('account', 'one'), b = receiver('account', 'two'), other = receiver('another', 'other');
  theme.receive({ type: 'list', id: 'list' });
  assert.deepEqual(replies.pop().result.map((item: any) => [item.peer, item.widget.instanceId]), [[a.id, 'one'], [b.id, 'two']]);
  const send = { type: 'emit', id: 'send', channel: 'scene', event: 'enter', payload: { x: 1 } };
  theme.receive(send);
  assert.equal(replies.pop().error, 'channel_ambiguous');
  theme.receive({ ...send, peer: other.id });
  assert.equal(replies.pop().error, 'channel_unavailable');
  theme.receive({ ...send, peer: b.id });
  const event = b.received.pop();
  assert.equal(event.source.peer, theme.id);
  assert.deepEqual(event.payload, send.payload);
  const result = { type: 'result', id: event.id, result: 42 };
  a.receive(result);
  assert.equal(replies.length, 0);
  b.receive(result);
  assert.equal(replies.pop().result, 42);
  assert.deepEqual([...a.received, ...other.received], []);
  theme.receive({ ...send, peer: b.id });
  b.suspend();
  assert.equal(replies.pop().error, 'channel_disconnected');
  assert.equal(b.received.pop().type, 'cancel');
  b.dispose();
  theme.receive({ ...send, peer: b.id });
  assert.equal(replies.pop().error, 'channel_unavailable');
  assert.deepEqual(a.received, []);
});

test('object actions select by footprint and keep the original recipient across movement and removal', async () => {
  const { effectWorld } = createRequire(import.meta.url)('../src/interactive/effect-world');
  const plant = (id: number, x: number) => ({
    id, kind: 'object', owner: 'owner' + id, objectId: 'pot', peer: 'peer' + id,
    rect: { x, y: 0, width: 40, height: 20 },
    properties: { interactions: { objectId: 'pot', channel: 'spatial.' + id, actions: ['water'] } }
  });
  const a = plant(1, 10), b = plant(2, 60);
  const items = [{ ...plant(3, 0), self: true }, { ...plant(4, 0), visible: false }, a, b];
  const { world } = effectWorld(() => items, () => () => {}, [], async () => {});
  assert.equal(world.nearestInteraction({x:0,y:0}, 'water', 9), undefined);
  assert.equal(world.nearestInteraction({x:0,y:0}, 'water', 10), a);
  assert.equal(world.nearestInteraction({x:0,y:0}, 'feed'), undefined);
  const emit = channels.emit;
  const calls: unknown[] = [];
  channels.emit = async (...args: unknown[]) => { calls.push(args); return true; };
  try {
    items[2] = plant(1, 120);
    assert.equal(await world.interact(a, 'water', { amount: 1 }), true);
    assert.deepEqual(calls, [['spatial.1', 'invoke', { id:1, objectId:'pot', action:'water', payload:{amount:1} }, items[2]]]);
    items[2] = { ...plant(1, 120), peer:'other' };
    await assert.rejects(world.interact(a,'water'), /interaction_unavailable/);
    items.splice(2, 1);
    assert.equal(world.nearestInteraction({x:0,y:0}, 'water'), b);
    await assert.rejects(world.interact(a,'water'), /interaction_unavailable/);
    assert.equal(calls.length, 1);
  } finally { channels.emit = emit; }
});
