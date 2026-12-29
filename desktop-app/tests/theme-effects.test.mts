import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { ThemeAudioController } = require('../src/renderer/lib/theme-audio');
const {
  setThemeEffectsPreferences,
  readThemeEffectsPreferences,
} = require('../src/renderer/lib/theme-effects-preferences');
const {
  parseThemeAudioAction,
  parseThemeEffectsPatch,
} = require('../src/main/theme-effects-types');
const values = new Map<string, string>();
Object.assign(globalThis, {
  window: new EventTarget(),
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  },
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('theme permissions queue once, isolate code and accounts, and revoke a live grant', async () => {
  const { ThemeAccess, themeCodeVersion, permissionIdentity, permissionState, setPermission } =
    require('../src/renderer/lib/theme-permissions');
  const code = (module: string) => themeCodeVersion({ effectSource: 'import "./a"', effectFiles: { 'a.ts': module } });
  const id = permissionIdentity('account', 'theme', await code('a'));
  const session = new ThemeAccess(id);
  const close = session.mount();
  const desktop = session.request('desktop'), nav = session.request('navigate');
  assert.equal(session.prompt().kind, 'desktop');
  session.decide('desktop', true);
  assert.equal(await desktop, true);
  assert.equal(session.prompt().kind, 'navigate');
  setPermission(id, 'navigate', true);
  assert.equal(await nav, true);
  assert.equal(permissionState(id, 'desktop'), 'session');
  assert.equal(await session.request('windows', false), false);
  assert.equal(session.prompt(), undefined);
  const windows = session.request('windows');
  assert.equal(session.prompt().kind, 'windows');
  session.decide('windows', true);
  assert.equal(await windows, true);
  assert.equal(permissionState(id, 'windows'), 'session');
  setPermission(id, 'windows', false);
  assert.equal(session.allowed('windows'), false);
  assert.equal(await session.request('windows'), false);
  assert.equal(session.allowed('desktop'), true);
  assert.equal(permissionState(permissionIdentity('other', 'theme', id.version), 'navigate'), 'off');
  assert.equal(permissionState(permissionIdentity('account', 'theme', await code('b')), 'navigate'), 'off');
  const service = session.request('service');
  assert.equal(session.prompt().kind, 'service');
  close();
  assert.equal(await service, false);
  assert.equal(permissionState(id, 'desktop'), 'off');
  const next = new ThemeAccess(id);
  const stop = next.mount();
  setPermission(id, 'windows', true);
  assert.equal(await next.request('navigate'), true);
  setPermission(id, 'navigate', false);
  assert.equal(await next.request('navigate'), false);
  stop();
  const restored = new ThemeAccess(id);
  const dispose = restored.mount();
  assert.equal(await restored.request('windows', false), true);
  dispose();
});

test('Apply draft keeps only permanent grants from the exact installed version', async () => {
  const { ThemeAccess, themeCodeVersion, permissionIdentity, permissionState, setPermission, carryDraftPermissions } =
    require('../src/renderer/lib/theme-permissions');
  const saved = { id: 'my-theme', revision: 3, effectSource: 'import "./a"', effectFiles: { 'a.ts': '1' } };
  const draft = { ...saved, effectFiles: { 'a.ts': '2' } };
  const identity = async (profile: typeof saved) => permissionIdentity('me', profile.id, await themeCodeVersion(profile));
  const before = await identity(saved), after = await identity(draft);
  const session = new ThemeAccess(before), stop = session.mount();
  session.decide('navigate', true);
  setPermission(before, 'desktop', true);
  await carryDraftPermissions('me', saved, { ...draft, id: 'different' });
  await carryDraftPermissions('me', { ...saved, effectFiles: {} }, draft);
  assert.equal(permissionState(after, 'desktop'), 'off');
  assert.equal(permissionState(before, 'desktop'), 'always');
  await carryDraftPermissions('me', saved, draft);
  stop();
  assert.equal(permissionState(after, 'desktop'), 'always');
  assert.equal(permissionState(after, 'navigate'), 'off');
  setPermission(after, 'desktop', false);
});

test('widget instances share one tool prompt, permanent grants follow updates and remain revocable', async () => {
  const { ThemeAccess, themeCodeVersion, permissionIdentity, setPermission, carryDraftPermissions } =
    require('../src/renderer/lib/theme-permissions');
  const saved = { id: 'widget:probe', effectSource: 'a', shell: {} };
  const draft = { ...saved, effectSource: 'b' };
  const id = permissionIdentity('me', saved.id, await themeCodeVersion(saved));
  const first = new ThemeAccess(id), second = new ThemeAccess(id);
  const close = first.mount(1), stop = second.mount(2);
  const requests = [first.request('service'), second.request('service')];
  assert.equal(first.prompt(1).kind, 'service');
  assert.equal(second.prompt(2), undefined);
  close();
  assert.equal(second.prompt(2).kind, 'service');
  setPermission(id, 'service', true);
  assert.deepEqual(await Promise.all(requests), [true, true]);
  second.decide('windows', false);
  assert.equal(await second.request('windows'), false);
  await carryDraftPermissions('me', saved, draft);
  stop();
  const nextId = permissionIdentity('me', draft.id, await themeCodeVersion(draft));
  const next = new ThemeAccess(nextId), dispose = next.mount();
  assert.equal(await next.request('service', false), true);
  const request = next.request('windows');
  assert.equal(next.prompt().kind, 'windows');
  next.decide('windows', false);
  assert.equal(await request, false);
  setPermission(nextId, 'service', false);
  assert.equal(await next.request('service'), false);
  dispose();
});

test('one controller per native theme and window, including late layers and surface removal', () => {
  const { effectRuntime } = require('../src/renderer/lib/native-effect-runtime');
  const doc = {}, program = {}, runtime = effectRuntime(doc, program);
  assert.equal(effectRuntime(doc, program), runtime);
  assert.notEqual(effectRuntime({}, program), runtime);
  assert.notEqual(effectRuntime(doc, {}), runtime);
  const controller: unknown[] = [], layer: unknown[] = [];
  const owner = { postMessage: (data: unknown) => controller.push(data) };
  const view = { postMessage: (data: unknown) => layer.push(data) };
  const scene = { surface: 7, origin: { x: 90, y: 30 }, anchors: [] };
  runtime.update({ ...scene, visible: true });
  runtime.mount(1, ['WindowOverlay']);
  runtime.connect(owner, 1, 'WindowOverlay');
  runtime.publish(owner, '{"count":1}');
  runtime.mount(7, ['ContentOverlay'], 42);
  runtime.connect(view, 7, 'ContentOverlay');
  runtime.publish(view, '{"count":2}');
  runtime.update({ ...scene, visible: false });
  runtime.disconnect(owner);
  assert.deepEqual(controller, [{ surfaceUpdate: { ...scene, kind: 'chat' } }, { surfaceRemoved: 7 }]);
  assert.deepEqual(layer, [{ snapshot: '{"count":1}' }, { snapshot: null }]);
});

test('a visible widget keeps its controller running across card replacement without desktop access', () => {
  const { effectRuntime } = require('../src/renderer/lib/native-effect-runtime');
  const runtime = effectRuntime({}, {});
  const received: any[] = [], views: any[] = [];
  const owner = { postMessage: (d: unknown) => received.push(d) };
  const card = { postMessage: (d: unknown) => views.push(d) };
  runtime.mount(1, ['WindowOverlay']);
  runtime.connect(owner, 1, 'WindowOverlay');
  runtime.setScreens({ desktop: false, windows: [], slots: {}, displays: [], widgets: {} });
  runtime.publish(owner, '{"count":4}');
  for (const id of [2, 3]) {
    const close = runtime.mount(id, ['Widget'], undefined, '', false);
    runtime.connect(card, id, 'Widget');
    assert.deepEqual(views.at(-1), { snapshot: '{"count":4}' });
    runtime.setWidgetVisible(card, true);
    assert.equal(runtime.widgetVisible, true);
    assert.equal(received.at(-1).keepAlive, true);
    assert.equal(received.at(-1).screenUpdate.desktop, false);
    close();
    assert.equal(runtime.widgetVisible, false);
    assert.equal(received.at(-1).keepAlive, false);
  }
});

test('shared detached views receive projections and snapshots without taking ownership or leaking chat routes', () => {
  const { effectRuntime } = require('../src/renderer/lib/native-effect-runtime');
  const runtime = effectRuntime({}, {});
  const received: any[] = [], views: any[] = [];
  const owner = { postMessage: (d: unknown) => received.push(d) };
  const detached = { postMessage: (d: unknown) => views.push(d) };
  runtime.mount(1, ['WindowOverlay']);
  runtime.connect(owner, 1, 'WindowOverlay');
  const close = runtime.mount(2, ['WindowOverlay'], 987, 'chatter-chat-987', false);
  runtime.connect(detached, 2, 'WindowOverlay');
  runtime.setScreens({ token: 'private', slots: { 'chatter-chat-987': { id: 8, scale: 1.25 } },
    windows: [{ id: 8, kind: 'chat', visible: true, rect: { x: -120, y: 30 } }], widgets: {}, displays: [],
    desktop: false, tracking: false });
  assert.deepEqual(views[0].view, { id: 8, scale: 1.25, x: -120, y: 30 });
  assert.doesNotMatch(JSON.stringify(received), /private|987/);
  runtime.publish(detached, '42');
  runtime.publish(owner, '17');
  assert.deepEqual(views.at(-1), { snapshot: '17' });
  assert.equal(received.at(-1).keepAlive, true);
  const external = { id: 9, visible: true, kind: 'external', maximized: true };
  const screens = { token: 'private', slots: {}, widgets: {}, displays: [], desktop: true, tracking: true,
    windows: [external, { id: 8, visible: true, kind: 'chat' }] };
  runtime.setScreens(screens);
  assert.equal(runtime.externalWindowToken(detached, 9, 'minimize'), undefined);
  assert.equal(runtime.externalWindowToken(owner, 8, 'minimize'), undefined);
  assert.equal(runtime.externalWindowToken(owner, 9, 'move'), undefined);
  assert.equal(runtime.externalWindowToken(owner, 9, 'minimize'), 'private');
  assert.equal(runtime.externalWindowToken(owner, 9, 'resize'), undefined);
  assert.equal(runtime.externalWindowToken(owner, 9, 'restore'), 'private');
  runtime.setScreens({ ...screens, windows: [{ ...external, visible: false, minimized: true, maximized: false }] });
  assert.equal(runtime.externalWindowToken(owner, 9, 'restore'), 'private');
  assert.equal(runtime.externalWindowToken(owner, 9, 'maximize'), 'private');
  assert.equal(runtime.externalWindowToken(owner, 9, 'resize'), undefined);
  runtime.setScreens({ ...screens, desktop: false });
  assert.equal(runtime.externalWindowToken(owner, 9, 'minimize'), undefined);
  close();
  assert.equal(received.at(-1).screenUpdate.views[2], undefined);
});

test('window commands validate geometry and drop unrelated fields before forwarding', () => {
  const { parseWindowCommand } = require('../src/main/effect-window-command');
  assert.deepEqual(parseWindowCommand({ action: 'resize', width: 640, height: 480, x: -40 }),
    { action: 'resize', width: 640, height: 480 });
  for (const width of [undefined, '640', NaN, Infinity, 0, -1, 31, 16385])
    assert.equal(parseWindowCommand({ action: 'resize', width, height: 480 }), undefined);
  assert.equal(parseWindowCommand({ action: 'close' }), undefined);
});

test('window attachments move independently of publish and clip overlapping foreground windows only once', () => {
  const { effectRuntime } = require('../src/renderer/lib/native-effect-runtime');
  const { visibleParts } = require('../src/renderer/lib/window-attachment');
  const runtime = effectRuntime({}, {});
  const received: any[] = [];
  const port = { postMessage: (data: any) => received.push(data.attachment) };
  const rect = { x: -120, y: 0, width: 120, height: 80 };
  const owner = { id: 8, visible: true, rect };
  const windows = [
    { id: 2, visible: true, rect: { ...rect, width: 50 } },
    { id: 3, visible: true, rect: { ...rect, x: -90, width: 40 } },
    owner, { id: 9, visible: true, rect },
  ];
  const refresh = () => runtime.setScreens({ desktop: true, windows, widgets: {}, slots: {} });
  runtime.mount(1, ['DesktopOverlay']);
  runtime.connect(port, 1, 'DesktopOverlay');
  refresh();
  assert.equal(received.length, 0);
  runtime.attachWindow(port, 8, true);
  refresh();
  assert.equal(received.length, 1);
  assert.deepEqual(visibleParts(rect, received[0].plane.covers), [{ ...rect, x: -50, width: 50 }]);
  owner.rect = { ...rect, x: 90 };
  refresh();
  assert.equal(received[1].plane.rect.x, 90);
  owner.visible = false;
  refresh();
  assert.equal(received[2].plane, null);
  runtime.attachWindow(port, 8, false);
  owner.visible = true;
  refresh();
  assert.equal(received.length, 3);
});

test('a decoration captures its own gesture, never a native control or a drag as a click', () => {
  const { effectInteraction } = require('../src/renderer/lib/native-effect-interaction');
  const { effectNavigation } = require('../src/renderer/lib/native-effect-actions');
  const events: string[] = [];
  const listeners = new Map<string, Function>();
  const root = {
    ownerDocument: { defaultView: new EventTarget() },
    addEventListener: (type: string, fn: Function) => listeners.set(type, fn),
    setPointerCapture() {}, hasPointerCapture: () => false,
  };
  const frame = { parentElement: root, dataset: {}, getBoundingClientRect: () => ({ left: 20, top: -300 }) };
  const layer = effectInteraction(frame, { visible: true, origin: { x: 20, y: 0 } },
    { postMessage: ({ interaction }: any) => events.push(interaction.type) });
  layer.update({ id: 1, x: 10, y: 310, width: 40, height: 40 });
  const fire = (type: string, clientX = 40, control = false) => listeners.get(type)!({
    type, clientX, clientY: 20, pointerId: 1, button: 0, isPrimary: true, isTrusted: true,
    target: { closest: () => control }, preventDefault() {}, stopImmediatePropagation() {},
  });
  fire('pointerdown', 40, true);
  fire('pointerdown');
  fire('pointermove', 150);
  fire('pointerup', 150);
  assert.deepEqual(events, ['enter', 'down', 'drag', 'up', 'leave']);
  assert.equal(layer.consumeClick(), false);
  fire('pointerdown');
  fire('pointerup');
  assert.equal(layer.consumeClick(), true);
  assert.equal(layer.consumeClick(), false);
  assert.equal(effectNavigation({ type: 'openSettings' })?.type, 'openSettings');
  assert.equal(effectNavigation({ type: 'newChat' }), null);
  layer.dispose();
});

test('passive proximity uses screen units, follows a moving zone and never captures clicks', () => {
  const { effectInteraction } = require('../src/renderer/lib/native-effect-interaction');
  const messages: any[] = [], listeners: Record<string, Function> = {};
  const root = { ownerDocument: { defaultView: new EventTarget() },
    addEventListener(type: string, handler: Function) { listeners[type] = handler; } };
  const frame = { parentElement: root, dataset: {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const layer = effectInteraction(frame, { visible: true, origin: { x: 0, y: 0 }, view: { x: -800, y: 0, scale: 2 } },
    { postMessage: (m: any) => messages.push(m) }, {});
  const zone = { id: 2, x: 50, y: 0, width: 20, height: 20, passive: true, proximity: 30 };
  const fire = (type: string, clientX: number) => listeners[type]({ type, clientX, clientY: 10, button: 0,
    isTrusted: true, isPrimary: true, pointerType: 'mouse', target: { closest: () => null } });
  layer.update(zone);
  fire('pointermove', 30);
  fire('pointermove', 40);
  fire('pointermove', 60);
  fire('pointerdown', 60);
  layer.update({ ...zone, x: 100 });
  assert.deepEqual(messages.map(m => m.proximity.type), ['enter', 'move', 'leave']);
  assert.equal(messages[0].proximity.distance, 20);
  assert.deepEqual(messages[2].proximity, { id: 2, type: 'leave', distance: null, direction: null });
  layer.dispose();
});

test('desktop drag stays with the source across scaled views, a missing zone and browser capture loss', () => {
  const { effectInteraction } = require('../src/renderer/lib/native-effect-interaction');
  const desktop: any = {}, events: any[] = [], listeners: Record<string, Function> = {};
  const win = new EventTarget();
  let sample: Function, stops = 0;
  Object.assign(window, { electronAPI: {
    effectScreenHit() {},
    captureEffectDrag(_name: string, handler: Function) { sample = handler; return () => stops++; },
  } });
  const root = { ownerDocument: { defaultView: win }, setPointerCapture() {}, hasPointerCapture: () => false,
    addEventListener(type: string, handler: Function) { listeners[type] = handler; } };
  const frame = { parentElement: root, dataset: {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const scene = { visible: true, origin: { x: 0, y: 0 }, view: { x: 0, y: 0, scale: 1.25 } };
  const layer = effectInteraction(frame, scene, { postMessage: (m: any) => events.push(m.interaction) }, desktop);
  try {
    layer.update({ id: 1, x: 0, y: 0, width: 40, height: 40 });
    listeners.pointerdown({ type: 'pointerdown', pointerType: 'mouse', pointerId: 1, isPrimary: true,
      isTrusted: true, clientX: 20, clientY: 20, button: 0, target: { closest: () => null },
      preventDefault() {}, stopImmediatePropagation() {} });
    const left = { view: { x: -1600, y: 100, scale: 1.5 } };
    desktop.drag({ type: 'pointermove', buttons: 1, clientX: 1000, clientY: 50 }, left);
    // A lagging native sample cannot rewind fresh Chromium input or take over
    // while DOM capture works. A physical release must still finish the drag.
    sample!({ type: 'held', x: -75, y: 170 });
    desktop.drag({ type: 'pointermove', buttons: 1, clientX: 990, clientY: 50 }, left);
    layer.update({ id: 1 });
    listeners.lostpointercapture({ pointerId: 1 });
    sample!({ type: 'held', x: -125, y: 150 });
    win.dispatchEvent(new Event('blur'));
    desktop.drag({ type: 'pointermove', buttons: 0, clientX: 0, clientY: 0 }, left);
    sample!({ type: 'held', x: -150, y: 150 });
    sample!({ type: 'up', x: -150, y: 150 });
    sample!({ type: 'up', x: -150, y: 150 });
    assert.deepEqual(events.map(e => [e.type, e.x, e.y, e.buttons]), [
      ['enter',20,20,0], ['down',20,20,1], ['drag',-80,140,1], ['drag',-92,140,1], ['drag',-100,120,1],
      ['drag',-120,120,1], ['up',-120,120,0], ['leave',-120,120,0],
    ]);
    assert.equal(stops, 1);
    assert.equal(desktop.drag, undefined);
  } finally {
    layer.dispose();
    Reflect.deleteProperty(window, 'electronAPI');
  }
});

test('widget regions follow a scaled host, retain IDs and disappear with their publisher', () => {
  const { mountWidgetScene, appendWidgetRegions } = require('../src/renderer/lib/widget-scene');
  const element = { clientWidth: 100, clientHeight: 50, ownerDocument: new EventTarget() };
  const host = mountWidgetScene(element, { projectId: 'example', instanceId: 'one', name: 'Example' });
  let seq = 0;
  const read = (x = 20) => {
    const rect = { x, y: 10, width: 200, height: 100 };
    const anchors: any[] = [{ kind: 'widget', peer: 'a', rect }];
    appendWidgetRegions(anchors, element, anchors[0], rect, () => ++seq);
    return anchors;
  };
  host.publish('properties', JSON.stringify({ projectId: 'custom', enabled: true }));
  const region = { id: 'edge', rect: { x: -5, y: 5, width: 25, height: 10 } };
  host.publish('regions', JSON.stringify([region, region, { id: 'broken' }]));
  const first = read();
  assert.equal(first.length, 2);
  assert.equal(first[0].projectId, 'example');
  assert.equal(first[0].properties.enabled, true);
  assert.deepEqual(first[1].rect, { x: 20, y: 20, width: 40, height: 20 });
  host.publish('regions', JSON.stringify([{ ...region, properties: { warm: true } }]));
  const moved = read(50)[1];
  assert.equal(moved.id, first[1].id);
  assert.equal(moved.rect.x, 50);
  assert.equal(moved.properties.warm, true);
  host.publish('regions', '[]');
  assert.equal(read().length, 1);
  host.dispose();
  host.publish('regions', JSON.stringify([region]));
  assert.equal(read().length, 1);
  assert.equal(read()[0].properties, undefined);
});

test('world resolves a known destination before it is on screen and waits for its requested view', async () => {
  const { effectWorld } = require('../src/interactive/effect-world');
  const { effectTargets, effectDestination } = require('../src/renderer/lib/native-effect-targets');
  const state = { labels: {}, settings: { groups: [{ id: 'ai' }], sections: [{ id: 'voice', groupId: 'ai' }] },
    tools: { catalog: [{ id: 'gallery', available: false }] } };
  const host = { current: () => state, handle: (action: unknown) => action, closeSettings: () => 'closed' };
  const listeners = new Set<() => void>();
  const anchors: any[] = [];
  const { world, ui } = effectWorld(() => anchors, (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, effectTargets(state), async (key: string, action: string) => effectDestination(host, key, action)());
  assert.deepEqual(ui.getTarget('settings').actions, ['open', 'close']);
  assert.deepEqual(ui.getTarget('tools').actions, ['open', 'close']);
  assert.deepEqual(ui.getTarget('settings.voice').actions, ['open']);
  assert.equal(await ui.close('settings'), 'closed');
  const panel = require('../src/renderer/lib/tools');
  const before = panel.getToolsPanelState();
  try {
    panel.openTool('notebook');
    await ui.close('tools');
    await ui.close('tools');
    assert.equal(panel.readToolsPanel().isOpen, false);
    await ui.open('tools');
    assert.equal(panel.readSidebarTool(), 'notebook');
  } finally { panel.setToolsPanelState(before); }
  for (const key of ['settings.voice', 'tools.notebook', 'chats.new'])
    assert.equal(effectDestination(host, key, 'close'), undefined);
  assert.equal(effectDestination(host, 'settings', 'toggle'), undefined);
  assert.equal(ui.tree().find((node: any) => node.target === 'settings').children[0].children[0].visible, false);
  assert.deepEqual(effectDestination(host, 'settings.voice')(), { type: 'openSettings', sectionId: 'voice' });
  for (const key of ['settings.admin', 'tools.gallery', 'tools.unknown', 'chats.new', 'settings.group.ai'])
    assert.equal(effectDestination(host, key), undefined);
  const target = 'settings.voice';
  const ready = world.waitFor(target, { kind: 'settings-content' });
  const button = { target, kind: 'settings-item', rect: { x: 10, y: 10, width: 30, height: 20 } };
  anchors.push(button);
  listeners.forEach(fn => fn());
  assert.equal(listeners.size, 1);
  const content = { target, kind: 'settings-content', rect: { x: 50, y: 0, width: 800, height: 100 } };
  anchors.push(content);
  listeners.forEach(fn => fn());
  assert.equal(await ready, content);
  assert.equal(ui.getTarget(target).anchors.length, 2);
  assert.equal(world.nearest({ x: 49, y: 11 }), content);
  assert.deepEqual(world.at(12, 12), [button]);
  assert.deepEqual(world.near(46, 11, 6), [button, content]);
  assert.deepEqual(world.intersect({ x: 40, y: 0, width: 11, height: 20 }), [content]);
  const abort = new AbortController();
  const waiting = world.waitFor('missing', { signal: abort.signal });
  abort.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  await assert.rejects(world.waitFor('missing', { timeout: 1 }), /target_timeout/);
  assert.equal(listeners.size, 0);
});

test('world filters shared objects and follows a named object only for its owner', () => {
  const { effectWorld, worldPublisher } = require('../src/interactive/effect-world');
  const rect = { x: -40, y: 10, width: 20, height: 10 };
  const spec = { id: 'buddy', bounds: rect, properties: { species: 'cat' }, collidable: false };
  const sent: any[] = [];
  const writer = worldPublisher({ postMessage: (data: any) => sent.push(data.worldObject) });
  writer.publishObject(spec);
  writer.publishObject({ ...spec });
  writer.publishObject({ ...spec, bounds: { ...rect, x: 0 } });
  writer.removeObject('buddy');
  assert.deepEqual(sent, [spec, { ...spec, bounds: { ...rect, x: 0 } }, { id: 'buddy', remove: true }]);

  const cat = { kind: 'object', id: 1, objectId: 'buddy', owner: 'other', rect, properties: spec.properties, collidable: false };
  const anchors = [{ ...cat, id: 2, owner: 'me', self: true }, cat, { kind: 'sidebar', id: 3, rect }];
  const win = { kind: 'chat', id: 1, visible: true, rect };
  const { world } = effectWorld(() => anchors, () => () => {}, [], async () => {}, () => [win]);
  assert.deepEqual(world.query({ properties: { species: 'cat' }, excludeSelf: true, collidable: false,
    near: { x: -19, y: 12, radius: 1 } }), [cat]);
  assert.deepEqual(world.query({ kind: 'sidebar', visible: true }), [anchors[2]]);
  const windowPoint = world.attach(world.query({ kind: 'window' })[0]);
  assert.deepEqual(windowPoint.current, { x: -30, y: 15 });
  win.visible = false;
  assert.equal(windowPoint.current, null);
  assert.equal(windowPoint.reason, 'hidden');
  Object.assign(win, { minimized: true });
  assert.equal(windowPoint.reason, 'minimized');
  assert.equal(windowPoint.status, 'unavailable');
  const point = world.attach(cat, { x: 1, y: .2 });
  assert.deepEqual(point.current, { x: -20, y: 12 });
  anchors.splice(1, 1);
  assert.equal(point.current, null);
  assert.equal(point.reason, 'object-removed');
  anchors.push({ ...cat, id: 4, rect: { ...rect, x: 100 } });
  assert.deepEqual(point.current, { x: 120, y: 12 });
  assert.equal(point.status, 'attached');
});

test('surface search fits a body on exposed edges and skips seams, self and decoration', () => {
  const { effectWorld } = require('../src/interactive/effect-world');
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  const displays = [-400, 0].map((x, id) => ({ id, workArea: box(x, 0, 400, 300) }));
  const win = { id: 8, kind: 'external', visible: true, rect: box(-300, 180, 240, 80) };
  const cover = { ...win, id: 7, rect: box(-300, 100, 110, 125) };
  const msg = { kind: 'message-user', id: 1, windowId: win.id, rect: box(-255, 215, 160, 20) };
  const anchors = [msg, { ...msg, id: 2, windowId: undefined, self: true, rect: box(-250, 85, 180, 30) },
    { ...msg, windowId: undefined, id: 3, collidable: false, rect: box(-250, 90, 180, 30) }];
  const { world } = effectWorld(() => anchors, () => () => {}, [], async () => {}, () => [cover, win], () => displays);
  const probe = { x: -180, y: 80, size: { width: 40, height: 35 }, maxDistance: 170 };
  assert.equal(world.nearestSurface(probe), undefined);
  const nearby = { ...probe, kind: 'window', searchRadius: 20, sameDisplay: true };
  assert.equal(world.nearestSurface({ ...nearby, size: undefined }).point.x, -180);
  assert.equal(world.nearestSurface(nearby).point.x, -170);
  assert.equal(world.nearestSurface({ ...nearby, searchRadius: 9 }), undefined);
  assert.equal(world.nearestSurface({ ...nearby, avoid: [box(-180, 160, 10, 20)] }), undefined);
  assert.equal(world.nearestSurface({ ...nearby, x: 15, searchRadius: 150 }), undefined);
  assert.equal(world.nearestSurface({ ...nearby, x: 15, searchRadius: 150, sameDisplay: false }).point.x, -80);
  assert.equal(world.nearestSurface({ ...probe, excludeSelf: false }).anchor.id, 2);
  cover.visible = false;
  const hit = world.nearestSurface(probe);
  assert.equal(hit.anchor.id, win.id);
  assert.deepEqual(hit.normal, { x: 0, y: -1 });
  assert.equal(hit.distance, 100);
  assert.equal(world.nearestSurface({ ...probe, kind: 'message-user' }).anchor.id, 1);
  assert.equal(world.nearestSurface({ ...probe, maxDistance: 99 }), undefined);
  assert.equal(world.nearestSurface({ x: -340, y: 205, direction: 'right' }).edge, 'left');
  assert.equal(world.nearestSurface({ x: -20, y: 205, direction: 'left' }).edge, 'right');
  assert.equal(world.nearestSurface({ x: -180, y: 295, direction: 'up' }).edge, 'bottom');
  assert.equal(world.nearestSurface({ x: -20, y: 100, direction: 'right', kind: 'display' }).point.x, 400);
});

test('swept contacts detect fast objects and moving obstacles only once per crossing', () => {
  const { surfaceSearch } = require('../src/interactive/surface-search');
  const ledge = { id: 1, kind: 'object', rect: { x: 0, y: 100, width: 400, height: 1 } };
  const sweep = surfaceSearch(() => [ledge], () => [], () => []).contacts();
  const point = (y: number) => ({ x: 25, y, width: 15, height: 12 });
  assert.deepEqual(sweep(point(0)), []);
  assert.equal(sweep(point(155))[0].edge, 'top');
  assert.deepEqual(sweep(point(155)), []);
  ledge.rect = { ...ledge.rect, y: 200 };
  assert.equal(sweep(point(155))[0].edge, 'bottom');
  assert.deepEqual(sweep(null), []);
  assert.deepEqual(sweep(point(50)), []);
});

test('ordered theme events wait for the addressed layer, with bounded lifetime and no replay', t => {
  const { effectRuntime } = require('../src/renderer/lib/native-effect-runtime');
  const runtime = effectRuntime({}, {});
  const port = () => ({ received: [] as any[], postMessage(data: any) { this.received.push(data); } });
  const owner = port(), left = port(), right = port();
  runtime.mount(1, ['WindowOverlay']);
  runtime.connect(owner, 1, 'WindowOverlay');
  runtime.listen(owner, 'reply', true);
  runtime.ready(owner);
  // Input raised by the controller's own WindowOverlay reaches SharedRuntime once.
  runtime.emit(owner, { id: 9, name: 'reply', json: '1' });
  assert.deepEqual(owner.received.slice(-2).map(m => m.layerEvent?.json ?? m.accepted), ['1', 1]);
  const close = runtime.mount(2, ['ContentOverlay'], 7);
  runtime.mount(3, ['ContentOverlay'], 8);
  runtime.connect(right, 3, 'ContentOverlay');
  runtime.listen(right, 'play', true);
  runtime.ready(right);
  runtime.emit(owner, { id: 10, name: 'reply', json: '2', target: { chatId: 8 } });
  assert.equal(owner.received.at(-1).accepted, 0);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const send = (id: number, chatId = 7) =>
    runtime.emit(owner, { id, name: 'play', json: String(id), target: { chatId } });
  runtime.emit(owner, { id: 8, name: 'play', json: '0', target: { chatId: undefined, layer: 'ContentOverlay' } });
  assert.equal(owner.received.at(-1).accepted, 0);
  send(1);
  now += 11_000;
  send(2);
  runtime.connect(left, 2, 'ContentOverlay');
  send(2);
  send(3);
  runtime.listen(left, 'play', true);
  runtime.ready(left);
  send(4);
  assert.deepEqual(left.received.map(m => m.layerEvent.json), ['2', '2', '3', '4']);
  assert.equal(right.received.length, 0);
  runtime.emit(left, { id: 1, name: 'reply', json: '{}' });
  const source = owner.received.at(-1).layerEvent.source;
  assert.deepEqual(source, { surface: 2, layer: 'ContentOverlay' });
  runtime.emit(owner, { id: 5, name: 'play', json: '5', target: source });
  assert.equal(left.received.at(-1).layerEvent.json, '5');
  close.retarget(9, 10);
  runtime.emit(owner, { id: 6, name: 'play', json: 'old', target: source });
  assert.equal(owner.received.at(-1).accepted, 0);
  send(6);
  assert.equal(owner.received.at(-1).accepted, 0);
  send(7, 10);
  assert.equal(left.received.at(-1).layerEvent.json, '7');
  close();
  send(8, 10);
  assert.equal(owner.received.at(-1).accepted, 0);
  const drop = runtime.mount(4, ['ContentOverlay'], 7);
  for (let i = 0; i < 65; i++) send(i);
  assert.deepEqual(owner.received.slice(-2).map(m => m.accepted), [1, 0]);
  drop.retarget(6, 11);
  const pending = port();
  runtime.connect(pending, 6, 'ContentOverlay');
  runtime.listen(pending, 'play', true);
  runtime.ready(pending);
  assert.equal(pending.received.length, 0);
  drop();
  runtime.mount(5, ['ContentOverlay'], 7);
  runtime.connect(left, 5, 'ContentOverlay');
  runtime.listen(left, 'play', true);
  runtime.ready(left);
  assert.equal(left.received.at(-1).layerEvent.json, '7');
  assert.equal(right.received.length, 0);
});

class Param {
  value = 0;
  setTargetAtTime(value: number) {
    this.value = value;
  }
  setValueAtTime(value: number) {
    this.value = value;
  }
  linearRampToValueAtTime(value: number) {
    this.value = value;
  }
}
class Source {
  onended: (() => void) | null = null;
  playbackRate = new Param();
  frequency = new Param();
  buffer: any;
  loop = false;
  started = false;
  offset = 0;
  stopped = false;
  connect() {}
  start(_time = 0, offset = 0) {
    this.started = true;
    this.offset = offset;
  }
  stop() {
    this.stopped = true;
  }
}
class Context {
  currentTime = 0;
  destination = {};
  sources: Source[] = [];
  gains: any[] = [];
  closed = false;
  createGain() {
    const gain = { gain: new Param(), connect() {} };
    this.gains.push(gain);
    return gain;
  }
  createBufferSource() {
    const source = new Source();
    this.sources.push(source);
    return source;
  }
  createOscillator() {
    return this.createBufferSource();
  }
  async resume() {}
  async close() {
    this.closed = true;
  }
  async decodeAudioData() {
    return { duration: 4, length: 400, numberOfChannels: 1 };
  }
}
test('effect/audio command validation and device preferences', () => {
  assert.equal(parseThemeAudioAction({ action: 'tone', frequency: 5000 }), null);
  assert.equal(parseThemeAudioAction({ action: 'sound', asset: 'assets/../one.wav' }), null);
  assert.equal(parseThemeAudioAction({ action: 'musicPlay', asset: 'https://one.mp3' }), null);
  assert.equal(parseThemeEffectsPatch({ musicVolume: 2 }), null);
  assert.equal(parseThemeEffectsPatch({ unrelated: true }), null);
  assert.equal(readThemeEffectsPreferences().soundEnabled, false);
  setThemeEffectsPreferences({ soundVolume: 0.3, musicVolume: 0.2 });
  assert.equal(readThemeEffectsPreferences().musicVolume, 0.2);
});
test('native audio enforces mute, volume, speech ducking, visibility and theme cleanup', async () => {
  const ctx = new Context(),
    audio = new ThemeAudioController(
      async () => new ArrayBuffer(2),
      () => ctx as any,
    );
  audio.configure('one', { 'assets/a.wav': 'one' });
  audio.setVisible(true);
  await audio.playSound('assets/a.wav');
  assert.equal(ctx.sources.length, 0, 'disabled by default');
  setThemeEffectsPreferences({ soundEnabled: true, musicEnabled: true });
  await audio.playSound('assets/a.wav', 0.4);
  assert.equal(audio.getSnapshot().activeSounds, 1);
  assert.equal(ctx.gains[0].gain.value, 0.3);
  assert.equal(ctx.gains[2].gain.value, 0.4);
  await audio.playMusic('assets/a.wav');
  assert.equal(audio.getSnapshot().music.status, 'playing');
  audio.setSpeech(true);
  assert.ok(Math.abs(ctx.gains[1].gain.value - 0.04) < 1e-9);
  ctx.currentTime = 1.5;
  audio.setVisible(false);
  assert.equal(audio.getSnapshot().music.status, 'paused');
  assert.equal(audio.getSnapshot().activeSounds, 0);
  audio.setVisible(true);
  await tick();
  assert.equal(audio.getSnapshot().music.status, 'playing');
  assert.equal(ctx.sources.at(-1)?.offset, 1.5);
  audio.pauseMusic();
  audio.setVisible(false);
  audio.setVisible(true);
  await tick();
  assert.equal(audio.getSnapshot().music.status, 'paused', 'manual pause survives hiding');
  audio.configure('two', {});
  assert.equal(audio.getSnapshot().music.asset, null);
  assert.ok(ctx.sources.every((source) => source.stopped));
  audio.dispose();
  assert.ok(ctx.closed);
});
test('stop/pause and theme changes cancel in-flight playback', async () => {
  let resolve!: (data: ArrayBuffer) => void;
  const ctx = new Context(),
    audio = new ThemeAudioController(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
      () => ctx as any,
    );
  audio.configure('one', { 'assets/a.wav': 'one' });
  audio.setVisible(true);
  const sound = audio.playSound('assets/a.wav');
  await tick();
  audio.stopSounds();
  resolve(new ArrayBuffer(2));
  await sound;
  assert.equal(ctx.sources.length, 0, 'late sound never starts');
  audio.configure('two', { 'assets/b.wav': 'two' });
  const music = audio.playMusic('assets/b.wav');
  await tick();
  audio.pauseMusic();
  resolve(new ArrayBuffer(2));
  await music;
  assert.equal(ctx.sources.length, 0);
  assert.equal(audio.getSnapshot().music.status, 'paused');
  await audio.resumeMusic();
  assert.equal(audio.getSnapshot().music.status, 'playing');
  audio.configure('three', { 'assets/c.wav': 'three' });
  const pending = audio.playMusic('assets/c.wav');
  await tick();
  audio.stopMusic();
  resolve(new ArrayBuffer(2));
  await pending;
  assert.equal(audio.getSnapshot().music.status, 'idle');
  audio.dispose();
});
