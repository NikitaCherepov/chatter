import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

const dir = mkdtempSync(join(tmpdir(), 'chatter-setup-'));
process.env.API_DB_PATH = join(dir, 'test.sqlite');
process.env.ENCRYPTION_KEY = 'test-setup-only';
const { db } = await import('../src/db.js');
const { getModelSettings } = await import('../src/services/model-settings.js');
const { localModelSetup } = await import('../src/services/local-model-setup.js');
const { encryptJson } = await import('../src/utils/encryption.js');
for (const key of Object.keys(process.env)) if (key.startsWith('TIMEWEB_') || key === 'MODELS_MANUAL') process.env[key] = '';
const app = express();
let applied = 0;
const auth: (string | undefined)[] = [];
app.use(express.json(), localModelSetup(() => applied++));
app.get('/v1/models', (req, res) => {
  auth.push(req.headers.authorization);
  res.json({ data: ['a', 'b', 'c', 'd', 'd'].map(id => ({ id })) });
});
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address === 'object');
const host = 'http://127.0.0.1:' + address.port;
const request = fetch;
const post = async (path: string, data: object) => {
  const res = await request(host + '/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return await res.json() as any;
};
try {
  const provider = { source: 'custom', baseUrl: host + '/v1', apiKey: 'fixture-key' };
  assert.equal((await post('list', provider)).configured, false);
  const first = await post('apply', { ...provider, model: 'a', models: ['b'], lite: 'b', vision: 'c' });
  const initial = getModelSettings();
  assert.equal(first.preferredModel, initial.manualModels[0].uniqueId);
  assert.deepEqual([initial.proModels[0].model, initial.liteModels[0].model, initial.visionModel.model], ['a', 'b', 'c']);
  const saved = { apiKeyId: initial.manualModels[0].apiKeyId, baseUrl: provider.baseUrl };
  const listed = await post('list', saved);
  assert.equal(JSON.stringify(listed).includes(provider.apiKey), false);
  assert.equal(auth.at(-1), 'Bearer fixture-key');
  assert.equal(listed.models.length, 4);
  assert.ok(listed.models[0].added);
  assert.ok(listed.models[2].added, 'vision-only model is already connected');
  assert.equal((await post('list', { ...saved, baseUrl: host + '/other' })).error, 'setup_connectionUnavailable');
  assert.equal((await post('apply', { ...saved, models: ['d', 'missing'] })).error, 'setup_unavailable');
  assert.equal((await post('apply', { ...saved, models: [], model: 'd' })).error, 'setup_profileChanged');
  assert.deepEqual(getModelSettings(), initial);
  assert.equal((await post('apply', { ...saved, models: ['b', 'c', 'd', 'd'] })).preferredModel, null);
  const next = getModelSettings();
  assert.deepEqual(next.manualModels.map(card => card.model), ['a', 'b', 'd']);
  assert.deepEqual({ ...next, manualModels: next.manualModels.slice(0, 2) }, initial);
  assert.equal(applied, 2);

  const lmStudio = { source: 'lmstudio', baseUrl: host };
  assert.equal((await post('apply', { ...lmStudio, models: ['a'] })).preferredModel, null);
  const local = getModelSettings().manualModels.at(-1)!;
  assert.ok((await post('list', { baseUrl: local.baseUrl, apiKeyId: local.apiKeyId })).models[0].added);
  assert.deepEqual(auth.slice(-2), [undefined, undefined]);

  db.prepare("INSERT INTO chatgpt_connections (id, name, subject, email, credentials, created_at, updated_at) VALUES (1, 'Test', 'test', '', ?, 0, 0)")
    .run(encryptJson({ access_token: 'fixture-token', expires_at: Date.now() + 120000, scopes: [] }));
  globalThis.fetch = async url => {
    assert.equal(url, 'https://api.openai.com/v1/models');
    return Response.json({ models: [{ slug: 'test', visibility: 'list' }] });
  };
  const { canUseModel } = await import('../src/services/model-access.js');
  const { renameChatGptConnection } = await import('../src/services/chatgpt-connections.js');
  const personal = { source: 'chatgpt', connectionId: 1 };
  assert.equal((await post('list', personal)).manualOnly, true);
  assert.equal((await post('apply', { ...personal, pro: 'test' })).error, 'setup_manualOnly');
  assert.equal((await post('apply', { ...personal, vision: 'test' })).error, 'setup_manualOnly');
  assert.ok((await post('apply', { ...personal, model: 'test' })).preferredModel);
  const own = getModelSettings().manualModels[0];
  assert.equal(own.chatGptConnectionId, 1);
  assert.equal(own.adminOnly, true);
  assert.equal(canUseModel(own.uniqueId, { userId: 101, isAdmin: true }), true);
  assert.equal(canUseModel(own.uniqueId, { userId: 102, isAdmin: false }), false);
  renameChatGptConnection(1, 'Test', true);
  assert.equal((await post('list', personal)).manualOnly, false);
  assert.ok((await post('apply', { ...personal, model: 'test', vision: 'test' })).preferredModel);
  const settings = getModelSettings();
  assert.deepEqual(settings.manualModels[0], own, 'sharing a connection must not change existing access rules');
  for (const card of [settings.proModels[0], settings.liteModels[0], settings.visionModel]) {
    assert.equal(card.chatGptConnectionId, 1);
    assert.equal(canUseModel(card.uniqueId, { userId: 102, isAdmin: false }), true);
  }
  console.log('local model setup tests passed');
} finally {
  globalThis.fetch = request;
  server.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
