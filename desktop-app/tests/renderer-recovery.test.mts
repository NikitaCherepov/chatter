import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const { RendererRecovery } = createRequire(import.meta.url)('../src/main/renderer-recovery.ts');

class Contents extends EventEmitter {
  reloads = 0;
  kills = 0;
  sequence = 0;
  mainFrame = {};
  ipc = new EventEmitter();
  isDestroyed = () => false;
  send(channel: string, sequence: number) {
    assert.equal(channel, 'renderer:probe');
    this.sequence = sequence;
  }
  reply(sequence = this.sequence, senderFrame = this.mainFrame) {
    this.ipc.emit('renderer:alive', { senderFrame }, sequence);
  }
  forcefullyCrashRenderer() { this.kills++; this.emit('render-process-gone'); }
  reload() { this.reloads++; }
}

function fixture(t: any) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const contents = new Contents(), failures: any[] = [];
  const recovery = new RendererRecovery(contents as any, {
    intervalMs: 10, onRecovery: state => failures.push(state),
  });
  t.after(() => recovery.dispose());
  return { contents, recovery, failures, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test('only widget owners are probed, including during document loads and after a short stall', t => {
  const { contents, recovery, tick } = fixture(t);
  tick(1000);
  assert.equal(contents.sequence, 0);
  recovery.watch();
  recovery.watch();
  contents.emit('did-start-loading');
  for (let i = 0; i < 10; i++) { tick(40); contents.reply(); }
  for (let i = 0; i < 6; i++) { tick(10); contents.reply(contents.sequence - 1); }
  assert.equal(contents.sequence, 46);
  assert.equal(contents.kills, 0);
  recovery.dispose();
  tick(100);
  assert.equal(contents.sequence, 46);
  assert.equal(contents.ipc.listenerCount('renderer:alive'), 0);
});

test('missing responses recover once, ignoring replies from a previous mount or subframe', async t => {
  const { contents, recovery, failures, tick } = fixture(t);
  recovery.watch(); tick(10);
  const old = contents.sequence;
  recovery.dispose(); recovery.watch();
  tick(40);
  contents.reply(old);
  contents.reply(contents.sequence, {});
  assert.equal(contents.kills, 0);
  tick(10); await Promise.resolve();
  assert.equal(contents.kills, 1);
  assert.equal(contents.reloads, 1);
  assert.equal(failures[0].reason, 'watchdog');
  assert.equal(recovery.getState().safeMode, true);
  contents.emit('did-finish-load'); tick(1000);
  assert.equal(contents.kills, 1);
  assert.equal(recovery.enableCustomUi().safeMode, false);
  recovery.watch(); tick(50); await Promise.resolve();
  assert.equal(contents.reloads, 2);
});

test('sleep clears missed checks and closing a window stops monitoring', t => {
  const { contents, recovery, failures, tick } = fixture(t);
  recovery.watch(); tick(40);
  recovery.pause(); tick(100000);
  recovery.resume(); tick(40); contents.reply();
  contents.emit('destroyed');
  tick(100000); contents.emit('render-process-gone');
  assert.equal(failures.length, 0);
});

test('a crashed widget renderer is already gone and must not be killed twice', () => {
  const contents = new Contents();
  const recovery = new RendererRecovery(contents as any, { onRecovery() {} });
  recovery.watch();
  contents.emit('render-process-gone');
  assert.equal(contents.reloads, 1);
  assert.equal(contents.kills, 0);
  assert.equal(recovery.getState().reason, 'renderer-gone');
});
