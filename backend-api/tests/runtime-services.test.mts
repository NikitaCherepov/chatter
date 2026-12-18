import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-runtime-'));
process.env.API_DB_PATH = path.join(directory, 'test.sqlite');
const { db } = await import('../src/db.js');
const { registerRuntimeServices, runtimeToolCatalog, callRuntimeTool } =
  await import('../src/services/runtime-services.js');
const { getAvailableToolDefinitions } = await import('../src/services/ai.js');
const { wsClients } = await import('../src/ws-clients.js');
const { getPendingPcConfirmation } = await import('../src/services/pc-command-confirmations.js');
const { createConfiguredChat } = await import('../src/services/chat-creation.js');
const { parseRuntimeRequest } =
  await import('../../desktop-app/src/main/runtime-services-types.ts');
let server: any;
try {
  db.prepare(
    "INSERT INTO users(id,name,status) VALUES(81,'Owner','approved'),(82,'Pending','pending'),(83,'Other','approved')",
  ).run();
  const packets: any[] = [],
    client: any = {
      accountId: 81,
      lastPongAt: Date.now(),
      pendingIpc: new Map(),
      ws: { readyState: 1, send: (text: string) => packets.push(JSON.parse(text)) },
    };
  wsClients.set(81, client);
  const defs = runtimeToolCatalog(81),
    names = defs.map((d) => d.function.name);
  assert.deepEqual(
    defs,
    getAvailableToolDefinitions(81, { desktop: true, agents:true, flags: {} }),
    'same canonical definitions as conversations',
  );
  for (const name of [
    'get_smart_devices',
    'control_smart_home',
    'get_exchange_rates',
    'execute_pc_command',
    'capture_screen',
  ])
    assert(names.includes(name), name);
  assert.equal(new Set(names).size, names.length, 'catalog has no duplicate tools');
  const app = express();
  app.use(express.json());
  registerRuntimeServices(app, () => 81);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/v1/runtime/invoke`;
  const request = (operation: string, params: any = {}, extra: any = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation, params, userId: 83, ...extra }),
    });
  let response = await request('tools.list');
  assert.deepEqual((await response.json()).tools, defs);
  response = await request('get_user_time', { userId: 83 });
  assert.equal(response.status, 200);
  assert(Object.keys(await response.json()).length > 0);
  assert.equal(packets.length, 0, 'ordinary read tool has NO extra confirmation or model call');
  assert.equal((await request('not_a_tool')).status, 400);
  assert.equal((await request('get_user_time', [])).status, 400);
  assert.throws(() => runtimeToolCatalog(82), /user_not_approved/);
  const rp = (await createConfiguredChat(81, {})).chatId;
  const { updateChatMemorySettings } = await import('../src/services/memory-foundation.js');
  updateChatMemorySettings(81, rp, { roleplay_mode: 1 });
  const roleplay = (await (await request('tools.list', {}, { chatId: rp })).json()).tools;
  assert(roleplay.some((t: any) => t.function.name === 'read_chat_context'));
  for (const operation of ['get_smart_devices', 'control_smart_home']) {
    assert(!roleplay.some((t: any) => t.function.name === operation));
    const denied = await request(operation, {}, { chatId: rp });
    assert.equal(denied.status, 400);
    assert.deepEqual(await denied.json(), { error: 'runtime_tool_unavailable' });
    assert(runtimeToolCatalog(81).some(t => t.function.name === operation));
  }
  const other = (await createConfiguredChat(83, {})).chatId;
  assert.throws(() => runtimeToolCatalog(81, other), /runtime_chat_unavailable/);
  assert.equal((await request('get_user_time', {}, { chatId: other })).status, 400);
  db.prepare('UPDATE users SET feature_flags=? WHERE id=81').run(
    JSON.stringify({ disable_pc_commands: true, disable_internet: true }),
  );
  const disabled = runtimeToolCatalog(81).map((t) => t.function.name);
  assert(!disabled.includes('capture_screen'));
  assert(!disabled.includes('search_web'));
  await assert.rejects(
    () => callRuntimeTool(81, 'capture_screen', {}, new AbortController().signal),
    /runtime_tool_unavailable/,
  );
  assert.equal(packets.length, 0, 'disabled tool cannot reach execution or request confirmation');
  db.prepare("UPDATE users SET feature_flags='{}' WHERE id=81").run();
  const pending = callRuntimeTool(
    81,
    'capture_screen',
    { purpose: 'fixture' },
    new AbortController().signal,
  );
  for (let i = 0; i < 30 && !packets.length; i++) await new Promise((r) => setImmediate(r));
  assert.equal(packets.length, 1, 'exactly the existing screen-capture card, no wrapper card');
  assert.equal(packets[0].action, 'screen_capture_confirmation');
  const confirmation = getPendingPcConfirmation(packets[0].value.confirmation_id)!;
  assert.equal(confirmation.userId, 81, 'body cannot choose a different account');
  assert.equal(confirmation.kind, 'screen_capture');
  confirmation.reject(Error('rejected_by_user'));
  assert.equal((await pending).status, 'rejected');
  assert(!packets.some((p) => p.type === 'execute_ipc'), 'no screenshot without approval');
  const cancel = new AbortController(),
    count = packets.length;
  const canceled = callRuntimeTool(
    81,
    'capture_screen',
    { purpose: 'cancel fixture' },
    cancel.signal,
  );
  for (let i = 0; i < 30 && packets.length === count; i++)
    await new Promise((r) => setImmediate(r));
  cancel.abort(Error('fixture_cancel'));
  await assert.rejects(() => canceled, { name: 'AbortError' });
  assert.equal(
    getPendingPcConfirmation(packets.at(-1).value.confirmation_id),
    undefined,
    'cancel cleans the original pending card',
  );
  assert.equal(
    parseRuntimeRequest({
      method: 'service',
      requestId: 'a',
      scopeId: 'owner',
      operation: 'any_tool',
      params: {},
    })?.operation,
    'any_tool',
  );
  assert.equal(
    parseRuntimeRequest({
      method: 'service',
      requestId: '../x',
      scopeId: 'owner',
      operation: 'any_tool',
      params: {},
    }),
    null,
  );
  console.log(
    'PASS universal runtime: real registry/dispatcher, no extra approvals, original screen confirmation/rejection/cancellation, flags, authenticated owner and chat isolation',
  );
} finally {
  wsClients.clear();
  server?.closeAllConnections();
  if (server) await new Promise<void>((r) => server.close(() => r()));
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
