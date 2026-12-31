import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import type { LocalModelCard, LocalModelSettings } from '../src/renderer/lib/local-models.ts';
const require = createRequire(import.meta.url);
const { assignLocalModel, editLocalConnection, editLocalModel, groupLocalModels } =
  require('../src/renderer/lib/local-models.ts') as typeof import('../src/renderer/lib/local-models.ts');

const card = (id: string, fields: Partial<LocalModelCard> = {}): LocalModelCard => ({
  id, uniqueId: id, model: 'one', baseUrl: 'https://example.test/v1', apiKeyId: 7, apiKey: '', hasApiKey: true, ...fields,
});
const wizard = (role: string) => card(role + '-29c0a23f-fbfa-47e1-a82b-3dd3ff42af81');
const settings = (fields: Partial<LocalModelSettings>): LocalModelSettings => ({
  manualModels: [], proModels: [], liteModels: [], visionModel: card('vision', { model: '', baseUrl: '', apiKeyId: null, hasApiKey: false }),
  ...fields,
});

test('wizard roles edit together without replacing per-role IDs, permissions or advanced variants', () => {
  const pro = { ...wizard('pro'), accessMode: 'selected' as const, allowedUserIds: [4] };
  const variant = card('custom-price');
  const before = settings({
    proModels: [pro, variant], manualModels: [wizard('manual')], liteModels: [wizard('lite')], visionModel: wizard('vision'),
  });
  const [connection] = groupLocalModels(before);
  assert.equal(connection.models.length, 2);
  const [model] = connection.models;
  assert.equal(model.card, before.manualModels[0]);
  const next = editLocalModel(before, model, { name: 'Two', model: 'two', supportsVision: true, supportsTools: false, paused: true });
  assert.deepEqual(next.proModels[0], { ...pro, name: 'Two', model: 'two', supportsVision: true, supportsTools: false, paused: true });
  assert.equal(next.proModels[1], variant);
  assert.equal(next.manualModels[0].uniqueId, before.manualModels[0].uniqueId);
  assert.equal(before.visionModel.model, 'one');
  const [paused] = groupLocalModels(next)[0].models;
  assert.equal(paused.paused, true);
  assert.equal(assignLocalModel(next, 'pro', paused), next);
  assert.equal(editLocalModel(next, paused, { paused: false }).liteModels[0].paused, false);
  assert.deepEqual(editLocalModel(next, paused, { remove: true }), settings({ proModels: [variant] }));
});

test('an explicit shared ID wins over an earlier wizard match in the same chain', () => {
  const manual = wizard('manual');
  const other = wizard('pro');
  const shared = { ...manual, id: 'advanced-card' };
  const before = settings({ manualModels: [manual], proModels: [other, shared] });
  const [connection] = groupLocalModels(before);
  assert.deepEqual(connection.models.map(model => model.pro), [shared, other]);
  assert.deepEqual(editLocalModel(before, connection.models[0], { remove: true }).proModels, [other]);
});

test('promotion preserves the fallback chain and linked card details, manual visibility and vision are independent', () => {
  const first = card('first');
  const fallback = card('second', { proxyUrl: 'https://proxy.test', supportsTools: false });
  const before = settings({ proModels: [first, fallback], manualModels: [{ ...fallback, id: 'manual-card', description: 'Manual' }] });
  const [model] = groupLocalModels(before)[0].models;
  const promoted = assignLocalModel(before, 'pro', model);
  assert.deepEqual(promoted.proModels, [fallback, first]);
  assert.deepEqual(before.proModels, [first, fallback]);
  const lite = assignLocalModel(promoted, 'lite', model);
  assert.equal(lite.liteModels[0].uniqueId, fallback.uniqueId);
  const vision = assignLocalModel(lite, 'vision', model);
  assert.equal(vision.visionModel.uniqueId, fallback.uniqueId);
  assert.deepEqual(assignLocalModel(vision, 'vision', null), lite);
  const hidden = editLocalModel(vision, groupLocalModels(vision)[0].models[0], { manual: false });
  assert.deepEqual(hidden.manualModels, []);
  const visible = editLocalModel(hidden, groupLocalModels(hidden)[0].models[0], { manual: true });
  assert.deepEqual(visible.manualModels, [fallback]);
});

test('changing or removing a connection only touches cards using that endpoint and key', () => {
  const otherKey = card('other', { apiKeyId: 8 });
  const otherUrl = card('another', { baseUrl: 'https://another.test/v1' });
  const before = settings({ proModels: [card('one'), otherKey, otherUrl],
    visionModel: card('two', { model: 'two', baseUrl: 'https://example.test/v1/' }) });
  const connections = groupLocalModels(before);
  assert.equal(connections.length, 3);
  const changed = editLocalConnection(before, connections[0], { baseUrl: 'https://new.test/v1', apiKey: ' new-key ' });
  assert.equal(changed.visionModel.apiKey, 'new-key');
  assert.equal(changed.proModels[0].apiKeyId, null);
  assert.equal(changed.proModels[0].baseUrl, 'https://new.test/v1');
  assert.deepEqual(changed.proModels.slice(1), [otherKey, otherUrl]);
  assert.deepEqual(editLocalConnection(before, connections[0], { remove: true }), settings({ proModels: [otherKey, otherUrl] }));
});

test('only eligible ChatGPT accounts appear in automatic assignments', () => {
  const chat = (id: number) => card('chat-' + id, { auth: 'chatgpt', apiKeyId: null, chatGptConnectionId: id });
  const before = settings({ manualModels: [chat(1), chat(2), chat(3)] });
  const groups = groupLocalModels(before, [{ id: 1, shared: false }, { id: 2, shared: true }]);
  assert.deepEqual(groups.map(c => c.manualOnly), [true, false, true]);
  const [privateModel] = groups[0].models;
  assert.equal(assignLocalModel(before, 'vision', privateModel), before);
  assert.deepEqual(editLocalModel(before, privateModel, { manual: false }), before);
  assert.deepEqual(editLocalConnection(before, groups[0], { apiKey: 'ignore' }), before);
  assert.equal(assignLocalModel(before, 'lite', groups[1].models[0]).liteModels[0].chatGptConnectionId, 2);
  const [personal] = groupLocalModels(before, [{ id: 1, shared: false, canAssignAuto: true }])[0].models;
  assert.equal(assignLocalModel(before, 'pro', personal).proModels[0].chatGptConnectionId, 1);
  assert.equal(assignLocalModel(before, 'lite', personal).liteModels[0].chatGptConnectionId, 1);
  assert.equal(assignLocalModel(before, 'vision', personal).visionModel.supportsVision, true);
});
