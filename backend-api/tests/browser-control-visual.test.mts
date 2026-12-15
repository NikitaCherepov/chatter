import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dbPath = path.join(os.tmpdir(), `chatter-browser-tool-${process.pid}-${Date.now()}.sqlite`);
process.env.API_DB_PATH = dbPath; process.env.ENCRYPTION_KEY = 'local-browser-test';
for (const key of ['TIMEWEB_API_KEY','TIMEWEB_LITE_API_KEY','TIMEWEB_VISION_API_KEY','TIMEWEB_LITE_VISION_API_KEY','TIMEWEB_PRO_ENDPOINTS','TIMEWEB_LITE_ENDPOINTS','MODELS_MANUAL']) process.env[key] = '';
const { db } = await import('../src/db.js');
const intervals: any[] = [], originalInterval = globalThis.setInterval;
globalThis.setInterval = ((...args: any[]) => { const timer = (originalInterval as any)(...args); intervals.push(timer); return timer; }) as any;
const ai = await import('../src/services/ai.js'); globalThis.setInterval = originalInterval;
const ws = await import('../src/ws-clients.js');
const confirmations = await import('../src/services/pc-command-confirmations.js');
const { getUserById } = await import('../src/services/chats.js');
db.prepare("INSERT INTO users (id, name, status, is_admin) VALUES (81, 'User', 'approved', 1)").run();
const user = getUserById(81)!;
const png = Buffer.from([137,80,78,71,13,10,26,10]).toString('base64');
const messages: any[] = [], client: any = { accountId: 81, connectionId: 'test', lastPongAt: Date.now(), lastMessageAt: Date.now(), pendingIpc: new Map() };
let siteAllowed = true, approval = false, approvalSeen = false;
let batchMode = false, batchStopped = false, approvalCount = 0;
const points = [{ x: .5, y: .4 }, { x: .7, y: .6 }];
client.ws = { readyState: 1, send: (text: string) => {
  const packet = JSON.parse(text); messages.push(packet);
  if (packet.type === 'execute_ipc') queueMicrotask(() => {
    const pending = client.pendingIpc.get(packet.request_id); client.pendingIpc.delete(packet.request_id);
    const payload = packet.payload;
    if (payload.action === 'list_tabs') pending.resolve({ activeTabId: 7, assigned: !!payload.agent,
      tabs: [{ id: 7, title: 'Docs', url: 'https://example.test/', owned: payload.agent?.key === 'owner', displayed: true, visible: true }] });
    else if (payload.action === 'switch_tab') pending.resolve({ activeTabId: payload.tab_id, visible: payload.shared_preview === true });
    else if (payload.action === 'screenshot') pending.resolve({ snapshot_id: 'shot', mime_type: 'image/png', screenshot_base64: png, width: 800, height: 600 });
    else if (payload.action === 'check_site_permission') {
      assert.equal(payload.permission_action, 'click'); assert.equal(payload.snapshot_id, 'shot'); if (batchMode) assert.deepEqual(payload.points, points); else assert.equal(payload.x, .5);
      pending.resolve({ tab_id: 7, allowed: siteAllowed, origin: 'https://example.test' });
    } else { assert.equal(payload.action, batchMode ? 'click_coordinates_batch' : 'click_coordinates'); assert.equal(payload.expected_origin, 'https://example.test'); pending.resolve(batchMode ? { action: payload.action, status: batchStopped ? 'stopped' : 'success', completed: batchStopped ? 1 : 2, total: 2, ...(batchStopped ? { reason: 'browser_screenshot_stale' } : {}) } : { action: 'click_coordinates' }); }
  });
  if (approval && packet.action === 'browser_action_confirmation') queueMicrotask(() => {
    const pending = confirmations.getPendingPcConfirmation(packet.value.confirmation_id)!;
    assert.equal(pending.payload.ipcType, 'browser_control');
    const command = (pending.payload as any).ipcPayload;
    if (['open', 'new_tab', 'close_tab'].includes(command.action)) {
      assert.equal(packet.value.action_type, command.action === 'close_tab' ? 'close_tab' : 'open');
      if (command.action === 'close_tab') {
        assert.equal(command.tab_id, 7);
        assert.match(packet.value.description, /example\.test/);
      } else {
        assert.equal(command.url, 'https://example.test/');
        assert.ok(!('background' in command));
        assert.equal(command.shared_preview, command.action === 'open');
        assert.equal(command.placement, undefined);
      }
      confirmations.deletePendingPcConfirmation(packet.value.confirmation_id);
      pending.resolve({ action: command.action });
      return;
    }
    assert.equal(command.tab_id, 7);
    assert.equal(command.snapshot_id, 'shot');
    if (batchMode) assert.deepEqual((pending.payload as any).ipcPayload.points, points); else assert.equal((pending.payload as any).ipcPayload.x, .5);
    assert.equal((pending.payload as any).ipcPayload.action, batchMode ? 'click_coordinates_batch' : 'click_coordinates');
    assert.equal(packet.value.action_type, 'click'); assert.equal(packet.value.target_element, undefined);
    approvalCount++; approvalSeen = true; confirmations.deletePendingPcConfirmation(packet.value.confirmation_id); pending.resolve(batchMode ? { action: 'click_coordinates_batch', status: 'stopped', completed: 1, total: 2, reason: 'browser_screenshot_stale' } : { action: 'click_coordinates' });
  });
} };
ws.registerWsClient(client);
const sink = { items: [] as any[] }, actionSink: any = { value: null };
const run = (args: any, autoReject = false, supportsVision = true) => ai.runTool(user, 0, 'browser_control', JSON.stringify(args), async () => { throw new Error('unexpected model call'); }, undefined, undefined, actionSink, undefined, undefined, undefined, { currentModelSupportsVision: supportsVision, directImageSink: sink, browserAgent: { key: 'owner', callId: 'call', chatId: 1 } }, autoReject);
try {
  for (const supportsVision of [true, false]) {
    const browser = ai.getAvailableToolDefinitions(81, { desktop: true, supportsVision })
      .find(t => t.function.name === 'browser_control').function;
    const fields = browser.parameters.properties;
    assert.ok(fields.shared_preview && fields.viewport && fields.placement);
    assert.ok(!('background' in fields));
    assert.doesNotMatch(browser.description, /background=/);
  }
  let result = await run({ action: 'screenshot' });
  assert.ok(result.includes('loaded_for_direct_view')); assert.equal(sink.items[0].base64, png);
  assert.ok(!result.includes(png), 'tool text must not contain image bytes');
  assert.ok((await run({ action: 'screenshot' }, false, false)).includes('question is required'), 'helper mode still requires a task');
  result = await run({ action: 'click_coordinates', snapshot_id: 'shot', x: .5, y: .4 }); assert.ok(result.includes('success'));
  const before = messages.filter(message => message.payload?.action === 'click_coordinates').length;
  siteAllowed = false;
  result = await run({ action: 'click_coordinates', snapshot_id: 'shot', x: .5, y: .4 }, true);
  assert.ok(result.includes('rejected')); assert.equal(messages.filter(message => message.payload?.action === 'click_coordinates').length, before, 'auto mode cannot bypass confirmation');
  approval = true; result = await run({ action: 'click_coordinates', snapshot_id: 'shot', x: .5, y: .4 });
  assert.ok(approvalSeen); assert.ok(result.includes('success'));
  result = await run({ action: 'click_coordinates', snapshot_id: 'shot', x: 9, y: .4 }); assert.ok(result.includes('error'));

  batchMode = true; approval = false; siteAllowed = true;
  const batchArgs = { action: 'click_coordinates_batch', snapshot_id: 'shot', points };
  result = await run(batchArgs); assert.ok(result.includes('"completed":2')); assert.ok(result.includes('"total":2'));
  batchStopped = true;
  result = await run(batchArgs); assert.ok(result.includes('"status":"stopped"')); assert.ok(result.includes('"completed":1')); assert.ok(result.includes('browser_screenshot_stale'));
  siteAllowed = false; approval = true;
  const approvalsBefore = approvalCount;
  result = await run(batchArgs); assert.equal(approvalCount, approvalsBefore + 1, 'one confirmation for the whole batch');
  assert.ok(result.includes('"status":"stopped"')); assert.ok(result.includes('"completed":1'));
  const sentBefore = messages.length;
  for (const invalid of [[],[null],[{x:2,y:0}],[{x:'0.5',y:.4}],Array(21).fill(points[0])]) {
    assert.ok((await run({ ...batchArgs, points: invalid })).includes('"status":"error"'));
  }
  assert.equal(messages.length, sentBefore, 'invalid batches never reach IPC or confirmation');
  const countBefore = approvalCount;
  assert.ok((await run(batchArgs, true)).includes('rejected'));
  assert.equal(approvalCount, countBefore, 'auto rejection cannot approve a batch');
  const previous = messages.length;
  assert.ok((await run({ action: 'list_tabs' })).includes('Docs'));
  assert.equal(messages.length, previous + 1, 'listing tabs must not open the panel');
  assert.ok((await run({ action: 'switch_tab', tab_id: 8 })).includes('"activeTabId":8'));
  assert.ok((await run({ action: 'switch_tab', tab_id: 0 })).includes('"status":"error"'));
  await run({ action: 'switch_tab', tab_id: 7, shared_preview: true });
  assert.equal(messages.at(-1).payload.shared_preview, true, 'show this tab in the browser');
  await run({ action: 'switch_tab', tab_id: 7, shared_preview: true, placement: 'right' });
  assert.equal(messages.at(-1).payload.placement, 'right');
  await run({ action: 'switch_tab', tab_id: 7, placement: 'right' });
  assert.ok(!messages.at(-1).payload.placement, 'placement alone must not open another window');
  assert.ok((await run({ action: 'new_tab', url: 'https://example.test/' }, true)).includes('rejected'));
  assert.ok((await run({ action: 'open', url: 'https://example.test/' })).includes('"action":"open"'));
  assert.ok((await run({ action: 'new_tab', url: 'https://example.test/' })).includes('new_tab'));
  assert.ok((await run({ action: 'close_tab', tab_id: 7 })).includes('close_tab'));
  const open = (value: any) => ai.runTool(user, 0, 'desktop_action', JSON.stringify({ action: 'open_widget', target: 'browser', value }), async () => { throw new Error('unexpected model'); }, undefined, undefined, actionSink);
  await open({ layout: 'external', maximize: true }); assert.equal(actionSink.value.value.maximize, true);
  assert.ok((await open({ layout: 'invalid' })).includes('error'));
  assert.ok((await open({ layout: 'fullscreen', maximize: true })).includes('error'));
  const sidebar = (key: string) => ai.runTool(user, 0, 'desktop_action', JSON.stringify({
    action: 'open_widget', target: 'browser', value: { layout: 'sidebar' },
  }), async () => { throw Error('unexpected model'); }, undefined, undefined, actionSink, undefined, undefined, undefined,
  { browserAgent: { key, callId: 'call', chatId: 1 } });
  const selected = JSON.parse(await sidebar('owner'));
  assert.equal(selected.tab_id, 7);
  assert.equal(selected.visible, true);
  assert.equal(messages.at(-1).payload.shared_preview, true);
  assert.equal(actionSink.value, null, 'the selected tab opens the tool itself');
  await sidebar('another');
  assert.equal(actionSink.value.value.layout, 'sidebar', 'other previews do not block opening the browser');
  console.log('PASS: actual backend tools and IPC, direct pixels, session permission, confirmation payload/approval, automatic rejection and widget layout validation');
} finally {
  ws.unregisterWsClient(client); for (const timer of intervals) clearInterval(timer); db.close();
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbPath + suffix); } catch {} }
}
