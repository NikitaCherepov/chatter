import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!process.send) {
  const child = fork(new URL(import.meta.url), [], { env: { ...process.env, CHATTER_LOCAL_DESKTOP: '1' } });
  let calls = 0;
  child.on('message', ({ type, id, request, payload }) => {
    assert.equal(type, 'model-run');
    assert.equal(id, 'd3-edge');
    if (payload === null) return child.send({ type: 'model-result', request, result: true });
    if (++calls === 1) {
      assert.deepEqual(payload, { model: 'd3-edge', state: '{"color":"blue"}',
        questions: { blue: { type: 'noul', instructions: 'Is it blue?' } } });
      child.send({ type: 'model-result', request, result: {
        answers: { blue: { type: 'noul', noul: 0.9 } }, usage: { input_tokens: 80, cost: 0.1 },
      } });
    } else child.send({ type: 'model-result', request, error: 'model_unavailable' });
  });
  assert.equal((await once(child, 'exit'))[0], 0);
  assert.equal(calls, 2);
  console.log('Desktop Decision: IPC, billing, manual fallback and switching passed');
} else {
  const directory = await mkdtemp(join(tmpdir(), 'chatter-d3-'));
  process.env.API_DB_PATH = join(directory, 'test.sqlite');
  process.env.ENCRYPTION_KEY = 'desktop-decision-test';
  const { db } = await import('../src/db.js');
  const { importModelKey } = await import('../src/services/model-settings.js');
  const { saveDecisionPanelSettings, getDecisionSettings, decisionAvailable } = await import('../src/services/decision-settings.js');
  const { runDecision } = await import('../src/services/decision-runner.js');
  const { assessAction } = await import('../src/services/action-assessment.js');
  try {
    db.prepare("INSERT INTO users(id,name,status,is_admin) VALUES (81,'Owner','approved',1)").run();
    await saveDecisionPanelSettings({ source: 'local' });
    assert.equal(decisionAvailable(), false);
    await saveDecisionPanelSettings({ source: 'local', enabled: true });
    assert.equal(decisionAvailable(), true);
    assert.equal(getDecisionSettings().apiKeyId, null);
    const apiKeyId = importModelKey('Fixture', 'test-secret');
    await saveDecisionPanelSettings({ source: 'external', apiKeyId, inputPricePerMillion: 5 });
    const before = getDecisionSettings();
    await saveDecisionPanelSettings({ source: 'local', model: 'ignore', apiKeyId: null });
    const result = await runDecision({ userId: 81, purpose: 'ipc', input: { color: 'blue' },
      questions: [{ id: 'blue', question: 'Is it blue?' }] });
    assert.equal(result.model, 'd3-edge');
    assert.equal(result.answers[0].probability, 0.9);
    assert.deepEqual(db.prepare("SELECT prompt_tokens, actual_cost_usd FROM user_token_usage WHERE route='decision:ipc'").get(),
      { prompt_tokens: 80, actual_cost_usd: 0 });
    const failed = await assessAction({ userId: 81, purpose: 'fallback', strictness: 'normal', input: 'example' });
    assert.equal(failed.status, 'unavailable');
    assert.equal(failed.approved, false);
    await saveDecisionPanelSettings({ source: 'external' });
    assert.deepEqual(getDecisionSettings(), before);
  } finally {
    db.close();
    process.disconnect();
    await rm(directory, { recursive: true, force: true });
  }
}
