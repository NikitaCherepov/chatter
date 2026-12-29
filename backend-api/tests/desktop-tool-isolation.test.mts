import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-tool-isolation-'));
const previousDirectory = process.cwd();
process.chdir(directory);
Object.assign(process.env, {
  API_DB_PATH: path.join(directory, 'test.sqlite'), ENCRYPTION_KEY: 'tool-isolation-test',
  BACKEND_API_PORT: '0', BACKEND_INTERNAL_TOKEN: 'tool-isolation-test', API_JWT_SECRET: 'tool-isolation-test',
  UPLOADS_DIR: path.join(directory, 'uploads'), BACKEND_VOICE_API_ENABLED: '0',
  OPENROUTER_MONITOR_DISABLED: '1', BACKEND_SCHEDULER_ENABLED: '0', BACKEND_VECTOR_MEMORY_API_ENABLED: '0',
  NODE_ENV: 'test',
});

let scenario = 'search';
let searchRequests = 0;
let readerRequests = 0;
let desktopExecutions = 0;
const providerRequests: any[] = [];
const tool = (id: string, name: string, args: object = {}) => ({
  id, type: 'function', function: { name, arguments: JSON.stringify(args) },
});
const upstream = http.createServer(async (req, res) => {
  if (req.url?.startsWith('/search?')) {
    searchRequests++;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ results: [{ title: 'Music reference', url: 'https://example.com/music',
      content: 'Saint-Saens and Grieg are different composers.', engines: ['google'] }] }));
    return;
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (req.url?.startsWith('/stealth/bql?')) {
    readerRequests++;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: { goto: { status: 200 }, extract: { value: JSON.stringify({
      title: 'Music reference', url: body.variables.target, text: 'Server page content about the composers.',
      links: [], images: [], truncated: false,
    }) } } }));
    return;
  }
  providerRequests.push(body);
  const results = body.messages.filter((message: any) => message.role === 'tool');
  let message: any;
  if (!results.length) {
    message = { role: 'assistant', content: 'Checking the requested information.', tool_calls: scenario === 'search'
      ? [tool('search-one', 'search_web', { query: 'Neznaika Danse macabre' }),
        tool('search-two', 'search_web', { query: 'Grieg Saint-Saens musical similarity' })]
      : [tool('pc-read', 'list_monitors'), tool('server-clock', 'get_user_time')] };
  } else if (scenario === 'search' && results.length === 2) {
    assert.ok(results.every((message: any) => message.content.includes('Music reference')));
    message = { role: 'assistant', content: '', tool_calls: [
      tool('read-source', 'read_webpage', { url: 'https://example.com/music' }),
    ] };
  } else {
    if (scenario === 'search') assert.match(results.at(-1).content, /Server page content/);
    else {
      assert.match(results.find((message: any) => message.tool_call_id === 'pc-read').content,
        /desktop_not_connected|desktop_connection_stale|desktop_reconnect_exhausted/);
      assert.match(results.find((message: any) => message.tool_call_id === 'server-clock').content, /unix_time_seconds/);
    }
    message = { role: 'assistant', content: scenario === 'search' ? 'Server research completed.' : 'PC unavailable; server work completed.' };
  }
  const usage = { prompt_tokens: 300, completion_tokens: 25, total_tokens: 325 };
  if (body.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    const delta = { ...message, ...(message.tool_calls ? {
      tool_calls: message.tool_calls.map((call: any, index: number) => ({ index, ...call })),
    } : {}) };
    const frames = [
      { choices: [{ index: 0, delta, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage },
    ];
    res.end(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + 'data: [DONE]\n\n');
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage }));
});
await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
const upstreamBase = `http://127.0.0.1:${(upstream.address() as any).port}`;
Object.assign(process.env, { SEARXNG_BASE_URL: upstreamBase, BROWSERLESS_BASE_URL: upstreamBase,
  BROWSERLESS_TOKEN: 'test-token', TAVILY_API_KEY: '' });
const actualFetch = globalThis.fetch;
globalThis.fetch = (input, ...args) => new URL(String(input instanceof Request ? input.url : input)).hostname === '127.0.0.1'
  ? actualFetch(input, ...args) : Promise.reject(Error('External request blocked by test'));

const intervals: ReturnType<typeof setInterval>[] = [];
const actualInterval = globalThis.setInterval;
const actualTimeout = globalThis.setTimeout;
globalThis.setInterval = ((...args: any[]) => {
  const timer = (actualInterval as any)(...args);
  intervals.push(timer);
  return timer;
}) as typeof setInterval;
// Exercise all five reconnect attempts without waiting fifty real seconds.
globalThis.setTimeout = ((callback: any, delay: number, ...args: any[]) =>
  actualTimeout(callback, delay === 10_000 ? 1 : delay, ...args)) as typeof setTimeout;

const { db } = await import('../src/db.js');
const models = await import('../src/services/model-settings.js');
const chats = await import('../src/services/chats.js');
const userId = 81001;
db.prepare("INSERT INTO users(id,name,status,is_admin,language,max_context_tokens,feature_flags) VALUES(?,'Isolation test','approved',1,'en',131072,?)")
  .run(userId, JSON.stringify({ disable_prompt_injection_protection: true }));
(await import('../src/services/memory-preferences.js')).updateMemoryPreferences(userId, { automatic_memory: false });
const model = { id: 'tool-isolation', uniqueId: 'tool-isolation', model: 'tool-isolation',
  baseUrl: upstreamBase + '/v1', apiKeyId: models.importModelKey('Fixture', 'fixture-key'),
  accessMode: 'all', supportsTools: true };
models.updateModelSettings({ proModels: [model], liteModels: [], manualModels: [model] });
let apiServer: http.Server | undefined;
const actualListen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args: any[]) {
  apiServer = this;
  return (actualListen as any).apply(this, [0, '127.0.0.1', ...args.slice(1)]);
};
try { require('../src/server.ts'); } finally { http.Server.prototype.listen = actualListen; }
if (!apiServer!.listening) await new Promise<void>(resolve => apiServer!.once('listening', resolve));
const apiBase = `http://127.0.0.1:${(apiServer!.address() as any).port}`;
const { wsClients } = await import('../src/ws-clients.js');
let desktop: any;

async function sendFromMessenger(stream = true) {
  const chatId = chats.createUserChat(userId, 'Desktop isolation ' + scenario);
  providerRequests.length = 0;
  const response = await fetch(apiBase + (stream ? '/internal/ai/stream' : '/internal/ai/send'), {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tool-isolation-test' },
    body: JSON.stringify({ user_id: userId, chat_id: chatId, text: scenario,
      options: { forcePro: true, preferredModel: 'tool-isolation' } }),
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(response.status, 200);
  const sse = await response.text();
  const rows = chats.getChatMessages(userId, chatId);
  const answer = rows.at(-1)!;
  const expected = scenario === 'search' ? 'Server research completed.' : 'PC unavailable; server work completed.';
  assert.ok(answer.content.includes(expected), JSON.stringify({ content: answer.content,
    requestedTools: providerRequests[0]?.tools?.map((entry: any) => entry.function.name), calls: providerRequests.length }) + sse.slice(-300));
  assert.ok(providerRequests.length >= 2, 'the model receives tool results and continues');
  assert.doesNotMatch(sse, /Work stopped|Generation stopped|event: error/);
  assert.equal(rows.filter(row => row.role === 'assistant').length, 1);
  assert.ok(answer.tool_calls?.length, 'tool results are preserved in history');
  return sse;
}

try {
  assert.equal(wsClients.size, 0);
  const search = await sendFromMessenger();
  assert.equal(searchRequests, 2);
  assert.equal(readerRequests, 1);
  assert.doesNotMatch(search, /Waiting for the PC to reconnect/);
  console.log('PASS: messenger HTTP stream, parallel searches, server page reader and saved answer with no desktop');

  scenario = 'offline-pc';
  const offline = await sendFromMessenger();
  assert.doesNotMatch(offline, /Waiting for the PC to reconnect/);
  console.log('PASS: initially unavailable PC tool returns an error while the server tool and model continue');

  scenario = 'search';
  await sendFromMessenger(false);
  console.log('PASS: non-streaming messenger requests also complete server research without a PC');

  const token = (await import('../src/auth.js')).issueAuthTokens(userId).access_token;
  desktop = new WebSocket(apiBase.replace('http:', 'ws:') + '/ws?token=' + token);
  desktop.on('message', (raw: Buffer) => {
    const message = JSON.parse(String(raw));
    if (message.type === 'execute_ipc') { desktopExecutions++; desktop.terminate(); }
  });
  await new Promise<void>(resolve => desktop.once('open', resolve));
  const skill = { name: 'illustration', description: 'Draw characters and animated backgrounds.' };
  desktop.send(JSON.stringify({ type: 'skills_local_sync', skills: [skill], total: 1, management: true }));
  // The pong follows the catalogue frame on the same connection.
  await new Promise<void>(resolve => { desktop.once('pong', resolve); desktop.ping(); });
  const { getAvailableToolDefinitions } = await import('../src/services/ai.js');
  const tools = getAvailableToolDefinitions(userId, { desktop: true, localSkills: true });
  assert.ok(tools.find(t => t.function.name === 'read_skill')?.function.description.includes(skill.description),
    'the model can match a skill by its description when desktop management is enabled');
  assert.ok(!getAvailableToolDefinitions(userId, { localSkills: true }).some(t => t.function.name === 'read_skill'));

  scenario = 'lost-pc';
  const lost = await sendFromMessenger();
  assert.equal(desktopExecutions, 1, 'a command is sent only once');
  assert.equal((lost.match(/Waiting for the PC to reconnect/g) ?? []).length, 5);
  console.log('PASS: real PC socket loss, five retries, tool error, continued model response and preserved history');
} finally {
  desktop?.terminate();
  globalThis.setInterval = actualInterval;
  globalThis.setTimeout = actualTimeout;
  for (const timer of intervals) clearInterval(timer);
  upstream.closeAllConnections();
  upstream.close();
  apiServer!.closeAllConnections();
  apiServer!.close();
  db.close();
  process.chdir(previousDirectory);
}
process.exit(0);
