import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { BehaviorOptions } from '../src/interactive/behavior';
const { createBehavior }: typeof import('../src/interactive/behavior') =
  createRequire(import.meta.url)('../src/interactive/behavior');

function fixture(options: BehaviorOptions = {}) {
  let now = 0;
  const runner = createBehavior(() => options, () => now);
  return { ...runner, at(t: number, ready = true) { now = t; runner.api.step(ready); } };
}

test('choose on simulation time, with priority, eligibility, cooldown and repeat penalty', () => {
  const calls: string[] = [];
  const { api, at } = fixture({ interval: 2, repeatPenalty: 0, actions: {
    skip: { when: () => false, priority: 10, run: () => calls.push('skip') },
    visit: { priority: 1, cooldown: 5, run: () => calls.push('visit') },
    rest: { weight: () => 2, run: () => calls.push('rest') },
  } });
  at(0); at(1); at(2); at(4); at(6);
  assert.deepEqual(calls, ['visit', 'rest', 'visit']);
  assert.equal(api.nextAt, 8);
  assert.equal(api.lastChoice, 'visit');
  api.nextAt = 10;
  at(9, false);
  api.choose(() => assert.fail('too early'));
  at(10, false);
  api.choose(add => add('watch', 1, () => calls.push('watch')));
  assert.equal(calls.at(-1), 'watch');
});

test('one slot per invitation, expiry while busy, no replay of a missed stimulus', () => {
  const { api, at } = fixture();
  const calls: string[] = [];
  const run = (id: string) => () => calls.push(id);
  api.react('invite', { delay: .3, expires: 70, run: run('a') });
  api.react('invite', { delay: .3, expires: 70, run: run('b') });
  api.react('look', { when: () => false, run: run('look') });
  api.react('past', { expires: 1, run: run('past') });
  at(.2, false); at(2, false);
  assert.equal(api.pending('past'), false);
  api.react('urgent', { priority: 5, expires: 3, run: run('urgent') });
  at(2); at(2.1); at(3);
  assert.deepEqual(calls, ['urgent', 'b']);
});

test('interrupt an async move and reacquire a live target without stale completions', async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  let old!: AbortSignal;
  const opts: BehaviorOptions = { interval: 120, actions: {
    travel: { resume: true, run: signal => { old = signal; return promise; } }
  } };
  const { api, at, dispose } = fixture(opts);
  at(1);
  api.react('ignored', { priority: 0, interrupt: true, run: () => assert.fail() });
  assert.equal(old.aborted, false);
  const reaction = Promise.withResolvers<void>();
  api.react('event', { interrupt: true, run: () => reaction.promise });
  assert.ok(old.aborted);
  resolve(); await Promise.resolve();
  assert.equal(api.active, 'event');
  let fresh!: AbortSignal;
  opts.actions!.travel.run = signal => { fresh = signal; return new Promise(() => {}); };
  reaction.resolve(); await Promise.resolve();
  at(2);
  assert.equal(api.active, 'travel');
  assert.equal(fresh.aborted, false);
  dispose();
  assert.equal(fresh.aborted, true);
  assert.equal(api.active, undefined);
});

test('a broken weight only disqualifies its own candidate', () => {
  const calls: string[] = [];
  const { at } = fixture({ onError: (_, name) => calls.push(name), actions: {
    rest: { run: () => calls.push('rest') },
    broken: { priority: 10, weight() { throw Error('weight'); }, run: () => assert.fail() },
    travel: { priority: 2, run: () => calls.push('travel') },
  } });
  at(0);
  assert.deepEqual(calls, ['broken', 'travel']);
});

test('dynamic trip waits for an available interruption, then resumes at the live destination', async () => {
  const { api, at } = fixture({ interval: 100 });
  const positions: number[] = [];
  let x = 1, visible = false;
  const trip = Promise.withResolvers<void>();
  const visit = Promise.withResolvers<void>();
  api.choose(add => add('trip', 1, { resume: true, when: () => x > 0, run(signal) {
    positions.push(x);
    signal.addEventListener('abort', () => trip.resolve());
    return trip.promise;
  } }));
  api.react('invite', { delay: .3, expires: 70, interrupt: true, when: () => visible, run: () => visit.promise });
  at(.4);
  assert.equal(api.pending('invite'), true);
  assert.equal(api.active, 'trip');
  visible = true;
  at(1);
  await Promise.resolve();
  assert.equal(api.active, 'invite');
  x = 2;
  visit.resolve();
  await Promise.resolve();
  at(2);
  assert.deepEqual(positions, [1, 2]);
});

test('recovery after failure, cancellation and isolated bounded memory', async () => {
  const errors: string[] = [];
  const { api, at } = fixture({ memory: 2, onError: (_, name) => errors.push(name) });
  api.react('broken', { run: async () => { throw Error('failed'); } });
  await Promise.resolve();
  for (const id of ['one', 'two', 'one', 'three']) api.remember(id);
  assert.equal(api.remembers('one'), true);
  assert.equal(api.remembers('two'), false);
  assert.equal(fixture().api.remembers('one'), false);
  api.react('later', { expires: 4, run: () => errors.push('late') });
  api.cancel();
  at(1);
  assert.deepEqual(errors, ['broken']);
});
