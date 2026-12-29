import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mock } from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { UiInspections, UI_INSPECTION_TTL, inspectionSize } = require('../src/main/ui-inspection.ts');
const { InteractiveSample } = require('../src/main/interactive-sample.ts');
class Owner extends EventEmitter { dead = false; isDestroyed = () => this.dead; }
const owner: any = new Owner(), stranger: any = new Owner();
let closed = 0, changed = false;
const factory = async () => {
  const contents: any = new EventEmitter(); contents.dead = false; contents.isDestroyed = () => contents.dead;
  contents.executeJavaScriptInIsolatedWorld = async () => ({ ok: true, value: { snapshot_id: 's1', elements: [] } });
  return { view: { contents, close: () => { closed++; contents.dead = true; }, resize: async () => {} },
    width: 320, height: 240, version: 'draft-v1', current: () => !changed };
};
const manager = new UiInspections(factory);
const command = (input: any) => manager.command(owner, 'scope-a', { ...input, wait_ms: 0, screenshot: false });
const open = () => command({ action: 'open', surface: 'shell', id: 'fixture' });
const flush = () => new Promise(resolve => setImmediate(resolve));
assert.throws(() => inspectionSize({ width: 0, height: 240 }), /invalid_size/);
let result = await open();
await assert.rejects(manager.command(stranger, 'scope-a', { action: 'snapshot', session_id: result.session_id }), /session_not_found/);
await assert.rejects(manager.command(owner, 'scope-b', { action: 'snapshot', session_id: result.session_id }), /session_not_found/);
changed = true; await assert.rejects(command({ action: 'snapshot', session_id: result.session_id }), /draft_changed/); changed = false;
assert.equal(closed, 1);
result = await open(); owner.emit('destroyed'); await flush();
assert.equal(closed, 2); assert.equal(owner.listenerCount('did-start-navigation'), 0);

mock.timers.enable({ apis: ['setTimeout'] });
try {
  const pending = open(); await flush(); mock.timers.tick(0); result = await pending;
  mock.timers.tick(UI_INSPECTION_TTL); await flush();
  assert.equal(closed, 3);
  assert.equal((await command({ action: 'close', session_id: result.session_id })).status, 'closed');
  await assert.rejects(command({ action: 'snapshot', session_id: result.session_id }), /session_not_found/);
} finally { mock.timers.reset(); }

let release!: () => void;
const opening = new UiInspections(async () => { await new Promise<void>(resolve => { release = resolve; }); return factory(); });
const pending = opening.command(owner, 'scope-a', { action: 'open', surface: 'widget', id: 'fixture', request_id: 'pending', screenshot: false });
await flush(); await opening.command(owner, 'scope-a', { action: 'cancel', request_id: 'pending' }); release();
await assert.rejects(pending, /ui_cancelled|ui_owner_closed/); assert.equal(closed, 4);

const stale = await open();
changed = true;
await assert.rejects(open(), /draft_changed/);
changed = false;
await assert.rejects(command({ action: 'snapshot', session_id: stale.session_id }), /session_not_found/);
assert.equal(owner.listenerCount('destroyed'), 0);

const active = await Promise.all([open(), open(), open()]);
const invalid = await open();
await assert.rejects(command({ action: 'move_pointer', session_id: invalid.session_id, points: [{x:3,y:20},{x:320,y:240}] }), /ui_invalid_pointer_path/);
assert.equal(owner.listenerCount('did-start-navigation'), 1);
owner.emit('did-start-navigation', {}, 'about:blank#route', true, true);
await command({ action: 'snapshot', session_id: active[0].session_id });
owner.emit('did-start-navigation', {}, 'about:blank', false, true);
await flush();
for (const session of active) await assert.rejects(command({ action: 'snapshot', session_id: session.session_id }), /session_not_found/);
assert.equal(owner.listenerCount('did-start-navigation'), 0);
const navigating = opening.command(owner, 'scope-a', { action: 'open', surface: 'widget', id: 'fixture', screenshot: false });
await flush(); owner.emit('did-start-navigation', {}, 'about:blank', false, true); release();
await assert.rejects(navigating, /ui_cancelled/);
assert.equal(owner.listenerCount('destroyed'), 0);

const sample = new InteractiveSample(JSON.stringify({ preview: { storage: { count: 7 }, tools: { get_weather: { temperature: 20 } } } }));
assert.equal((sample.handle('appearance-shell:request', { method: 'service', operation: 'get_weather' })!.value as any).result.temperature, 20);
assert.equal((sample.handle('appearance-shell:storage', { request: { operation: 'read' } })!.value as any).snapshot.values.count, 7);
assert.equal((sample.handle('appearance-shell:request', { method: 'ai' })!.value as any).error, 'widget_preview_readonly');
console.log('PASS UI test sessions: ownership/scope isolation, draft invalidation, navigation cleanup, idle expiry, opening cancellation and shared sample storage/tool fixtures');
