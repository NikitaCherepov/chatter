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
