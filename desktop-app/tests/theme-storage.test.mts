import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import type { ThemeStorageSnapshot } from '../src/main/theme-storage-types';
const require = createRequire(import.meta.url);
const { ThemeStorage } = require('../src/main/theme-storage');
const { ThemeStorageClient } = require('../src/interactive/theme-storage-store');
const { cloneThemeStorageValue } = require('../src/main/theme-storage-types');
const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-theme-state-'));
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function sdkFixture(values: ThemeStorageSnapshot['values'] = {}) {
  let snapshot: ThemeStorageSnapshot = { revision: 1, values: structuredClone(values) };
  let notify: ((snapshot: ThemeStorageSnapshot) => void) | undefined;
  const writes: any[] = [];
  const client = new ThemeStorageClient(() => ({
    subscribeThemeStorage: (listener) => {
      notify = listener;
      return () => {};
    },
    requestThemeStorage: async (request) => {
      if (request.operation === 'read') return structuredClone(snapshot);
      writes.push(structuredClone(request));
      if (request.revision !== snapshot.revision) throw Error('theme_storage_conflict');
      const next = { ...snapshot.values };
      if (request.operation === 'remove') delete next[request.key];
      else next[request.key] = request.value;
      snapshot = { revision: snapshot.revision + 1, values: next };
      return structuredClone(snapshot);
    },
  }));
  return {
    client,
    writes,
    read: () => snapshot,
    external: (next: ThemeStorageSnapshot['values']) => {
      snapshot = { revision: snapshot.revision + 1, values: structuredClone(next) };
      notify?.(structuredClone(snapshot));
    },
  };
}

test('unchanged hydrated setters do not notify, queue writes or recreate pending folder data', async () => {
  const { client, writes } = sdkFixture();
  client.defaultValue('positions', {});
  client.defaultValue('folders', []);
  let notifications = 0;
  const off = client.subscribe(() => notifications++);
  await client.reload();
  const initial = client.getSnapshot();
  const before = notifications;
  client.set('positions', (value) => value);
  client.set('positions', {});
  assert.equal(client.getSnapshot(), initial, 'empty derived layouts are a true no-op');
  assert.equal(notifications, before);
  assert.equal(initial.dirty, false);

  client.set('folders', [{ id: 'new', name: 'Folder', items: [] }]);
  const pending = client.getSnapshot();
  const afterFolder = notifications;
  for (let render = 0; render < 10; render++) client.set('positions', (value) => value);
  client.set('folders', [{ items: [], name: 'Folder', id: 'new' }]);
  assert.equal(client.getSnapshot(), pending);
  assert.equal(client.getSnapshot().values.folders, pending.values.folders);
  assert.equal(notifications, afterFolder, 'layout effects cannot form an update loop');
  await client.flush();
  assert.deepEqual(
    writes.map((request) => request.key),
    ['folders'],
  );
  off();
});

test('unchanged values retain identity across other keys, save metadata, bridge copies and reloads', async () => {
  const fixture = sdkFixture({ folders: [{ id: 'one', items: [] }], positions: { one: { x: 0 } } });
  const { client } = fixture;
  const off = client.subscribe(() => {});
  await client.reload();
  const folders = client.getSnapshot().values.folders;
  client.set('positions', { one: { x: 10 } });
  const positions = client.getSnapshot().values.positions;
  assert.equal(client.getSnapshot().values.folders, folders);
  await client.flush();
  assert.equal(client.getSnapshot().values.folders, folders);
  assert.equal(client.getSnapshot().values.positions, positions);
  const saved = client.getSnapshot();
  await client.reload();
  assert.equal(client.getSnapshot(), saved, 'an identical bridge snapshot does not rerender');
  fixture.external({ ...fixture.read().values, tab: 'notes' });
  assert.equal(client.getSnapshot().values.folders, folders);
  assert.equal(client.getSnapshot().values.positions, positions);
  fixture.external({ ...fixture.read().values, folders: [{ id: 'two', items: [] }] });
  assert.notEqual(client.getSnapshot().values.folders, folders, 'real updates remain visible');
  off();
});

test('edits equal to a fallback before hydration still rebase onto the saved value', async () => {
  for (const update of [(value: number) => value * 2, 0]) {
    const initial = deferred<ThemeStorageSnapshot>();
    let saved = 10;
    const client = new ThemeStorageClient(() => ({
      subscribeThemeStorage: () => () => {},
      requestThemeStorage: async (request) => {
        if (request.operation === 'read') return initial.promise;
        saved = request.value as number;
        return { revision: 2, values: { count: saved } };
      },
    }));
    client.defaultValue('count', 0);
    const off = client.subscribe(() => {});
    client.set('count', update);
    initial.resolve({ revision: 1, values: { count: 10 } });
    await client.reload();
    const expected = typeof update === 'function' ? 20 : 0;
    assert.equal(client.getSnapshot().values.count, expected);
    await client.flush();
    assert.equal(saved, expected);
    off();
  }
});

test('reset removes an explicitly saved fallback and an absent-key reset is a no-op', async () => {
  const { client, writes, read } = sdkFixture({ positions: {} });
  client.defaultValue('positions', {});
  const off = client.subscribe(() => {});
  await client.reload();
  client.set('positions', null, true);
  await client.flush();
  assert.equal('positions' in read().values, false);
  const saved = client.getSnapshot();
  client.set('positions', null, true);
  assert.equal(client.getSnapshot(), saved);
  await client.flush();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].operation, 'remove');
  off();
});

test('atomic device storage survives restart, isolates themes and rejects invalid/corrupt data', () => {
  const directory = temporary();
  try {
    const store = new ThemeStorage(directory),
      events: unknown[] = [];
    const off = store.subscribe('alpha', (snapshot, origin) =>
      events.push([snapshot.revision, origin]),
    );
    assert.deepEqual(store.read('alpha'), { revision: 0, values: {} });
    store.request(
      'alpha',
      { operation: 'set', key: 'windows', value: [{ x: 12, y: 30 }], revision: 0 },
      'renderer',
    );
    assert.deepEqual(new ThemeStorage(directory).read('alpha').values.windows, [{ x: 12, y: 30 }]);
    assert.deepEqual(store.read('beta').values, {});
    assert.throws(
      () => store.request('alpha', { operation: 'set', key: 'windows', value: [], revision: 0 }),
      /conflict/,
    );
    assert.deepEqual(store.read('alpha').values.windows, [{ x: 12, y: 30 }]);
    assert.deepEqual(events, [[1, 'renderer']]);
    off();
    for (const key of ['__proto__', 'constructor', 'prototype', 'bad\nkey', 'x'.repeat(201)])
      assert.throws(
        () => store.request('alpha', { operation: 'set', key, value: true }),
        /invalid_request/,
      );
    assert.throws(() => store.read('../alpha'), /unavailable/);
    for (const value of [
      undefined,
      NaN,
      Infinity,
      () => {},
      new Date(),
      new Map(),
      { a: undefined },
      [undefined],
      { [Symbol('key')]: 1 },
    ])
      assert.throws(() => cloneThemeStorageValue(value), /invalid_value/);
    const cycle: any = {};
    cycle.self = cycle;
    assert.throws(() => cloneThemeStorageValue(cycle), /invalid_value/);
    assert.throws(() => cloneThemeStorageValue('x'.repeat(1024 * 1024)), /too_large/);
    store.request('alpha', { operation: 'remove', key: 'windows' });
    assert.deepEqual(store.read('alpha').values, {});
    fs.writeFileSync(path.join(directory, 'broken.json'), 'broken fixture');
    assert.throws(
      () => store.request('broken', { operation: 'set', key: 'x', value: 1 }),
      /read_failed/,
    );
    assert.equal(
      fs.readFileSync(path.join(directory, 'broken.json'), 'utf8'),
      'broken fixture',
      'bad data is not overwritten',
    );
    const persisted = fs.readFileSync(path.join(directory, 'alpha.json'), 'utf8');
    const rename = fs.renameSync;
    fs.renameSync = (() => {
      throw Error('disk fixture');
    }) as any;
    try {
      assert.throws(
        () => store.request('alpha', { operation: 'set', key: 'x', value: 1 }),
        /write_failed/,
      );
    } finally {
      fs.renameSync = rename;
    }
    assert.equal(fs.readFileSync(path.join(directory, 'alpha.json'), 'utf8'), persisted);
    assert.ok(fs.readdirSync(directory).every((file) => !file.endsWith('.tmp')));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('shared SDK hydrates without writing defaults, queues early functional edits and resets keys', async () => {
  let snapshot: ThemeStorageSnapshot = { revision: 1, values: { count: 10 } },
    writes = 0;
  const initial = deferred<ThemeStorageSnapshot>();
  let first = true;
  const client = new ThemeStorageClient(() => ({
    subscribeThemeStorage: () => () => {},
    requestThemeStorage: async (request) => {
      if (request.operation === 'read') {
        if (first) {
          first = false;
          return initial.promise;
        }
        return structuredClone(snapshot);
      }
      writes++;
      if (request.revision !== snapshot.revision) throw Error('theme_storage_conflict');
      const values = { ...snapshot.values };
      if (request.operation === 'set') values[request.key] = request.value;
      else delete values[request.key];
      snapshot = { revision: snapshot.revision + 1, values };
      return structuredClone(snapshot);
    },
  }));
  assert.equal(client.defaultValue('count', 0), 0);
  assert.equal(client.defaultValue('count', 99), 0);
  client.defaultValue('tab', 'home');
  const off = client.subscribe(() => {});
  client.set('count', (value: number) => value + 1);
  client.set('count', (value: number) => value + 1);
  initial.resolve(structuredClone(snapshot));
  await client.reload();
  assert.equal(client.getSnapshot().values.count, 12);
  assert.equal(writes, 0);
  assert.equal(await client.flush(), true);
  assert.equal(snapshot.values.count, 12);
  assert.equal(writes, 1);
  assert.equal(client.getSnapshot().dirty, false);
  client.set('count', null, true);
  assert.equal(await client.flush(), true);
  assert.equal('count' in snapshot.values, false);
  assert.equal('tab' in snapshot.values, false, 'fallbacks are not persisted');
  off();
});

test('conflicts rebase pure updates; failed writes preserve dirty edits and can retry', async () => {
  const directory = temporary();
  try {
    const store = new ThemeStorage(directory);
    let fail = false;
    const bridge = {
      requestThemeStorage: async (request: any) => {
        if (fail && request.operation !== 'read') throw Error('theme_storage_write_failed');
        return store.request('alpha', request);
      },
      subscribeThemeStorage: () => () => {},
    };
    const a = new ThemeStorageClient(() => bridge),
      b = new ThemeStorageClient(() => bridge);
    a.defaultValue('count', 0);
    b.defaultValue('count', 0);
    const offA = a.subscribe(() => {}),
      offB = b.subscribe(() => {});
    await Promise.all([a.reload(), b.reload()]);
    a.set('count', (n: number) => n + 1);
    await a.flush();
    b.set('count', (n: number) => n + 1);
    assert.equal(await b.flush(), true);
    assert.equal(store.read('alpha').values.count, 2);
    fail = true;
    b.set('count', 9);
    assert.equal(await b.flush(), false);
    assert.equal(b.getSnapshot().values.count, 9);
    assert.equal(b.getSnapshot().dirty, true);
    assert.equal(b.getSnapshot().error, 'theme_storage_write_failed');
    fail = false;
    assert.equal(await b.flush(), true);
    assert.equal(store.read('alpha').values.count, 9);
    assert.equal(b.getSnapshot().error, null);
    b.set('count', undefined);
    assert.equal(b.getSnapshot().error, 'theme_storage_invalid_value');
    assert.equal(store.read('alpha').values.count, 9);
    offA();
    offB();
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('commit notifications during an in-flight write do not double-apply functional updates', async () => {
  let notify!: (snapshot: ThemeStorageSnapshot) => void;
  const ack = deferred<ThemeStorageSnapshot>();
  let writes = 0;
  const client = new ThemeStorageClient(() => ({
    subscribeThemeStorage: (listener) => {
      notify = listener;
      return () => {};
    },
    requestThemeStorage: async (request) => {
      if (request.operation === 'read') return { revision: 0, values: { count: 0 } };
      writes++;
      notify({ revision: 1, values: { count: 1 } });
      return ack.promise;
    },
  }));
  client.defaultValue('count', 0);
  const off = client.subscribe(() => {});
  await client.reload();
  client.set('count', (value: number) => value + 1);
  const flushing = client.flush();
  await tick();
  assert.equal(client.getSnapshot().values.count, 1);
  ack.resolve({ revision: 1, values: { count: 1 } });
  assert.equal(await flushing, true);
  assert.equal(client.getSnapshot().values.count, 1);
  assert.equal(writes, 1);
  off();
});
