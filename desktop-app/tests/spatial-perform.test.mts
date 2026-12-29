import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { perform } = require('../src/interactive/spatial-perform');
const { ExtensionChannels } = require('../src/main/extension-channels');
const bounds = { x: 4, y: 12, width: 20, height: 30 };

test('perform skips a lost race and releases the chosen action when interrupted during a long stay', async () => {
  const events: string[] = [];
  const intent = new AbortController(), lease = new AbortController();
  const world = {
    findInteraction(feet: object, name: string, opt: any) {
      assert.deepEqual(feet, { x:14, y:42 });
      assert.equal(name, 'nap');
      assert.deepEqual(opt.size, {width:20,height:30});
      return {id:opt.skip.has(1) ? 2 : 1};
    },
    reserveInteraction(target: any, _: string, options: any) {
      events.push('reserve' + target.id);
      if (target.id === 1) return;
      assert.equal(options.autoRenew, true);
      options.signal.addEventListener('abort', () => lease.abort());
      return {signal:lease.signal, release:() => events.push('release'), interact:(p: string) => p};
    }
  };
  const ready = Promise.withResolvers<void>();
  const result = perform(world, 'cat', bounds, () => 'arrived', 'nap', {
    duration:600000, payload:'sleep',
    onStart:(_: object, value: string) => { events.push(value); ready.resolve(); },
    onEnd:() => events.push('end')
  }, intent.signal);
  await ready.promise;
  intent.abort();
  assert.equal(await result, 'cancelled');
  assert.deepEqual(events, ['reserve1', 'reserve2', 'sleep', 'release', 'end']);
});

test('decline or failing pose always releases the reservation and pairs pose callbacks', async () => {
  let released = 0, ended = 0, accept = false;
  const signal = new AbortController().signal;
  const world = {findInteraction: () => ({id:1}), reserveInteraction: () => ({
    signal, release: () => released++, interact: () => accept
  })};
  const go = () => perform(world, 'actor', bounds, () => 'arrived', 'sit', {
    onStart() { throw Error('pose failed'); }, onEnd() { ended++; }
  }, signal);
  assert.equal(await go(), 'declined');
  assert.equal(ended, 0);
  accept = true;
  await assert.rejects(go(), /pose failed/);
  assert.equal(released, 2);
  assert.equal(ended, 1);
});

test('the broker renews only the exact active requester and still expires an abandoned seat', async () => {
  // Node's mock timeout implements refresh() as a no-op.
  const broker = new ExtensionChannels();
  const hostMessages: any[] = [], replies: any[] = [];
  const host = broker.attach('theme', () => 'a', (m: any) => hostMessages.push(m));
  const guest = broker.attach('widget', () => 'a', (m: any) => replies.push(m));
  const channel = 'spatial.sleep';
  host.receive({type:'subscribe', id:'local', channel, events:[{name:'reserve'}]});
  for (const id of ['one', 'two']) {
    guest.receive({type:'emit', id, channel, event:'reserve', peer:host.id, ttl:1600, payload:{}});
    host.receive({type:'result', id:hostMessages.pop().id, result:true});
    assert.equal(replies.pop().result, true);
  }
  await wait(800);
  guest.receive({type:'renew', id:'one'});
  host.receive({type:'renew', id:'two'});
  await wait(1200);
  assert.deepEqual(replies, [{type:'released',id:'two'}]);
  await wait(800);
  assert.deepEqual(replies.at(-1), {type:'released',id:'one'});
  assert.equal(hostMessages.filter(m => m.type === 'cancel').length, 2);
});
