import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.API_DB_PATH = path.join(os.tmpdir(), `chatter-vector-migration-${process.pid}-${Date.now()}.sqlite`);
process.env.ENCRYPTION_KEY = 'vector-memory-test-encryption-key';
process.env.TIMEWEB_EMBED_BASE_URL = 'https://embeddings.example.test/v1';
process.env.TIMEWEB_EMBED_API_KEY = 'legacy-embedding-secret';
process.env.TIMEWEB_EMBED_MODEL = 'test/embedding-model';
process.env.QDRANT_COLLECTION = 'test_memory_collection';

const { db } = await import('../src/db.js');
const { ensureMemoryDefaults } = await import('../src/services/memory-foundation.js');
const { migrateVectorMemoryToQdrant } = await import('../src/services/vector-memory-migration.js');
const { migrateVectorMemoryEmbedding } = await import('../src/services/vector-memory-reembedding.js');
const { chargeTokens } = await import('../src/services/token-quota.js');
const {
  getVectorMemoryApiKey,
  getVectorMemoryApiKeyUsage,
  getVectorMemoryRuntimeSettings,
  getVectorMemorySettings,
  updateVectorMemorySettings,
  withDesktopEmbeddingStatus,
} = await import('../src/services/vector-memory-settings.js');

assert.equal(
  db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'memory_vectors'").get().count,
  0,
  'obsolete SQLite vector table must not exist',
);

const seededSettings = getVectorMemorySettings();
const desktop = { provider: 'local', model: 'e5-small' };
assert.deepEqual(await withDesktopEmbeddingStatus(seededSettings), seededSettings);
assert.throws(() => updateVectorMemorySettings(desktop), /desktop_embedding_unavailable/);
await assert.rejects(migrateVectorMemoryEmbedding(desktop), /desktop_embedding_unavailable/);
assert.deepEqual(getVectorMemorySettings(), seededSettings, 'desktop profiles cannot change server memory');
assert.equal(seededSettings.baseUrl, 'https://embeddings.example.test/v1');
assert.equal(seededSettings.model, 'test/embedding-model');
assert.equal(seededSettings.openrouterProviderSlug, null);
assert.equal(seededSettings.inputPricePerMillion, null);
assert.equal(seededSettings.activeCollection, 'test_memory_collection');
assert.equal(seededSettings.reranking.enabled, false, 'reranking stays opt-in for existing installations');
assert.equal(seededSettings.reranking.minScore, 0.1);
assert.equal(seededSettings.reranking.resultLimit, 5);
assert.ok(seededSettings.apiKeyId, 'legacy key is moved into the encrypted vault');
assert.equal(getVectorMemoryApiKey(seededSettings.apiKeyId), 'legacy-embedding-secret');
const storedKey = db.prepare('SELECT key_encrypted FROM api_keys WHERE id = ?').get(seededSettings.apiKeyId) as { key_encrypted: string };
assert.equal(storedKey.key_encrypted.includes('legacy-embedding-secret'), false, 'plaintext key is not stored');
const collectionColumns = new Set(
  (db.prepare('PRAGMA table_info(vector_memory_collections)').all() as Array<{ name: string }>).map(column => column.name),
);
assert.equal(collectionColumns.has('openrouter_provider_slug'), true);
assert.equal(collectionColumns.has('input_price_per_million'), true);

const routedSettings = updateVectorMemorySettings({
  provider: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  openrouterProviderSlug: 'openai',
  inputPricePerMillion: 0.02,
  apiKeyId: seededSettings.apiKeyId,
  reranking: {
    enabled: true,
    provider: 'custom',
    baseUrl: 'https://ranking.example.test/v1',
    model: 'test/ranking-model',
    pricePerSearch: 0.004,
    apiKeyId: seededSettings.apiKeyId,
    minScore: 0.35,
    resultLimit: 7,
  },
});
assert.equal(routedSettings.model, seededSettings.model, 'saving routing must preserve the embedding model');
assert.equal(routedSettings.provider, 'openrouter');
assert.equal(routedSettings.openrouterProviderSlug, 'openai');
assert.equal(routedSettings.inputPricePerMillion, 0.02);
assert.equal(routedSettings.reranking.enabled, true);
assert.equal(routedSettings.reranking.provider, 'custom');
assert.equal(routedSettings.reranking.model, 'test/ranking-model');
assert.equal(routedSettings.reranking.pricePerSearch, 0.004);
assert.equal(routedSettings.reranking.minScore, 0.35);
assert.equal(routedSettings.reranking.resultLimit, 7);
assert.equal(routedSettings.reranking.hasApiKey, true);
assert.equal(getVectorMemoryRuntimeSettings().reranking.apiKey, 'legacy-embedding-secret');
assert.ok(getVectorMemoryApiKeyUsage(seededSettings.apiKeyId!).includes('Vector memory · ranking model'));
assert.throws(
  () => updateVectorMemorySettings({ reranking: { minScore: 1.1 } }),
  /bad_reranking_min_score/,
);
assert.throws(
  () => updateVectorMemorySettings({ reranking: { resultLimit: 0 } }),
  /bad_reranking_result_limit/,
);
assert.throws(
  () => updateVectorMemorySettings({ model: 'different/embedding-model' }),
  /embedding_migration_required/,
  'changing the embedding model still requires re-embedding',
);
const activeCollection = db.prepare(`
  SELECT provider, base_url, model, openrouter_provider_slug, input_price_per_million
  FROM vector_memory_collections WHERE collection_name = ?
`).get(seededSettings.activeCollection) as {
  provider: string;
  base_url: string;
  model: string;
  openrouter_provider_slug: string | null;
  input_price_per_million: number | null;
};
assert.equal(activeCollection.provider, 'openrouter');
assert.equal(activeCollection.base_url, 'https://openrouter.ai/api/v1');
assert.equal(activeCollection.model, seededSettings.model);
assert.equal(activeCollection.openrouter_provider_slug, 'openai');
assert.equal(activeCollection.input_price_per_million, 0.02);

db.prepare('INSERT INTO users (id, name, language) VALUES (?, ?, ?)').run(101, 'Migration user', 'en');
ensureMemoryDefaults(101);

const embeddingCharge = chargeTokens({
  userId: 101,
  route: 'memory:search',
  modelId: routedSettings.model,
  modelName: routedSettings.model,
  providerName: routedSettings.provider,
  promptTokens: 1_000,
  completionTokens: 0,
  cacheHitTokens: 0,
  cacheMissTokens: 1_000,
  reasoningTokens: 0,
  totalTokens: 1_000,
  upstreamProviderSlug: routedSettings.openrouterProviderSlug,
  pricingSource: 'vector-memory-settings',
  inputPricePerMillion: 2.5,
  outputPricePerMillion: null,
  cacheReadPricePerMillion: null,
});
assert.equal(embeddingCharge.costUsd, 0.0025);
const embeddingUsage = db.prepare(`
  SELECT route, input_price_per_million, estimated_cost_usd
  FROM user_token_usage WHERE user_id = ? ORDER BY id DESC LIMIT 1
`).get(101) as { route: string; input_price_per_million: number; estimated_cost_usd: number };
assert.equal(embeddingUsage.route, 'memory:search');
assert.equal(embeddingUsage.input_price_per_million, 2.5);
assert.equal(embeddingUsage.estimated_cost_usd, 0.0025);
const chargedUser = db.prepare('SELECT weekly_tokens_used, weekly_cost_used FROM users WHERE id = ?').get(101) as {
  weekly_tokens_used: number;
  weekly_cost_used: number;
};
assert.equal(chargedUser.weekly_tokens_used, 1_000);
assert.equal(chargedUser.weekly_cost_used, 0.0025);

const source = {
  kind: 'test-pinecone',
  async *readNamespace(namespace: string) {
    if (namespace !== '101') return;
    yield [
      { id: 'fact_old_chunk_0', values: [0.1, 0.2, 0.3], metadata: { text: '[Контекст: legacy] Первая часть', source: 'legacy', timestamp: 100, chunk_index: 0, total_chunks: 2 } },
      { id: 'fact_old_chunk_1', values: [0.4, 0.5, 0.6], metadata: { text: '[Контекст: legacy] Вторая часть', source: 'legacy', timestamp: 100, chunk_index: 1, total_chunks: 2 } },
    ];
  },
};

const copied = new Map<string, { id: string; values: number[] }>();
const target = {
  kind: 'test-qdrant',
  async prepare() {},
  async write(userId: number, space: { id: number }, _model: string, vectors: Array<{ id: string; values: number[] }>) {
    return vectors.map(vector => {
      const pointId = `${userId}:${space.id}:${vector.id}`;
      copied.set(pointId, vector);
      return pointId;
    });
  },
  async verify(ids: string[]) {
    return ids.every(id => copied.has(id));
  },
};

const result = await migrateVectorMemoryToQdrant(source, target);
assert.equal(result.verified, true);
assert.equal(result.source_vectors, 2);
assert.equal(result.copied_vectors, 2);
assert.equal(getVectorMemorySettings().storage, 'qdrant', 'runtime storage is local Qdrant');
assert.equal(copied.size, 2);
const record = db.prepare('SELECT text, source FROM memory_records WHERE id = ?').get('fact_old') as { text: string; source: string };
assert.equal(record.source, 'legacy');
assert.equal(record.text, 'Первая часть\n\nВторая часть');
assert.equal((db.prepare('SELECT COUNT(*) AS count FROM memory_chunks WHERE memory_record_id = ?').get('fact_old') as { count: number }).count, 2);

const invalidSource = {
  kind: 'invalid-test-pinecone',
  async *readNamespace(namespace: string) {
    if (namespace !== '101') return;
    yield [
      { id: 'bad_chunk_0', values: [0.1, 0.2], metadata: { text: 'Первая часть' } },
      { id: 'bad_chunk_1', values: [0.3, 0.4, 0.5], metadata: { text: 'Вторая часть' } },
    ];
  },
};
await assert.rejects(() => migrateVectorMemoryToQdrant(invalidSource, target), /vector_dimension_mismatch/);
assert.equal(getVectorMemorySettings().storage, 'qdrant', 'failed legacy import must not change runtime storage');

const unverifiableSource = {
  kind: 'unverifiable-test-pinecone',
  async *readNamespace(namespace: string) {
    if (namespace !== '101') return;
    yield [{ id: 'unverified_chunk_0', values: [0.1, 0.2, 0.3], metadata: { text: 'Не подтверждено' } }];
  },
};
const unverifiableTarget = {
  ...target,
  kind: 'unverifiable-test-qdrant',
  async verify() { return false; },
};
await assert.rejects(() => migrateVectorMemoryToQdrant(unverifiableSource, unverifiableTarget), /vector_migration_verification_failed/);
assert.equal(getVectorMemorySettings().storage, 'qdrant', 'unverified legacy import must not change runtime storage');

console.log('vector memory migration tests passed');
