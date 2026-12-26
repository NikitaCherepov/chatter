import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const { DesktopRuntime } = createRequire(import.meta.url)('../src/renderer/lib/desktop-runtime');

test('desktop clients share a lazy session and only authorized clients see desktop windows', () => {
  let receive, subscriptions = 0, opened = 0, closed = 0;
  const calls = [];
  globalThis.window = {
    electronAPI: {
      onEffectScreens(fn) { receive = fn; subscriptions++; return () => subscriptions--; },
      effectScreenSession(...args) { calls.push(args); },
    },
    open() {
      opened++;
      const child = { close() { closed++; } };
      return { document: { body: { style: {}, ownerDocument: { defaultView: child } } } };
    },
  };
  const runtime = new DesktopRuntime();
  assert.equal(subscriptions, 0);
  const connect = (controllerToken, desktop) => {
    const client = { controllerToken, setScreens(state) { this.state = state; } };
    return { client, detach: runtime.connect(client, desktop) };
  };
  const local = connect('local', false), a = connect('a', true);
  const token = calls[0][0];
  const frame = { token, desktop: true, displays: [{ id: 1 }], windows: [{ kind: 'external' }], widgets: { 1: {} } };
  receive(frame);
  const b = connect('b', true);
  receive(frame);
  assert.equal(subscriptions, 1);
  assert.equal(opened, 1);
  assert.deepEqual(local.client.state.windows, []);
  assert.deepEqual(local.client.state.widgets, {});
  assert.equal(b.client.state, frame);
  a.detach();
  assert.deepEqual(calls.at(-1), [token, 'desktop', ['b']]);
  assert.equal(closed, 0);
  b.detach();
  assert.equal(closed, 1);
  assert.equal(subscriptions, 1);
  receive(frame); // Last desktop frame still in transit after switching to workspace only.
  assert.equal(opened, 1);
  local.detach();
  assert.equal(subscriptions, 0);
  assert.deepEqual(calls.at(-1), [token, 'stop']);
  receive(frame);
  assert.equal(opened, 1);
});
