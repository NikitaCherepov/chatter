import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-inspect-ui-api-'));
process.env.API_DB_PATH = path.join(directory, 'test.sqlite');
process.env.UPLOADS_DIR = path.join(directory, 'uploads');
const { wsClients } = await import('../src/ws-clients.js');
const { inspectUiTool } = await import('../src/services/tools/inspect-ui.js');
const { imageToolSchema } = await import('../src/services/tools/images/tool-schema.js');
const { desktopToolDefinitions } = await import('../src/services/tools/registry.js');
const png = (await sharp({ create: { width: 96, height: 72, channels: 3, background: 'blue' } }).png().toBuffer()).toString('base64');
const session_id = '12345678-1234-1234-1234-123456789012';
let last: any, helperCalls = 0;
let response: any = { status: 'ready', session_id, surface: 'widget', id: 'clock', data_source: 'sample', snapshot_id: 'snapshot-1',
  elements: [{ ref: 'e1', name: 'Refresh' }], errors: [], captures: [{ preset: 'viewport', width: 96, height: 72, mime_type: 'image/png', screenshot_base64: png }] };
const client: any = { accountId: 81, lastPongAt: Date.now(), lastMessageAt: Date.now(), connectionId: 'inspect-ui', pendingIpc: new Map(),
  ws: { readyState: 1, send(raw: string, done?: () => void) {
    const packet = JSON.parse(raw); if (packet.type !== 'execute_ipc') return;
    assert.equal(packet.ipc_type, 'ui_inspection'); last = packet.payload; done?.();
    queueMicrotask(() => { const pending = client.pendingIpc.get(packet.request_id); client.pendingIpc.delete(packet.request_id); pending.resolve(response); });
  } } };
wsClients.set(81, client);
const sink: any = { items: [] };
const context: any = { userId: 81, timezoneOffset: 0, currentModelSupportsVision: true, directImageSink: sink,
  runVisionCompletion: async (request: any) => { helperCalls++; assert.match(JSON.stringify(request.messages), /Check button/); return { response: { choices: [{ message: { content: 'Looks correct' } }] } }; } };
try {
  assert.ok(desktopToolDefinitions.some(tool => tool.function.name === 'inspect_ui'));
  const vision = imageToolSchema(inspectUiTool.definition, true);
  assert.equal(vision.function.parameters.properties.question, undefined);
  assert.equal(vision.function.parameters.properties.image_mode, undefined);
  const inherited = imageToolSchema(vision, false);
  assert.ok(inherited.function.parameters.properties.question, 'nonvision children regain helper parameters');
  assert.deepEqual(inherited.function.parameters.properties.image_mode.enum, ['auto', 'description']);
  let result = JSON.parse(await inspectUiTool.handler({ action: 'open', surface: 'widget', id: 'clock' }, context));
  assert.deepEqual(last, { action: 'open', surface: 'widget', id: 'clock' });
  assert.equal(result.session_id, session_id); assert.equal(result.elements[0].ref, 'e1');
  assert.equal(result.inspection.status, 'loaded_for_direct_view'); assert.equal(sink.items.length, 1);
  assert.ok(!JSON.stringify(result).includes(png), 'pixels never leak into textual tool output');
  assert.equal(helperCalls, 0);
  const points = [{x:4,y:3},{x:41,y:55}];
  assert.ok(vision.function.parameters.properties.action.enum.includes('move_pointer'));
  await inspectUiTool.handler({ action: 'move_pointer', session_id, points }, context);
  assert.deepEqual(last, { action: 'move_pointer', session_id, points });
  const then_click = { name:'Pause', after_ms:500 };
  await inspectUiTool.handler({ action:'click', session_id, ref:'e1', snapshot_id:'snapshot-1', then_click }, context);
  assert.deepEqual(last.then_click, then_click);
  assert.equal(JSON.parse(await inspectUiTool.handler({ action:'click', session_id, then_click:{ ...then_click, after_ms:-1 } }, context)).error, 'ui_invalid_then_click');
  for (const invalid of [[], [{ x:-1,y:0 }], [{ x:0.5,y:1 }], Array(33).fill(points[0])])
    assert.equal(JSON.parse(await inspectUiTool.handler({ action:'move_pointer', session_id, points:invalid }, context)).error, 'ui_invalid_pointer_path');
  context.currentModelSupportsVision = false;
  result = JSON.parse(await inspectUiTool.handler({ action: 'click', session_id, snapshot_id: 'snapshot-1', ref: 'e1', question: 'Check button', image_mode: 'description' }, context));
  assert.equal(result.inspection.vision_result, 'Looks correct'); assert.equal(helperCalls, 1);
  assert.equal(last.question, undefined, 'helper instructions do not enter the desktop action payload');
  const frames = { count: 8, duration_ms: 2000 };
  const sheet = { ...response.captures[0], preset: 'frames', columns: 4, rows: 2, times_ms: [0,286,571,857,1143,1429,1714,2000] };
  response.captures = [sheet];
  assert.ok(vision.function.parameters.properties.frames);
  const previous = sink.items.length;
  result = JSON.parse(await inspectUiTool.handler({ action:'snapshot', session_id, frames }, { ...context, currentModelSupportsVision:true }));
  assert.deepEqual(last.frames, frames);
  assert.equal(sink.items.length, previous + 1);
  assert.match(sink.items.at(-1).question, /Animation frames/);
  assert.deepEqual(result.screenshots[0].times_ms, sheet.times_ms);
  assert.ok(!JSON.stringify(result).includes(png));
  response.captures = [{ ...sheet, preset: 'viewport' }];
  result = JSON.parse(await inspectUiTool.handler({ action:'snapshot', session_id, frames }, { ...context, currentModelSupportsVision:true }));
  assert.match(result.warning, /single screenshot/);
  const sent = last;
  for (const bad of [null, { count: 1, duration_ms: 500 }, { count: 13, duration_ms: 2000 }, { count: 8, duration_ms: 699 }, { ...frames, duration_ms: 5001 }])
    assert.equal(JSON.parse(await inspectUiTool.handler({ action:'click', session_id, frames:bad }, context)).error, 'ui_invalid_frames');
  assert.equal(JSON.parse(await inspectUiTool.handler({ action:'snapshot', session_id, frames, screenshot:false }, context)).error, 'ui_invalid_frames');
  assert.equal(last, sent, 'invalid frames rejected before sending any input');
  const helper = context.runVisionCompletion; context.runVisionCompletion = undefined;
  result = JSON.parse(await inspectUiTool.handler({ action: 'snapshot', session_id }, context));
  assert.equal(result.session_id, session_id); assert.equal(result.inspection.error, 'image_analysis_unavailable');
  assert.equal(result.elements[0].ref, 'e1', 'helper failure retains a usable session and DOM');
  context.runVisionCompletion = helper;
  response = { status: 'ready', session_id, errors: ['render error'], elements: [] };
  result = JSON.parse(await inspectUiTool.handler({ action: 'snapshot', session_id, screenshot: false }, context));
  assert.deepEqual(result.errors, ['render error']); assert.equal(helperCalls, 1);
  assert.equal(JSON.parse(await inspectUiTool.handler({ action: 'open', surface: 'shell', id: '../escape' }, context)).error, 'ui_invalid_target');
  assert.equal(JSON.parse(await inspectUiTool.handler({ action: 'click', session_id: 'invented' }, context)).error, 'ui_invalid_session');
  response = { error: 'ui_draft_changed: reopen the current draft' };
  assert.match(JSON.parse(await inspectUiTool.handler({ action: 'snapshot', session_id }, context)).error, /draft_changed/);
  console.log('PASS inspect_ui: registered desktop tool, vision/child schemas, direct/helper images, refs/errors intact, no textual base64, no proposal and invalid target guards');
} finally {
  wsClients.delete(81);
  const { db } = await import('../src/db.js'); db.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
