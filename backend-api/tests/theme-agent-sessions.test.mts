import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { once } from 'node:events';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-sessions-'));
process.env.API_DB_PATH = path.join(dir, 'test.sqlite');
process.env.UPLOADS_DIR = dir;
const { db } = await import('../src/db.js');
const { registerThemeAiRoutes, runThemeAgent } = await import('../src/services/theme-ai.js');
const { runSession } = await import('../src/services/theme-agent-sessions.js');
db.prepare("INSERT INTO users(id,name) VALUES(301,'A'),(302,'B')").run();
const app = express();
app.use(express.json());
const seen: any[] = [];
const runner = async (p: any) => {
  seen.push(p.conversation);
  const output = 'reply ' + p.input;
  const tokens = {
    prompt_tokens: 800,
    completion_tokens: 10,
    total_tokens: 810,
    cache_hit_tokens: 200,
  };
  return {
    finalText: output,
    iterations: [{ is_final: true, content: output }],
    usage: { latest: tokens, aggregate: tokens },
    aborted: false,
  } as any;
};
registerThemeAiRoutes(app, (req) => Number(req.headers.account), {
  agent: (u, p, e, s) => runThemeAgent(u, p, e, s, runner),
});
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const root = 'http://127.0.0.1:' + (server.address() as any).port + '/api/v1/ai/';
const call = async (route: string, account = 301, body?: any, method = body ? 'POST' : 'GET') =>
  fetch(root + route, {
    method,
    headers: { account: String(account), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const key = { sessionId: 'game:vera', sessionScope: 'quarter', sessionVersion: 1 };
const run = async (n: number, account = 301, scope = 'quarter') => {
  const r = await call('run-agent', account, {
    ...key,
    sessionScope: scope,
    input: 'event ' + n,
    systemPrompt: 'persona',
    requestId: String(n),
  });
  const text = await r.text();
  assert.match(text, /"type":"done"/);
};
try {
  await run(149);
  await run(150);
  await run(150);
  assert.equal(seen.length, 2);
  assert.deepEqual(
    seen[1].map((x: any) => x.content),
    ['persona', 'event 149', 'reply event 149', 'event 150'],
  );
  const {
    sessions: [s],
  } = await (await call('sessions')).json();
  assert.equal(s.totalTokens, 1620);
  assert.equal(s.contextTokens, 810);
  assert.equal((await call('sessions/' + s.id, 302)).status, 404);
  await run(149, 302);
  await run(149, 301, 'other');
  assert.deepEqual(
    seen.map((a) => a.length),
    [2, 4, 2, 2],
  );
  assert.equal(
    (await (await call('session', 301, { ...key, action: 'get' })).json()).turns.length,
    2,
  );
  const first = await (await call('sessions?limit=1')).json();
  const next = await (await call('sessions?offset=1&limit=1')).json();
  assert.ok(first.more && first.sessions.length === 1);
  assert.notEqual(first.sessions[0].id, next.sessions[0].id);
  assert.equal((await call('sessions?limit=501')).status, 400);
  const found = await (await call('sessions?query=GAME%3AVERA')).json();
  assert.equal(found.sessions.length, 2);
  const params = { name: 'Vera', systemPrompt: 'persona', userId: 301, input: '151' };
  const summarize = async () => ({ content: 'facts', usageCalls: [] });
  await runSession(key, params, 1000, runner, summarize);
  assert.match(seen.at(-1)[1].content, /facts/);
  const history = await (await call('sessions/' + s.id)).json();
  assert.equal(history.turns.length, 3);
  assert.equal(history.session.summary, 'facts');

  // A canceled response must not discard a completed history summary.
  const resume = { ...key, sessionId: 'game:boris' };
  const cancel = new AbortController();
  const phases: string[] = [];
  let summaries = 0;
  const recap = async () => {
    summaries++;
    return { content: 'Boris recap', usageCalls: [] };
  };
  await runSession(resume, params, 5000, runner);
  await assert.rejects(runSession(resume, {
    ...params, signal: cancel.signal, onToolStatus: (value) => phases.push(value),
  }, 1000, async (p) => {
    cancel.abort();
    return runner(p);
  }, recap), /abort/i);
  const saved = await (await call('session', 301, { ...resume, action: 'get' })).json();
  assert.equal(saved.session.summary, 'Boris recap');
  assert.equal(saved.turns.length, 1);
  assert.deepEqual(phases, ['context.compacting', 'context.compacted']);
  await runSession(resume, params, 1000, runner, recap);
  assert.equal(summaries, 1);
  assert.match(seen.at(-1)[1].content, /Boris recap/);
  assert.equal(seen.at(-1).length, 3);
  const busy = runSession(key, params, 5000, runner);
  await assert.rejects(runSession(key, params, 5000, runner), /busy/);
  await busy;
  let release!: () => void;
  const wait = new Promise<void>((r) => (release = r));
  const pending = runSession(key, params, 5000, async (p) => {
    await wait;
    return runner(p);
  });
  await call('sessions/' + s.id + '/history', 301, undefined, 'DELETE');
  release();
  await assert.rejects(pending, /reset/);
  await run(151);
  assert.equal(seen.at(-1).length, 2);
  await call('session', 301, { ...key, action: 'remove' });
  assert.equal(
    (await (await call('session', 301, { ...key, action: 'get' })).json()).session,
    null,
  );
  assert.equal(
    (db.prepare('SELECT COUNT(*) n FROM theme_agent_turns WHERE session=?').get(s.id) as any).n,
    0,
  );
  console.log(
    'PASS session HTTP/SSE, isolation, replay, compaction, clear while running, cascade delete',
  );
} finally {
  server.closeAllConnections();
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
