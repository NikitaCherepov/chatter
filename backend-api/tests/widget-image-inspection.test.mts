import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-widget-inspection-'));
process.env.API_DB_PATH = path.join(temp, 'test.db');
process.env.UPLOADS_DIR = path.join(temp, 'uploads');
process.env.ENCRYPTION_KEY = 'widget-inspection-test';
const { db } = await import('../src/db.js');
const { wsClients } = await import('../src/ws-clients.js');
const { suggestWidgetTool } = await import('../src/services/tools/widgets.js');
const { describeImageTool } = await import('../src/services/tools/images/describe-image.js');
const { imageToolSchema } = await import('../src/services/tools/images/tool-schema.js');
const { runTool, getAvailableToolDefinitions } = await import('../src/services/ai.js');
const { getUserById } = await import('../src/services/chats.js');
const { updatePcCommandsSettings } = await import('../src/services/pc-commands.js');
const { getPendingPcConfirmation, deletePendingPcConfirmation } = await import('../src/services/pc-command-confirmations.js');

const png = (await sharp({ create: { width: 8, height: 6, channels: 3, background: 'red' } }).png().toBuffer()).toString('base64');
const captures = ['mini', 'strip', 'compact', 'full'].map(preset => ({ preset, width: 8, height: 6, mime_type: 'image/png', screenshot_base64: png }));
let reads = 0, requests = 0, helperCalls = 0;
let lastWidgetPayload: any;
let screenshotResponse: any = { status: 'valid', version: 'fixture', captures };
let lastConfirmation: string | undefined;
let onCard: (() => void) | undefined;
const client: any = { accountId: 81, connectionId: 'fixture', lastPongAt: Date.now(), lastMessageAt: Date.now(), pendingIpc: new Map(),
  ws: { readyState: 1, send(raw: string) {
    const packet = JSON.parse(raw);
    if (packet.type === 'execute_ipc') {
      requests++;
      if (packet.ipc_type === 'widget_workspace') lastWidgetPayload = packet.payload;
      const result = packet.ipc_type === 'widget_workspace' ? screenshotResponse : (() => {
        assert.equal(packet.ipc_type, 'read_file'); reads++;
        assert.equal(packet.payload.file_path, 'C:/Pictures/photo.png');
        return packet.payload.format === 'image' ? { image_base64: png, mime_type: 'image/png' }
          : { content: 'text', start_line: 1, read_lines: 1, total_lines: 1 };
      })();
      const pending = client.pendingIpc.get(packet.request_id);
      client.pendingIpc.delete(packet.request_id); pending.resolve(result);
    } else if (packet.action === 'file_action_confirmation') {
      lastConfirmation = packet.value.confirmation_id; onCard?.();
    }
  } } };
wsClients.set(81, client);
const sink = { items: [] as any[] };
const context = { userId: 81, timezoneOffset: 0, currentModelSupportsVision: true, directImageSink: sink,
  runVisionCompletion: async (request: any) => {
    helperCalls++;
    assert.ok(request.messages[1].content.some((part: any) => part.type === 'image_url'));
    return { response: { choices: [{ message: { content: 'Checked the layout' } }] } };
  } };
try {
  for (const supportsVision of [true, false]) {
    const definitions = getAvailableToolDefinitions(81, { desktop: true, supportsVision });
    for (const name of ['describe_image', 'suggest_widget']) {
      const schema = definitions.find(tool => tool.function.name === name).function.parameters;
      assert.equal('question' in schema.properties, !supportsVision, name + ' schema must match this model');
      assert.equal(schema.required.includes('question'), !supportsVision && name === 'describe_image');
    }
  }
  const visionDefinition = imageToolSchema(suggestWidgetTool.definition, true);
  assert.ok(!('question' in visionDefinition.function.parameters.properties));
  assert.ok('question' in imageToolSchema(visionDefinition, false).function.parameters.properties, 'non-vision subagent restores the helper schema');
  const directWithoutQuestion = JSON.parse(await describeImageTool.handler({ file_path: 'C:/Pictures/photo.png' }, {
    ...context, readLocalImage: async () => ({ image_base64: png, mime_type: 'image/png' }),
  }));
  assert.equal(directWithoutQuestion.status, 'loaded_for_direct_view');
  sink.items.length = 0;
  const result = JSON.parse(await suggestWidgetTool.handler({ id: 'clock', checkOnly: true, screenshots: 'all' }, context));
  assert.equal(result.status, 'valid'); assert.equal(result.inspection.images_loaded, 4);
  assert.equal(sink.items.length, 4); assert.equal(helperCalls, 0);
  assert.ok(sink.items[0].question.includes('mini'));
  assert.ok(!JSON.stringify(result).includes(png), 'pixels never appear in textual results');
  for (const checkOnly of [undefined, false, true]) {
    await suggestWidgetTool.handler({ id: 'clock', screenshots: 'all', ...(checkOnly === undefined ? {} : { checkOnly }) }, context);
    assert.equal(lastWidgetPayload.checkOnly, true, 'screenshots must never trigger the proposal branch, even with checkOnly omitted or false');
  }
  const savedScreenshotResponse = screenshotResponse;
  screenshotResponse = { status: 'valid' };
  await suggestWidgetTool.handler({ id: 'clock' }, context);
  assert.equal(lastWidgetPayload.checkOnly, false, 'a separate proposal call keeps working');
  await suggestWidgetTool.handler({ id: 'clock', checkOnly: true }, context);
  assert.equal(lastWidgetPayload.checkOnly, true, 'build-only validation stays read-only');
  screenshotResponse = savedScreenshotResponse;
  const helper = JSON.parse(await suggestWidgetTool.handler({ id: 'clock', screenshots: 'all', image_mode: 'description' }, context));
  assert.equal(helper.inspection.vision_result, 'Checked the layout'); assert.equal(helperCalls, 1);
  const fallback = JSON.parse(await suggestWidgetTool.handler({ id: 'clock', screenshots: 'all' }, { ...context, currentModelSupportsVision: false }));
  assert.equal(fallback.inspection.images_analyzed, 4); assert.equal(helperCalls, 2);
  screenshotResponse = { status: 'valid', captures: [captures[3]] };
  assert.equal(JSON.parse(await suggestWidgetTool.handler({ id: 'clock', screenshots: 'full' }, context)).inspection.images_loaded, 1);
  screenshotResponse = { status: 'valid', captures: [...captures.slice(0, 3), { ...captures[3], screenshot_base64: 'invalid' }] };
  const count = sink.items.length;
  assert.ok(JSON.parse(await suggestWidgetTool.handler({ id: 'clock', screenshots: 'all' }, context)).error);
  assert.equal(sink.items.length, count, 'invalid batch cannot add partial images');
  screenshotResponse = { status: 'valid' };
  assert.equal(JSON.parse(await suggestWidgetTool.handler({ id: 'clock', screenshots: 'all' }, context)).error, 'widget_screenshots_unavailable');
  const previous = requests;
  assert.ok(JSON.parse(await suggestWidgetTool.handler({ id: 'clock', screenshots: 'bad' }, context)).error);
  assert.ok(JSON.parse(await suggestWidgetTool.handler({ id: 'clock', screenshots: 'all', image_mode: 'direct' }, { ...context, currentModelSupportsVision: false })).error);
  assert.equal(requests, previous, 'bad requests are rejected before rendering');

  db.prepare("INSERT INTO users (id,name,status,is_admin) VALUES (81,'Owner','approved',1)").run();
  const user = getUserById(81)!;
  const imageArgs = { question: 'Read this picture', file_path: 'C:/Pictures/photo.png' };
  const invoke = (signal?: AbortSignal, available = true, autoReject = false, tool = 'describe_image') => runTool(user, 0, tool,
    JSON.stringify(tool === 'read_file' ? { file_path: imageArgs.file_path } : imageArgs), async () => { throw Error('unexpected completion'); },
    undefined, undefined, undefined, undefined, undefined, signal,
    { currentModelSupportsVision: true, directImageSink: sink, availableToolDefs: available ? [{ function: { name: 'read_file' } }] : [] }, autoReject);
  updatePcCommandsSettings(81, { file_read_enabled: true });
  assert.equal(JSON.parse(await invoke()).status, 'loaded_for_direct_view'); assert.equal(reads, 1);
  assert.equal(JSON.parse(await invoke(undefined, false)).status, 'error'); assert.equal(reads, 1, 'PC restrictions cannot be bypassed through describe_image');
  updatePcCommandsSettings(81, { file_read_enabled: false });
  assert.equal(JSON.parse(await invoke(undefined, true, true)).status, 'rejected'); assert.equal(reads, 1, 'background run cannot read without approval');
  const card = new Promise<void>(resolve => { onCard = resolve; });
  const approved = invoke(); await card;
  assert.equal(reads, 1, 'no file bytes read before approval');
  const pending = getPendingPcConfirmation(lastConfirmation!)!;
  assert.deepEqual(pending.payload, { ipcType: 'read_file', ipcPayload: { file_path: imageArgs.file_path, format: 'image' } });
  // The normal approve endpoint executes this exact pending IPC, then resolves it.
  pending.resolve({ image_base64: png, mime_type: 'image/png' });
  assert.equal(JSON.parse(await approved).status, 'loaded_for_direct_view');
  assert.equal(getPendingPcConfirmation(lastConfirmation!), undefined);
  const rejectCard = new Promise<void>(resolve => { onCard = resolve; });
  const rejected = invoke(); await rejectCard;
  getPendingPcConfirmation(lastConfirmation!)!.reject(Error('rejected_by_user:private'));
  const rejection = JSON.parse(await rejected);
  assert.equal(rejection.status, 'rejected'); assert.equal(rejection.user_comment, 'private'); assert.equal(reads, 1);
  const abort = new AbortController();
  const abortCard = new Promise<void>(resolve => { onCard = resolve; });
  const cancelled = invoke(abort.signal); await abortCard; abort.abort();
  assert.equal(JSON.parse(await cancelled).status, 'cancelled');
  assert.equal(getPendingPcConfirmation(lastConfirmation!), undefined);
  updatePcCommandsSettings(81, { file_read_enabled: true });
  assert.equal(JSON.parse(await invoke(undefined, true, false, 'read_file')).content, 'text', 'text reads keep working through shared permission flow');
  const explicit = JSON.parse(await describeImageTool.handler({ ...imageArgs, image_mode: 'description' }, {
    ...context, readLocalImage: async () => ({ image_base64: png, mime_type: 'image/png' }),
  }));
  assert.equal(explicit.vision_result, 'Checked the layout');
  console.log('PASS widget/local image inspection: direct/helper modes, no base64 text, complete batches, existing PC permission, approval/rejection/cancellation and PC restrictions');
} finally {
  if (lastConfirmation) deletePendingPcConfirmation(lastConfirmation);
  wsClients.delete(81); db.close(); fs.rmSync(temp, { recursive: true, force: true });
}
