import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import sharp from 'sharp';
const require = createRequire(new URL('../../desktop-app/package.json', import.meta.url));
const ts = require('typescript');
const source = fs.readFileSync(new URL('../src/services/ai.ts', import.meta.url), 'utf8');
const start = source.indexOf("  if (toolName === 'capture_webcam') {");
const end = source.indexOf("  if (toolName === 'execute_visual_click')", start);
assert.ok(start > 0 && end > start);
const ast = ts.createSourceFile('ai.ts', source, ts.ScriptTarget.Latest, true);
const definition = ast.statements.find((node: any) => ts.isVariableStatement(node)
  && node.declarationList.declarations.some((decl: any) => decl.name.getText(ast) === 'buildCaptureWebcamTool')).getText(ast);
const code = ts.transpileModule(definition + '\nasync function capture(){' + source.slice(start, end)
  + '} exports.capture=capture;exports.definition=buildCaptureWebcamTool;', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const png = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#abcdef' } }).png().toBuffer();
let visionCalls = 0, captures = 0, approvals = 0, notifications = 0, denied = false;
const pending = new Map();
const outputs: any[] = [];
const context: any = { exports: {}, console, Buffer, toolName: 'capture_webcam', parsed: { purpose: 'What is on the desk?', camera_name: 'Desk camera' },
  user: { id: 1 }, signal: undefined, autoRejectHitl: false, generatedImages: outputs,
  desktopReady: async () => true,
  throwIfAborted: (signal?: AbortSignal) => signal?.throwIfAborted(), isDesktopOnline: () => true,
  sendToDesktop: () => { notifications++; return true; },
  waitForHitlConfirmation: async () => { approvals++; if (denied) throw Error('rejected_by_user'); return { approved: true }; },
  withRejectionComment: (value: any) => value,
  sendIpcToDesktop: async (_user: number, type: string) => {
    assert.equal(type, 'capture_webcam'); captures++;
    return { screenshot_base64: png.toString('base64'), camera: 'Desk camera' };
  },
  runTrackedVisionCompletion: async () => { visionCalls++; return { response: { choices: [{ message: { content: 'A desk.' } }] } }; },
  require: (name: string) => {
    if (name === 'node:crypto') return { randomUUID: () => 'fixture-confirmation' };
    if (name === 'sharp') return sharp;
    if (name === './media-assets.js') return { saveImageAsset: async () => ({ url: '/api/v1/images/webcam.jpg' }) };
    if (name === './pc-command-confirmations.js') return { registerPendingPcConfirmation: (id: string, value: any) => pending.set(id, value), deletePendingPcConfirmation: (id: string) => pending.delete(id) };
    throw Error(name);
  },
};
vm.runInNewContext(code, context);
assert.match(context.exports.definition().function.description, /automatically receive the image itself/);
context.subagentExtra = { currentModelSupportsVision: true, directImageSink: { items: [] } };
let reply = JSON.parse(await context.exports.capture());
assert.equal(reply.status, 'loaded_for_direct_view');
assert.equal(reply.images_loaded, 1);
assert.equal(reply.camera, 'Desk camera');
assert.equal(visionCalls, 0);
assert.equal(approvals, 1);
assert.equal(notifications, 1);
assert.equal(outputs.length, 1, 'photo still appears in the chat');
const image = context.subagentExtra.directImageSink.items[0];
assert.match(image.question, /Desk camera/); assert.match(image.question, /What is on the desk/);
assert.equal((await sharp(Buffer.from(image.base64, 'base64')).metadata()).format, 'jpeg');
assert.equal(reply.vision_result, undefined);
assert.ok(!JSON.stringify(reply).includes(image.base64), 'image bytes travel outside the text tool result');
context.subagentExtra = { currentModelSupportsVision: false, directImageSink: { items: [] } };
reply = JSON.parse(await context.exports.capture());
assert.equal(reply.vision_result, 'A desk.'); assert.equal(visionCalls, 1);
assert.equal(context.subagentExtra.directImageSink.items.length, 0);
context.subagentExtra = { currentModelSupportsVision: true };
reply = JSON.parse(await context.exports.capture());
assert.equal(reply.status, 'error'); assert.equal(visionCalls, 1, 'vision-capable runs never silently switch to description');
denied = true;
const before = captures;
reply = JSON.parse(await context.exports.capture());
assert.equal(reply.status, 'rejected'); assert.equal(captures, before, 'camera cannot be used after rejection');
context.autoRejectHitl = true;
reply = JSON.parse(await context.exports.capture());
assert.equal(reply.status, 'rejected'); assert.equal(captures, before, 'scheduled auto-rejection still protects the camera');
console.log('Webcam: automatic direct JPEG input, text-only fallback, chat attachment, confirmation and rejection passed');
