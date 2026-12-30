import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const { hideWhen, parseVisibility } = createRequire(import.meta.url)('../src/main/desktop-visibility');

test('desktop effect rules override fullscreen detection locally and match executable names only', () => {
  const policy = parseVisibility('{');
  assert.equal(hideWhen(policy, 'RDR2.exe', true), 'fullscreen');
  assert.equal(hideWhen(policy, 'chrome.exe', false), 'never');
  const custom = parseVisibility(JSON.stringify({ mode: 'fullscreen', rules: [
    { app: 'RDR2.exe', hide: false }, { app: 'rdr2.exe', hide: true },
    { app: 'C:/private/App.exe', hide: true }, { app: 'Игра.exe', hide: true },
  ] }));
  assert.equal(custom.rules.length, 2);
  assert.equal(hideWhen(custom, 'rdr2.EXE', true), 'never');
  assert.equal(hideWhen(custom, 'chrome.exe', false), 'fullscreen');
  custom.mode = 'never';
  assert.equal(hideWhen(custom, 'game.exe', true), 'never');
  assert.equal(hideWhen(custom, 'игра.exe', false), 'always');
});

const { DesktopRuntime } = createRequire(import.meta.url)('../src/renderer/lib/desktop-runtime');

test('a late projection receives the current tree, never a partial update or another owner’s card', () => {
  const { effectRuntime } = createRequire(import.meta.url)('../src/renderer/lib/native-effect-runtime');
  const runtime = effectRuntime({}, {});
  const owner = { postMessage() {} }, messages = [];
  runtime.mount(1, ['WindowOverlay']);
  runtime.connect(owner, 1, 'WindowOverlay');
  const root = [0, 'root', {}, [1]];
  const text = value => [1, '#', { text: value }, []];
  runtime.updateCard(owner, JSON.stringify({ full: true, rows: [root, text('old')] }));
  runtime.updateCard(owner, JSON.stringify({ full: false, rows: [text('new')] }));
  runtime.updateCard({}, JSON.stringify({ full: false, rows: [text('wrong')] }));
  runtime.mount(2, ['Widget'], undefined, '', false);
  runtime.connect({ postMessage: data => messages.push(data) }, 2, 'Widget');
  assert.deepEqual(messages, [{ card: { full: true, rows: [root, text('new')] } }]);
  runtime.disconnect(owner);
  assert.deepEqual(messages.at(-1), { snapshot: null });
});

test('message transforms are scoped to their chat surface even with identical bubble IDs', () => {
  const { effectRuntime } = createRequire(import.meta.url)('../src/renderer/lib/native-effect-runtime');
  const doc = {}, calls = [];
  const messages = { apply: (...args) => calls.push(args), clear: id => calls.push([id]) };
  function mount(surface) {
    const runtime = effectRuntime(doc, {});
    const owner = { postMessage() {} };
    runtime.mount(surface + 10, ['WindowOverlay']);
    runtime.connect(owner, surface + 10, 'WindowOverlay');
    runtime.update({ surface, visible: true, anchors: [], origin: { x: 0, y: 0 } });
    const unbind = runtime.bindMessages(surface, messages);
    return { runtime, owner, unbind };
  }
  const theme = mount(1), widget = mount(2);
  const move = { surface: 2, id: 8, pose: { x: 10 } };
  widget.runtime.transform(theme.owner, move);
  widget.runtime.transform(widget.owner, { ...move, surface: 1 });
  widget.runtime.transform(widget.owner, move);
  theme.unbind();
  widget.runtime.transform(widget.owner, { ...move, pose: null });
  assert.deepEqual(calls, [[2, 8, { x: 10 }], [1], [2, 8, null]]);
});

test('switching a wallpaper theme off and back leaves only live automatic sources', () => {
  const runtime = new DesktopRuntime();
  const offer = (name, widget = false) => {
    const client = { controllerToken: name, setScreens() {} };
    const release = runtime.offerWallpaper({ client, name, widget, denied: false, selected: false });
    runtime.updateWallpaper(client, false, true);
    return release;
  };
  const sources = () => runtime.wallpaperSources().map(item => item.name);
  offer('tram', true);
  const disable = offer('shore');
  assert.deepEqual(sources(), ['shore', 'tram']);
  disable();
  assert.deepEqual(sources(), ['tram']);
  offer('shore');
  assert.deepEqual(sources(), ['shore', 'tram']);
});

test('a passive wallpaper keeps its controller alive without hiding local objects', () => {
  const { effectRuntime } = createRequire(import.meta.url)('../src/renderer/lib/native-effect-runtime');
  const runtime = effectRuntime({}, {});
  const messages = [];
  const port = { postMessage: message => messages.push(message) };
  runtime.mount(1, ['WindowOverlay']);
  const state = { desktop: true, tracking: true, windows: [], displays: [], widgets: {}, slots: {} };
  runtime.setScreens(state, false);
  runtime.connect(port, 1, 'WindowOverlay');
  assert.ok(messages.some(m => m.keepAlive));
  assert.ok(!messages.some(m => m.desktop));
  runtime.setScreens(state, true);
  assert.ok(messages.at(-2).screenUpdate);
  assert.equal(messages.at(-1).desktop, true);
  runtime.setScreens(state, false);
  assert.deepEqual(messages.filter(m => 'desktop' in m).map(m => m.desktop), [true, false]);
});

test('a paused wallpaper catches up once while its sibling overlay keeps receiving snapshots', () => {
  const { effectRuntime } = createRequire(import.meta.url)('../src/renderer/lib/native-effect-runtime');
  const runtime = effectRuntime({}, {});
  const background = [], overlay = [];
  function connect(surface, layer, received) {
    const port = { postMessage: m => { if (m.snapshot) received.push(m.snapshot); } };
    runtime.mount(surface, [layer]);
    runtime.connect(port, surface, layer);
    return port;
  }
  const owner = connect(1, 'WindowOverlay', []);
  const wallpaper = connect(2, 'DesktopWallpaper', background);
  connect(3, 'DesktopOverlay', overlay);
  runtime.publish(owner, '1');
  runtime.setWallpaperPaused(wallpaper, true);
  runtime.publish(owner, '2');
  runtime.publish(owner, '3');
  assert.deepEqual(background, ['1']);
  assert.deepEqual(overlay, ['1', '2', '3']);
  runtime.setWallpaperPaused(wallpaper, false);
  runtime.publish(owner, '4');
  assert.deepEqual(background, ['1', '3', '4']);
});

test('desktop clients share a lazy session and only authorized clients see desktop windows', async () => {
  let receive, subscriptions = 0, opened = 0, closed = 0;
  const calls = [];
  globalThis.window = {
    addEventListener() {}, removeEventListener() {},
    electronAPI: {
      onEffectScreens(fn) { receive = fn; subscriptions++; return () => subscriptions--; },
      effectScreenSession(...args) { calls.push(args); },
    },
    open() {
      opened++;
      const child = { close() { closed++; }, document: {
        createElement() { return {}; }, head: { append() {} }, body: {},
      }};
      child.document.body.ownerDocument = { defaultView: child };
      return child;
    },
  };
  const runtime = new DesktopRuntime();
  assert.equal(subscriptions, 0);
  const connect = (controllerToken, desktop, layers = ['DesktopOverlay']) => {
    const client = { controllerToken, setScreens(state) { this.state = state; } };
    return { client, detach: runtime.connect(client, desktop, layers) };
  };
  const local = connect('local', false), a = connect('a', true);
  const token = calls[0][0];
  const frame = { token, desktop: true, displays: [{ id: 1, rect: { x: 0, y: 0, width: 800, height: 640 }, workArea: { x: 0, y: 0, width: 800, height: 600 } }], windows: [{ kind: 'external' }], widgets: { 1: {} } };
  receive(frame);
  const b = connect('b', true);
  receive(frame);
  assert.equal(subscriptions, 1);
  assert.equal(opened, 1);
  assert.deepEqual(local.client.state.windows, []);
  assert.deepEqual(local.client.state.widgets, {});
  assert.equal(b.client.state, frame);
  const wallpaper = connect('sky', true, ['DesktopWallpaper']);
  const layers = () => runtime.snapshot().map(s => s.layer);
  assert.deepEqual(layers(), ['DesktopOverlay', 'DesktopWallpaper']);
  assert.equal(opened, 2);
  const both = connect('both', true, ['DesktopOverlay', 'DesktopWallpaper']);
  wallpaper.detach();
  assert.equal(opened, 2);
  assert.equal(closed, 0);
  both.detach();
  await Promise.resolve();
  assert.deepEqual(layers(), ['DesktopOverlay']);
  assert.equal(closed, 1);
  a.detach();
  assert.deepEqual(calls.at(-1), [token, 'desktop', ['b']]);
  assert.equal(closed, 1);
  // With no other overlay client, changing just the wallpaper must preserve the input document.
  const overlay = runtime.snapshot()[0].host;
  const withWallpaper = ['DesktopOverlay', 'DesktopWallpaper'];
  runtime.connect(b.client, true, withWallpaper);
  assert.deepEqual(layers(), withWallpaper);
  runtime.connect(b.client, true, ['DesktopOverlay']);
  await Promise.resolve();
  assert.deepEqual(layers(), ['DesktopOverlay']);
  assert.equal(runtime.snapshot()[0].host, overlay);
  const detach = runtime.connect(b.client, true, withWallpaper);
  assert.deepEqual(layers(), withWallpaper);
  assert.equal(runtime.snapshot()[0].host, overlay);
  const normal = runtime.snapshot();
  receive({ ...structuredClone(frame), wallpaperCovered: true });
  assert.equal(runtime.snapshot(), normal); // disabled by default, display layout unchanged
  runtime.setPauseWallpaperFullscreen(true);
  await Promise.resolve();
  assert.equal(runtime.wallpaperPaused(), true);
  assert.deepEqual(layers(), withWallpaper);
  assert.equal(runtime.snapshot()[1].host, normal[1].host);
  assert.equal(runtime.snapshot()[0].host, overlay);
  receive({ ...frame, wallpaperCovered: false });
  assert.equal(runtime.wallpaperPaused(), false);
  assert.deepEqual(layers(), withWallpaper);
  assert.equal(runtime.snapshot()[1].host, normal[1].host);
  assert.equal(runtime.snapshot()[0].host, overlay);
  receive({ ...frame, wallpaperCovered: true });
  detach();
  await Promise.resolve();
  assert.equal(closed, 4);
  assert.equal(runtime.wallpaperPaused(), false);
  assert.equal(subscriptions, 1);
  receive(frame); // Last desktop frame still in transit after switching to workspace only.
  assert.equal(opened, 4);
  local.detach();
  assert.equal(subscriptions, 0);
  assert.deepEqual(calls.at(-1), [token, 'stop']);
  receive(frame);
  assert.equal(opened, 4);
});

test('a down delivered to Chatter hits the attached display zone once without a prior hover', () => {
  const { effectInteraction } = createRequire(import.meta.url)('../src/renderer/lib/native-effect-interaction');
  let down;
  globalThis.window = {
    addEventListener(type, handler) { if (type === 'pointerdown') down = handler; },
    removeEventListener() {},
    electronAPI: { getZoomFactor: () => 1.25, onEffectScreens() {}, effectScreenSession() {} },
  };
  const runtime = new DesktopRuntime(), events = [];
  const detach = runtime.connect({ controllerToken: 'test', setScreens() {} }, true);
  runtime.input.windows = [{ kind: 'main', visible: true, id: 7 }];
  const win = new EventTarget();
  const root = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: win }, setPointerCapture() {}, hasPointerCapture: () => false,
  });
  const scene = { visible: true, width: 800, height: 600, origin: { x: 0, y: 0 }, view: { x: -800, y: 0, scale: 1 } };
  const layer = effectInteraction({ parentElement: root, dataset: {} }, scene,
    { postMessage: m => events.push(m.interaction) }, runtime.input);
  const event = { isTrusted: true, isPrimary: true, pointerId: 1, button: 0, pointerType: 'mouse',
    screenX: -600, screenY: 200, clientX: 80, clientY: 80, preventDefault() {}, stopImmediatePropagation() {},
    target: { closest: () => null, ownerDocument: { documentElement: root } } };
  const zone = { id: 1, x: 190, y: 190, width: 30, height: 30 };
  layer.update({ ...zone, windowId: 8 });
  down(event);
  layer.update({ ...zone, windowId: 7 });
  down({ ...event, target: { closest: () => true } });
  assert.equal(events.length, 0);
  down(event);
  win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1, clientX: 80, clientY: 80 }));
  assert.deepEqual(events.map(e => [e.type, e.x, e.y]), [['down',200,200], ['up',200,200], ['click',200,200]]);
  assert.equal(runtime.input.drag, undefined);
  layer.dispose();
  assert.equal(runtime.input.attached.size, 0);
  detach();
});

test('layers share one site per extension, recover together and reject stale replies', () => {
  const { effectSite } = createRequire(import.meta.url)('../src/renderer/lib/effect-site');
  const { isEffectUrl } = createRequire(import.meta.url)('../src/main/native-effect-frame');
  const owner = {}, site = effectSite(owner), first = site.snapshot();
  assert.equal(effectSite(owner), site);
  assert.notEqual(effectSite({}).snapshot(), first);
  assert(isEffectUrl(first) && isEffectUrl(first + '_library/three.js'));
  assert(!isEffectUrl(first + 'other.js') && !isEffectUrl('chatter-effect://other/'));
  const original = globalThis.window;
  let tick, stopped = 0;
  globalThis.window = { setInterval(fn) { tick = fn; return 1; }, clearInterval() { tick = undefined; } };
  try {
    const port = { postMessage() {} };
    const close = site.watch(port, () => stopped++);
    for (let i = 0; i < 5; i++) tick();
    assert(site.snapshot() && site.snapshot() !== first);
    assert.equal(stopped, 0);
    const next = { postMessage() {} };
    site.watch(next, () => stopped++);
    close();
    for (let i = 0; i < 5; i++) { tick(); site.alive(port, 5 + i); }
    assert.equal(stopped, 1);
    assert.equal(site.snapshot(), '');
    assert.equal(tick, undefined);
    site.retry();
    assert(isEffectUrl(site.snapshot()));
  } finally {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
});

test('external controls share a scan, discard late answers and never export native keys', async () => {
  const { watchControls } = createRequire(import.meta.url)('../src/renderer/lib/external-controls');
  const original = globalThis.window;
  const scans = [], replies = [], a = [], b = [];
  const first = { postMessage: m => a.push(m.externalControls) };
  const second = { postMessage: m => b.push(m.externalControls) };
  const rect = { x: 0, y: 0, width: 800, height: 600 };
  const state = { token: 'test', desktop: true, tracking: true, displays: [{workArea: rect, scale: 1}],
    windows: [{kind: 'external', visible: true, id: 8, rect}] };
  globalThis.window = { electronAPI: { externalControls: (_, owner, id) => {
    scans.push(id);
    return new Promise(resolve => replies.push(resolve));
  } } };
  const tick = () => new Promise(resolve => setTimeout(resolve, 15));
  try {
    watchControls('one', first, state, [77]);
    await tick();
    assert.deepEqual(scans, []);
    watchControls('one', first, state, [8]);
    watchControls('two', second, state, true);
    await tick();
    assert.deepEqual(scans, [8]);
    replies.shift()([{key: 'internal', role: 'button', ...rect}]);
    await tick();
    assert.deepEqual(a.at(-1), b.at(-1));
    assert.equal(a.at(-1)[0].role, 'button');
    assert.equal('key' in a.at(-1)[0], false);
    watchControls('one', first, { ...state, desktop: false }, true);
    assert.deepEqual(a.at(-1), []);
    assert.equal(b.at(-1).length, 1);
    const uid = b.at(-1)[0].id;
    watchControls('two', second, { ...state, windows: [{...state.windows[0], minimized: true}] }, true);
    assert.deepEqual(b.at(-1), []);
    watchControls('two', second, state, true);
    await tick();
    replies.shift()([{key: 'internal', role: 'button', ...rect}]);
    await tick();
    assert.equal(b.at(-1)[0].id, uid);
    state.windows[0].rect = { ...rect, width: 460 };
    watchControls('two', second, state, true);
    await tick();
    watchControls('two');
    replies.shift()([{key: 'late', role: 'button', ...rect}]);
    await tick();
    assert.deepEqual(b.at(-1), []);
  } finally {
    watchControls('one');
    watchControls('two');
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
});
