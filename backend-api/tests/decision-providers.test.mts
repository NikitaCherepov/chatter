import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dbPath = path.join(os.tmpdir(), `chatter-decision-providers-${process.pid}-${Date.now()}.sqlite`);
process.env.API_DB_PATH = dbPath;
process.env.ENCRYPTION_KEY = 'decision-provider-test';
const { db } = await import('../src/db.js');
const { importModelKey } = await import('../src/services/model-settings.js');
const { getDecisionSettings, setDecisionSettings } = await import('../src/services/decision-settings.js');
const { buildDecisionRequest, parseDecisionResponse } = await import('../src/services/decision-provider-adapter.js');
const { runDecision } = await import('../src/services/decision-runner.js');
const questions = [{ id: 'greet', question: 'Should we greet?' }, { id: 'wait', question: 'Should we wait?' }];
try {
  db.prepare("INSERT INTO users(id,name,status,is_admin) VALUES (81,'Owner','approved',1)").run();
  const apiKeyId = importModelKey('Fixture', 'test-secret');
  // Existing Celeris installations have no provider/protocol fields in their JSON.
  db.prepare('INSERT INTO system_settings(key,value_json,updated_at) VALUES (?,?,?)').run(
    'decision_settings_v1', JSON.stringify({ enabled: true, apiKeyId, model: 'celeris-1.1-decision' }), Date.now());
  const legacy = getDecisionSettings();
  assert.equal(legacy.provider, 'celeris');
  assert.equal(legacy.apiFormat, 'openai');
  assert.equal(legacy.outputPricePerMillion, 0);
  assert.equal(setDecisionSettings({ provider: 'custom' }).provider, 'celeris');
  assert.equal(getDecisionSettings().provider, 'celeris', 'existing Celeris Other API settings are recognized');
  const otherUrl = 'https://other.example/v1';
  db.prepare('UPDATE system_settings SET value_json=? WHERE key=?').run(
    JSON.stringify({ enabled: true, apiKeyId, baseUrl: otherUrl, model: 'other-model' }), 'decision_settings_v1');
  assert.equal(getDecisionSettings().provider, 'custom', 'unrelated old custom endpoints retain their protocol');
  setDecisionSettings(legacy);
  const cases = [
    { provider: 'celeris', apiFormat: 'systemone', baseUrl: 'https://inference.celeris.ai/celeris-1-decision/v1', suffix: '/v1/decisions' },
    { provider: 'custom', apiFormat: 'openai', baseUrl: 'https://inference.celeris.ai/celeris-1-decision/v1', suffix: '/v1/decisions' },
    { provider: 'custom', apiFormat: 'systemone', baseUrl: 'https://typesafe.example/v1', suffix: '/v1/systemone' },
    { provider: 'openrouter', apiFormat: 'openai', baseUrl: 'https://openrouter.ai/api/v1', suffix: '/api/alpha/decisions' },
    { provider: 'google', apiFormat: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', suffix: '/v1beta/decisions' },
  ] as const;
  for (const testCase of cases) {
    const settings = { ...legacy, ...testCase, model: 'fixture-model', inputPricePerMillion: 0.1, outputPricePerMillion: 0.2 };
    const openai = settings.provider === 'celeris' || (settings.provider === 'custom' && settings.apiFormat === 'openai');
    const google = settings.provider === 'google';
    const data: any = {
      answers: openai ? [{ type: 'predicate', name: 'wait', probability: 0.2 }, { type: 'predicate', name: 'greet', probability: 0.8 }]
        : { wait: { type: 'noul', noul: 0.2, confidence: 0.99 }, greet: { type: 'noul', noul: 0.8, confidence: 0.95 } },
      usage: google ? { total_input_tokens: 123, total_output_tokens: 0 } : { input_tokens: 123, output_tokens: 4, input_tokens_details: { cached_tokens: 23 }, cost: 0.002 },
    };
    let calls = 0;
    const result = await runDecision({ userId: 81, purpose: 'provider-test', input: { greeting: 'Hello' }, questions }, {
      settings,
      fetch: async (url, init) => {
        calls++;
        assert.ok(String(url).endsWith(testCase.suffix));
        const headers = init!.headers as Record<string, string>;
        assert.equal(headers[google ? 'x-goog-api-key' : 'Authorization'], google ? 'test-secret' : 'Bearer test-secret');
        assert.equal(headers[google ? 'Authorization' : 'x-goog-api-key'], undefined);
        const payload = JSON.parse(String(init!.body));
        assert.equal(payload.model, 'fixture-model');
        assert.equal(payload[openai || google ? 'input' : 'state'], '{"greeting":"Hello"}');
        assert.equal(Array.isArray(payload.questions), openai);
        assert.equal(openai ? payload.questions[0].type : payload.questions.greet.type, openai ? 'predicate' : 'noul');
        return new Response(JSON.stringify(data));
      },
    });
    assert.equal(calls, 1);
    assert.deepEqual(result.answers, [{ id: 'greet', probability: 0.8 }, { id: 'wait', probability: 0.2 }], 'P(yes), never confidence');
    assert.equal(result.inputTokens, 123);
    assert.equal(result.outputTokens, google ? 0 : 4);
    for (const probability of [-1, 2, '0.5', null]) {
      const bad = structuredClone(data);
      if (openai) bad.answers[0].probability = probability;
      else bad.answers.wait.noul = probability;
      assert.throws(() => parseDecisionResponse(settings, bad, questions), /decision_invalid_response/);
    }
    const missing = structuredClone(data);
    if (openai) missing.answers.pop(); else delete missing.answers.wait;
    assert.throws(() => parseDecisionResponse(settings, missing, questions), /decision_invalid_response/);
    const refused = structuredClone(data);
    if (openai) refused.answers[0].type = 'refusal'; else refused.answers.wait.type = 'refusal';
    assert.throws(() => parseDecisionResponse(settings, refused, questions), /decision_invalid_response/);
    const endpoint = buildDecisionRequest({ ...settings, baseUrl: buildDecisionRequest(settings, 'secret', 'Hi', questions).url }, 'secret', 'Hi', questions);
    assert.ok(!endpoint.url.endsWith('/decisions/decisions'));
  }
  const billed = db.prepare("SELECT actual_cost_usd FROM user_token_usage WHERE route='decision:provider-test' AND actual_cost_usd IS NOT NULL").all();
  assert.deepEqual(billed.map((row: any) => row.actual_cost_usd), [0.002], 'only OpenRouter supplies an actual charge');
  await assert.rejects(() => runDecision({ userId: 81, purpose: 'invalid-billed', input: 'Hi', questions }, {
    settings: legacy, fetch: async () => new Response(JSON.stringify({ answers: [], usage: { input_tokens: 17 } })),
  }), /decision_invalid_response/);
  assert.equal((db.prepare("SELECT prompt_tokens FROM user_token_usage WHERE route='decision:invalid-billed'").get() as any).prompt_tokens, 17);
  assert.throws(() => setDecisionSettings({ provider: 'unknown' }), /decision_invalid_settings/);
  assert.throws(() => setDecisionSettings({ apiFormat: 'chat' }), /decision_invalid_settings/);
  assert.throws(() => setDecisionSettings({ outputPricePerMillion: -1 }), /decision_invalid_settings/);
  const saved = setDecisionSettings({ provider: 'google', baseUrl: cases.find(entry => entry.provider === 'google')!.baseUrl, model: 'gemini-decision-1' });
  assert.equal(saved.provider, 'google');
  assert.equal(getDecisionSettings().apiKeyId, apiKeyId);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => runDecision({ purpose: 'cancelled', input: 'Hi', questions, signal: controller.signal }, {
    fetch: async () => { throw new Error('cancelled request must not reach provider'); },
  }), /abort/i);
  console.log('Decision providers: legacy settings, all wire protocols, usage, billing, invalid answers, persistence and cancellation passed');
} finally {
  db.close();
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbPath + suffix); } catch {} }
}
