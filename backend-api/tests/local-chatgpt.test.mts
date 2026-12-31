import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

if (!process.send) {
  const child = fork(new URL(import.meta.url), [], { env: { ...process.env, CHATTER_LOCAL_DESKTOP: '1' } });
  assert.equal((await once(child, 'exit'))[0], 0);
} else {
  const directory = await mkdtemp(join(tmpdir(), 'chatter-personal-'));
  process.env.API_DB_PATH = join(directory, 'test.sqlite');
  process.env.ENCRYPTION_KEY = 'desktop-chatgpt-test';
  const { db } = await import('../src/db.js');
  const { desktopOwner } = await import('../src/services/desktop-owner.js');
  const { encryptJson } = await import('../src/utils/encryption.js');
  const { localModelSetup } = await import('../src/services/local-model-setup.js');
  const { getModelSettings, updateModelSettings } = await import('../src/services/model-settings.js');
  const { withModelActor, canUseModel } = await import('../src/services/model-access.js');
  const { listChatGptConnections, assertChatGptAccess, withChatGptActor } = await import('../src/services/chatgpt-connections.js');
  const { runMigrations } = await import('../src/services/migrations.js');
  runMigrations();
  const owner = { userId: desktopOwner().id, isAdmin: true };
  const other = { userId: owner.userId + 1, isAdmin: true };
  const app = express();
  app.use(express.json(), (_, __, next) => withModelActor(owner, next), localModelSetup(() => {}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const request = fetch;
  try {
    db.prepare("INSERT INTO chatgpt_connections (name, subject, email, credentials, created_at, updated_at) VALUES ('Test', 'test', '', ?, 0, 0)")
      .run(encryptJson({ access_token: 'fixture-token', expires_at: Date.now() + 120000, scopes: [] }));
    globalThis.fetch = async url => {
      assert.equal(url, 'https://api.openai.com/v1/models');
      return Response.json({ models: [{ slug: 'test', visibility: 'list' }] });
    };
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    for (const action of ['list', 'apply']) {
      const response = await request('http://127.0.0.1:' + address.port + '/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'chatgpt', connectionId: 1, model: 'test', vision: 'test' }),
      });
      const result = await response.json() as any;
      assert.equal(result.manualOnly, false, JSON.stringify(result));
    }
    const settings = getModelSettings();
    for (const actor of [owner, other, { ...other, isAdmin: false }]) withModelActor(actor, () => {
      const allowed = actor === owner;
      const [personal] = listChatGptConnections();
      assert.equal(personal.shared, false);
      assert.equal(personal.canAssignAuto, allowed);
      for (const card of [settings.proModels[0], settings.liteModels[0], settings.visionModel, settings.manualModels[0]]) {
        assert.equal(card.chatGptConnectionId, 1);
        assert.equal(canUseModel(card.uniqueId), allowed);
      }
      const check = () => withChatGptActor(actor.isAdmin, () => assertChatGptAccess(1));
      if (allowed) check();
      else {
        assert.throws(check, /chatgpt_admin_only/);
        assert.throws(() => updateModelSettings(settings), /chatgpt_enable_shared_access/);
      }
    });
    const { runCompletion } = await import('../src/services/ai.js');
    let calls = 0;
    globalThis.fetch = async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-token');
      calls++;
      const event = { type: 'response.completed', response: { status: 'completed', output: [
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'OK' }] },
      ] } };
      return new Response('event: response.completed\ndata: ' + JSON.stringify(event) + '\n\n');
    };
    for (const mode of ['pro', 'lite', 'vision-pro'] as const) {
      const invoke = () => withChatGptActor(true, () => runCompletion(mode, { messages: [{ role: 'user', content: 'Test' }] }));
      assert.equal((await withModelActor(owner, invoke)).usedModel, 'test');
      await assert.rejects(withModelActor(other, invoke));
    }
    assert.equal(calls, 3);
    console.log('Private desktop ChatGPT: setup, automatic assignments, owner-only runtime passed');
  } finally {
    globalThis.fetch = request;
    server.close();
    process.disconnect();
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
  process.exit(0); // The AI service starts background monitoring timers.
}
