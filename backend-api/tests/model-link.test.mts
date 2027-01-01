import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { WebSocketServer } from 'ws';
import { createRequire } from 'node:module';

const { acceptModelSocket, callLinked, configureModelLink, issueModelTicket, linkedCatalog,
  refreshLinkedCatalog, registerModelExecutor } = createRequire(import.meta.url)('../src/services/model-link.ts') as typeof import('../src/services/model-link.js');

async function waitFor(ready: () => boolean) {
  for (let i = 0; i < 250; i++) {
    if (ready()) return;
    await delay(20);
  }
  assert.fail('Timed out waiting for model link');
}

test('bidirectional model link, permissions, cancellation, disconnect and reconnect without replay', async () => {
  const local = randomUUID(), remote = randomUUID();
  const pc = 3, server = 5;
  let valid = true, runs = 0, cancels = 0, connections = 0;
  let model = 'alpha';
  const entry = (id: number) => ({ id: model, name: String(id), description: '', reasoning_levels: null,
    supported_params: [], supports_vision: true, supports_tools: false, is_free: false,
    intel_tier: null, price_tier: null, avg_tokens_per_second: null, context_length: 4096, max_output_tokens: 1024 });
  registerModelExecutor({
    catalog: id => [{ ...entry(id), privateField: 'not for UI' }],
    async run(id, _, request, signal, emit) {
      runs++;
      assert.equal(request.origin, id === server ? local : remote);
      if (request.fail) throw Error(request.fail);
      emit('first');
      if (request.hold) {
        await once(signal, 'abort');
        cancels++;
      }
      emit('last');
      return { id };
    },
  });
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/ws' });
  await once(wss, 'listening');
  const address = wss.address();
  assert.ok(address && typeof address !== 'string');
  const token = issueModelTicket(server, () => valid);
  const target = { type: 'model-link' as const, url: 'http://127.0.0.1:' + address.port, token, share: false };
  wss.on('connection', (ws, req) => {
    connections++;
    assert.equal(req.url, '/ws?model_link=1');
    acceptModelSocket(ws, req.headers.authorization!.slice(7), remote);
  });
  try {
    configureModelLink(target, pc, local);
    await waitFor(() => !!linkedCatalog(pc));
    assert.deepEqual(linkedCatalog(pc), { instance: remote, account: server, models: [entry(server)] });
    const socket = [...wss.clients][0];
    for (const models of [[entry(server), entry(server)], [{ ...entry(server), supports_tools: 'yes' }],
      [{ ...entry(server), reasoning_levels: ['invalid'] }], [{ ...entry(server), context_length: -4 }]]) {
      socket.send(JSON.stringify({ type: 'catalog', value: { instance: remote, account: server, models } }));
      await waitFor(() => !linkedCatalog(pc));
      refreshLinkedCatalog();
      await waitFor(() => !!linkedCatalog(pc));
    }
    assert.equal(linkedCatalog(server), undefined);
    const events: string[] = [];
    assert.deepEqual(await callLinked(pc, remote, server, model, {}, undefined, event => events.push(event)), { id: server });
    assert.deepEqual(events, ['first', 'last']);
    const reverse = (request = {}, signal?: AbortSignal) =>
      callLinked(server, local, pc, model, request, signal, () => {});
    await assert.rejects(reverse(), /model_link_unavailable/);
    configureModelLink({ ...target, share: true }, pc, local);
    await waitFor(() => !!linkedCatalog(server));
    assert.deepEqual(await reverse(), { id: pc });
    assert.equal(connections, 1);
    await assert.rejects(callLinked(server, local, pc + 1, model, {}, undefined, () => {}), /model_link_unavailable/);
    await assert.rejects(reverse({ fail: 'quota_exceeded' }), /quota_exceeded/);
    await assert.rejects(reverse({ fail: 'private error text' }), /model_link_failed/);
    model = 'beta';
    refreshLinkedCatalog();
    await waitFor(() => linkedCatalog(pc)?.models[0].id === model && linkedCatalog(server)?.models[0].id === model);
    const ac = new AbortController();
    const pending = reverse({ hold: true }, ac.signal);
    await waitFor(() => runs === 5);
    ac.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    await waitFor(() => cancels === 1);
    const interrupted = reverse({ hold: true });
    await waitFor(() => runs === 6);
    for (const ws of wss.clients) ws.terminate();
    await assert.rejects(interrupted, /model_link_disconnected/);
    await waitFor(() => cancels === 2 && connections === 2 && !!linkedCatalog(server));
    assert.equal(runs, 6);
    valid = false;
    await assert.rejects(reverse(), /model_link_unavailable/);
    assert.equal(runs, 6);
  } finally {
    configureModelLink({ type: 'model-link', url: null }, pc, local);
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
  }
});

test('Decision preferences follow the linked account, never relay twice and survive sharing changes', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'chatter-decision-link-'));
  process.env.API_DB_PATH = join(dir, 'test.sqlite');
  process.env.ENCRYPTION_KEY = 'decision-link-test';
  const { db } = await import('../src/db.js');
  t.after(async () => { db.close(); await rm(dir, { recursive: true, force: true }); });
  const { importModelKey } = await import('../src/services/model-settings.js');
  const { decisionChoice, preferDecision, setDecisionSettings } = await import('../src/services/decision-settings.js');
  const { runDecision } = await import('../src/services/decision-runner.js');
  await import('../src/services/linked-models.js');
  const local = randomUUID(), remote = randomUUID(), pc = 81, server = 82;
  for (const id of [pc, server]) db.prepare("INSERT INTO users(id,name,status,is_admin) VALUES (?,?,'approved',1)").run(id, String(id));
  setDecisionSettings({ enabled: true, apiKeyId: importModelKey('Fixture', 'test-secret') });
  const ask = (userId: number) => runDecision({ userId, purpose: 'test', input: 'Hello',
    questions: [{ id: 'greet', question: 'Is this a greeting?' }] });
  let fail = false, calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (fail) throw Error('provider failed');
    return Response.json({ answers: [{ name: 'greet', type: 'predicate', probability: 0.9 }], usage: { input_tokens: 4 } });
  });
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/ws' });
  await once(wss, 'listening');
  const address = wss.address();
  assert.ok(address && typeof address !== 'string');
  const token = issueModelTicket(server, () => true);
  wss.on('connection', (ws, req) => acceptModelSocket(ws, req.headers.authorization!.slice(7), remote));
  const share = (enabled: boolean) => configureModelLink({ type: 'model-link', url: 'http://127.0.0.1:' + address.port,
    token, share: enabled }, pc, local);
  try {
    share(true);
    await waitFor(() => !!decisionChoice(server).peer && !!decisionChoice(pc).peer);
    const onPc = decisionChoice(server).peer!.id;
    assert.equal(preferDecision(pc, onPc), false);
    assert.equal(preferDecision(server, onPc), true);
    assert.equal(decisionChoice(pc).preferred, null);
    assert.equal(preferDecision(pc, decisionChoice(pc).peer!.id), true);
    await ask(pc);
    await ask(server);
    fail = true;
    await assert.rejects(ask(server), /model_link_failed/);
    assert.equal(calls, 3);
    fail = false;
    share(false);
    await waitFor(() => !decisionChoice(server).selected);
    await ask(server);
    share(true);
    await waitFor(() => decisionChoice(server).selected?.id === onPc);
    await ask(server);
    assert.equal(preferDecision(server, null), true);
    await ask(server);
    assert.deepEqual(db.prepare('SELECT user_id, route FROM user_token_usage ORDER BY id').raw().all(), [
      [server, 'decision:linked'], [pc, 'decision:linked'], [server, 'decision:test'],
      [pc, 'decision:linked'], [server, 'decision:test'],
    ]);
  } finally {
    configureModelLink({ type: 'model-link', url: null }, pc, local);
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
  }
});
