import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../desktop-app/package.json', import.meta.url));
const ts = require('typescript');
const page = fs.readFileSync(new URL('../../desktop-app/src/renderer/pages/ChatPage.tsx', import.meta.url), 'utf8');
const start = page.indexOf("    if ((action.action === 'webcam_capture_confirmation'");
const end = page.indexOf("    if (action.action === 'email_confirmation'", start);
assert.ok(start > 0 && end > start);
let cards: any[] = [];
const context: any = { exports: {}, t: (key: string) => key, setWebcamCaptureConfirmations: (update: any) => { cards = update(cards); } };
vm.runInNewContext(ts.transpileModule('function receive(action:any){' + page.slice(start, end) + '}exports.receive=receive;', {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, context);
const request = { action: 'screen_capture_confirmation', value: { confirmation_id: 'screen', display_id: '2', purpose: 'Find the app' } };
context.exports.receive(request); context.exports.receive(request);
assert.equal(cards.length, 1);
assert.equal(cards[0].capture_type, 'screen'); assert.equal(cards[0].display_id, '2'); assert.equal(cards[0].purpose, 'Find the app');
context.exports.receive({ action: 'webcam_capture_confirmation', value: { confirmation_id: 'camera', camera_name: 'Camera' } });
assert.equal(cards.length, 2); assert.equal(cards[1].capture_type, undefined); assert.equal(cards[1].camera_name, 'Camera');
const main = fs.readFileSync(new URL('../../desktop-app/src/main/main.ts', import.meta.url), 'utf8');
const listStart = main.indexOf("  ipcMain.handle('list-monitors'");
const listEnd = main.indexOf("  ipcMain.handle('capture-screen'", listStart);
let handler: any;
vm.runInNewContext(ts.transpileModule(main.slice(listStart, listEnd), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, {
  ipcMain: { handle: (name: string, value: any) => { assert.equal(name, 'list-monitors'); handler = value; } },
  assertTrustedIpcSender: () => {},
  screen: { getAllDisplays: () => [{ id: 2, label: 'Monitor', bounds: { width: 1920, height: 1080 }, scaleFactor: 1 }] },
  desktopCapturer: { getSources: () => { throw Error('monitor listing must never capture images'); } },
});
const result = handler({});
assert.equal(result.displays[0].display_id, '2'); assert.equal(result.displays[0].name, 'Monitor');
assert.equal(result.displays[0].screenshot_base64, undefined);
console.log('Screen cards: shared capture queue, monitor/purpose fields, deduplication, webcam compatibility and screenshot-free monitor listing passed');
