import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const { RendererRecovery } = createRequire(import.meta.url)('../src/main/renderer-recovery.ts');

class Contents extends EventEmitter {
  reloads = 0;
  kills = 0;
  probes = 0;
  reply: () => Promise<unknown> = () => Promise.resolve();
  isDestroyed = () => false;
  executeJavaScript = (source: string) => { assert.equal(source, 'void 0'); this.probes++; return this.reply(); };
  forcefullyCrashRenderer = () => { this.kills++; this.emit('render-process-gone'); };
  reload = () => { this.reloads++; this.emit('did-start-loading'); };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function fixture(t: any) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const contents = new Contents(), failures: any[] = [];
  let prompts = 0;
  const recovery = new RendererRecovery(contents as any, {
    intervalMs: 10, timeoutMs: 40, startupMs: 100,
    onRecovery: state => failures.push(state),
    requestRestart: async () => { prompts++; return false; },
  });
  t.after(() => recovery.dispose());
  return { contents, recovery, failures, prompts: () => prompts };
}
test('healthy checks do not reload; navigation invalidates a late probe', async t => {
  const { contents, failures } = fixture(t);
  contents.emit('did-finish-load');
  t.mock.timers.tick(10); await flush();
  assert.equal(contents.probes, 1);
  assert.equal(contents.reloads, 0);
  let reject!: (e: Error) => void;
  contents.reply = () => new Promise((_resolve, fail) => { reject = fail; });
  t.mock.timers.tick(10);
  contents.emit('did-start-loading');
  contents.emit('did-finish-load');
  reject(Error('old document')); await flush();
  assert.equal(failures.length, 0);
});
test('hung JS is killed externally, safe mode precedes reload, repeated faults do not loop', async t => {
  const { contents, recovery, failures, prompts } = fixture(t);
  contents.reply = () => new Promise(() => {});
  contents.emit('did-finish-load');
  t.mock.timers.tick(10);
  t.mock.timers.tick(40); await flush();
  assert.equal(contents.kills, 1);
  assert.equal(contents.reloads, 1);
  assert.equal(recovery.getState().safeMode, true);
  assert.equal(failures[0].reason, 'watchdog');
  contents.emit('did-finish-load');
  // Restoring optional UI is explicit and never resets the restart budget.
  assert.equal(recovery.enableCustomUi().safeMode, false);
  t.mock.timers.tick(10); t.mock.timers.tick(40); await flush();
  assert.equal(prompts(), 1);
  assert.equal(contents.reloads, 1);
  assert.equal(recovery.getState().safeMode, true);
});
test('paused computer cannot trigger recovery; disposal removes monitoring', async t => {
  const { contents, recovery, failures } = fixture(t);
  contents.reply = () => new Promise(() => {});
  contents.emit('did-finish-load'); t.mock.timers.tick(10);
  recovery.pause(); t.mock.timers.tick(100000); await flush();
  assert.equal(failures.length, 0);
  recovery.resume(); t.mock.timers.tick(10); t.mock.timers.tick(40); await flush();
  assert.equal(contents.reloads, 1);
  recovery.dispose();
  t.mock.timers.tick(100000); contents.emit('render-process-gone'); await flush();
  assert.equal(contents.reloads, 1);
});
test('startup hang and renderer crash recover even before a normal heartbeat', async t => {
  const { contents, recovery, failures } = fixture(t);
  t.mock.timers.tick(100); await flush();
  assert.equal(failures[0].reason, 'startup-timeout');
  assert.equal(contents.reloads, 1);
  contents.emit('did-finish-load');
  contents.emit('render-process-gone'); await flush();
  assert.equal(recovery.getState().reason, 'renderer-gone');
  assert.equal(contents.reloads, 1);
});
