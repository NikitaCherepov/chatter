import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const source = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/renderer/lib/api.ts', import.meta.url))],
  bundle: true, write: false, format: 'iife', globalName: 'api', define: { 'import.meta.env': '{}' },
}).outputFiles[0].text;

function workspace() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  const load = (local: boolean, prepareLocal = async () => {}) => {
    const electronAPI = {
      localAvailable: true, prepareLocal,
      localSession: local ? async () => ({ apiBase: 'http://127.0.0.1:5000', key: 'pc', tokens: { access_token: 'owner' } }) : undefined,
      authorizeServer: async (apiBase: string) => ({ apiBase, reloadRequired: false }),
      switchLocal: async () => { throw Error('unexpected_switch'); },
    };
    return runInNewContext(source + '\napi', { window: { electronAPI }, localStorage: storage, sessionStorage: storage });
  };
  return { load, storage };
}

test('existing server login survives local activation and restart with the same numeric user id', async () => {
  const { load, storage } = workspace();
  const server = { apiBase: 'https://example.test/backend', key: 'remote' };
  const user = JSON.stringify({ id: 1, name: 'Server' });
  storage.setItem('chatter_server_connection', JSON.stringify(server));
  storage.setItem('chatter_user', user);
  storage.setItem('chatter_tokens', JSON.stringify({ access_token: 'server' }));
  assert.equal(load(false).API_BASE, server.apiBase);
  for (let i = 0; i < 2; i++) {
    const pc = load(true);
    await pc.ensureServerSecurityPolicy();
    assert.equal(pc.loadTokens().access_token, 'owner');
    assert.equal(storage.getItem('chatter_user'), null);
    storage.setItem('chatter_user', JSON.stringify({ id: 1, name: 'Local' }));
  }
  const remote = load(false);
  await remote.ensureServerSecurityPolicy();
  assert.equal(remote.API_BASE, server.apiBase);
  assert.equal(remote.loadServerConnection().key, server.key);
  assert.equal(remote.loadTokens().access_token, 'server');
  assert.equal(storage.getItem('chatter_user'), user);
});

test('a task started during cold startup blocks the switch until it finishes', async () => {
  let ready!: () => void;
  const { load } = workspace();
  const api = load(false, () => new Promise<void>(resolve => { ready = resolve; }));
  const switching = api.switchLocal(true);
  let finish!: () => void;
  const job = api.trackDesktopOperation(new Promise<void>(resolve => { finish = resolve; }));
  ready();
  await assert.rejects(switching, /storage_busy/);
  finish();
  await job;
  await assert.rejects(api.switchLocal(false), /unexpected_switch/);
});

test('port changes preserve ownership, account and instance changes invalidate pending work', () => {
  const { storage, load } = workspace();
  const api = load(false);
  const connect = (port: number, id: number, instance_id: string, local = false) => {
    storage.setItem('chatter_server_connection', JSON.stringify({ apiBase: 'http://127.0.0.1:' + port, key: 'test', local }));
    storage.setItem('chatter_user', JSON.stringify({ id, instance_id }));
  };
  const db = '925df707-f7b7-4116-a7db-a0f11db5490a';
  connect(3000, 1, db);
  const scope = api.localMcpScope();
  const pending = api.captureDesktopRequestScope();
  connect(4000, 1, db);
  assert.equal(api.localMcpScope(), scope);
  connect(4000, 2, db);
  assert.notEqual(api.localMcpScope(), scope);
  assert.equal(pending(), false);
  connect(3000, 1, 'b2804b95-7c79-4bdb-b52c-291e0f94c026');
  assert.notEqual(api.localMcpScope(), scope);
  assert.equal(pending(), false);
  connect(3000, 1, db, true);
  assert.notEqual(api.localMcpScope(), scope);
  assert.equal(api.localSkillScope(), 'device');
});
