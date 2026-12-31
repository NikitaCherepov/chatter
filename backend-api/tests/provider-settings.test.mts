import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'chatter-provider-'));
Object.assign(process.env, {
  API_DB_PATH: join(dir, 'test.db'), ENCRYPTION_KEY: '',
  TAVILY_API_KEY: 'test-tavily', TAVILY_API_BASE_URL: 'https://search.example/',
  BROWSERLESS_TOKEN: 'test-browserless', BROWSERLESS_BASE_URL: 'https://reader.example',
  CARTESIA_API_KEY: 'test-cartesia', CARTESIA_MODEL_ID: 'sonic-3.5',
});
const { db } = await import('../src/db.js');
const { getProviderSettings: get, updateProviderSettings: set, providerRuntime, providerKeyUsage, replaceProviderKey } =
  await import('../src/services/provider-settings.js');
const originalFetch = globalThis.fetch;
try {
  assert.equal(providerRuntime('tavily').apiKey, 'test-tavily');
  assert.throws(() => get('tavily'), /encryption_key_not_configured/);
  assert.equal(db.prepare("SELECT value_json FROM system_settings WHERE key='tavily_settings'").get(), undefined);
  process.env.ENCRYPTION_KEY = 'test-fixture';
  const tavily = get('tavily');
  const browserless = get('browserless');
  const cartesia = get('cartesia');
  assert.deepEqual(tavily, { baseUrl: 'https://search.example', apiKey: '', hasApiKey: true, apiKeyId: tavily.apiKeyId });
  assert.equal(browserless.token, '');
  assert.equal(cartesia.model, 'sonic-3.5');
  for (const table of ['system_settings', 'api_keys']) {
    assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM ' + table).all()), /test-(tavily|browserless|cartesia)/);
  }
  process.env.TAVILY_API_KEY = 'stale-env';
  assert.equal(providerRuntime('tavily').apiKey, 'test-tavily');
  assert.throws(() => set('browserless', { ...browserless, baseUrl: 'https://other.example' }), /provider_key_required_for_new_url/);
  assert.throws(() => set('tavily', { baseUrl: 'https://search.example/other' }), /provider_key_required_for_new_url/);
  assert.throws(() => set('tavily', { baseUrl: 'https://user:pass@search.example', apiKey: 'ignored' }), /invalid_provider_url/);
  assert.throws(() => set('tavily', { apiKeyId: 99999 }), /api_key_not_found/);
  assert.deepEqual(set('tavily', { apiKey: '', baseUrl: 'https://search.example/' }), tavily);

  const { getCleanTextFromUrl } = await import('../src/services/web-reader.js');
  const { runWebSearch } = await import('../src/services/web-search.js');
  const { updateWebSearchRuntimeSettings } = await import('../src/services/web-search-runtime.js');
  const { cartesiaPreviewKey, generateTtsAudio, isCartesiaConfigured } = await import('../src/services/tts-cartesia.js');
  updateWebSearchRuntimeSettings({ searxngEnabled: false });
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/stealth/bql') return Response.json({ data: { extract: { value: { text: url.searchParams.get('token') + ++calls } } } });
    if (url.pathname === '/search') {
      assert.equal(url.host, 'new.example');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer new-search');
      return Response.json({ results: [{ title: 'After change', url: 'https://example.com' }] });
    }
    assert.equal(url.hostname, 'api.cartesia.ai');
    assert.equal(JSON.parse(String(init?.body)).model_id, 'sonic-4');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer new-cartesia');
    return new Response('audio');
  };
  const page = () => getCleanTextFromUrl('https://example.com/page');
  assert.match(await page(), /test-browserless1/);
  assert.match(await page(), /test-browserless1/);
  set('browserless', { token: 'new-reader' });
  assert.match(await page(), /new-reader2/);
  const updated = set('tavily', { baseUrl: 'https://new.example', apiKeyId: null, apiKey: 'new-search' });
  assert.match(await runWebSearch('demo', { userId: 12 }), /After change/);
  const before = cartesiaPreviewKey('voice');
  set('cartesia', { model: 'sonic-4', apiKey: 'new-cartesia' });
  assert.notEqual(cartesiaPreviewKey('voice'), before);
  assert.equal((await generateTtsAudio('demo', 'voice')).audioBuffer.toString(), 'audio');
  set('cartesia', { apiKeyId: updated.apiKeyId });
  assert.deepEqual(providerKeyUsage(updated.apiKeyId!), ['Tavily', 'Cartesia']);
  replaceProviderKey(updated.apiKeyId!, tavily.apiKeyId);
  assert.equal(providerRuntime('cartesia').apiKey, 'test-tavily');
  replaceProviderKey(tavily.apiKeyId!, null);
  assert.equal(isCartesiaConfigured(), false);
  assert.equal(providerRuntime('tavily').apiKey, '');
  console.log('provider settings tests passed');
} finally {
  globalThis.fetch = originalFetch;
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
