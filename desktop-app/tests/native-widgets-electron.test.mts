import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'native-widgets-electron-'));
for (const name of ['native-widget-windows', 'native-widget-preload', 'widget-tray-icon', 'widget-shape', 'theme-storage', 'theme-storage-types']) {
  const source = fs.readFileSync(new URL('../src/main/' + name + '.ts', import.meta.url), 'utf8');
  fs.writeFileSync(path.join(directory, name + '.js'), ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText);
}
fs.writeFileSync(path.join(directory, 'index.html'), '<!doctype html><title>Native widget integration test</title><style>html,body{margin:0;height:100%}main{height:100%;background:#8490ac;border-radius:20px}</style><main></main>');
fs.writeFileSync(path.join(directory, 'main.cjs'), `
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
// Report startup failures instead of leaving a hidden Electron error dialog.
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
const { NativeWidgetWindows, nativeWidgetWindowOptions, taskbarWidgetAppId } = require('./native-widget-windows');
const { ThemeStorage } = require('./theme-storage');
app.setPath('userData', path.join(__dirname, 'app'));
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const state = new ThemeStorage(path.join(__dirname, 'geometry'));
const deadline = setTimeout(() => app.exit(2), 15_000);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const windows = [];
  const releases = [];
  const visibility = [];
  const appIds = [];
  const options = {
    create: (placement, bounds, scope, item) => {
      const behavior = nativeWidgetWindowOptions(placement);
      assert.equal(behavior.skipTaskbar, placement !== 'taskbar');
      assert.equal(behavior.resizable, false, 'Windows transparent windows use programmatic resizing');
      const window = new BrowserWindow({ ...bounds, frame: false, show: false, transparent: true, hasShadow: false,
        backgroundColor: '#00000000', ...behavior,
        webPreferences: {
          preload: path.join(__dirname, 'native-widget-preload.js'), sandbox: true, contextIsolation: true,
        } });
      if (placement === 'taskbar' && process.platform === 'win32') {
        const appId = taskbarWidgetAppId(scope + '-' + item.id);
        window.setAppDetails({ appId });
        appIds.push(appId);
      }
      windows.push(window);
      return window;
    },
    load: window => window.loadFile(path.join(__dirname, 'index.html')),
    workArea: anchor => anchor ? screen.getDisplayMatching(anchor).workArea : screen.getPrimaryDisplay().workArea,
    readBounds: (scope, id) => state.read(scope + '-' + id).values.bounds,
    saveBounds: (scope, id, { x, y, width, height, manualSize }) => state.request(scope + '-' + id,
      { operation: 'set', key: 'bounds', value: { x, y, width, height, ...(manualSize && { manualSize: true }) } }),
    setVisible: (contents, visible) => visibility.push([contents.id, visible]),
    release: contents => releases.push(contents),
  };
  let manager = new NativeWidgetWindows(options);
  ipcMain.handle('widgets:native-state', event => {
    assert.equal(event.senderFrame, event.sender.mainFrame);
    const value = manager.state(event.sender);
    if (!value) throw Error('untrusted_widget_sender');
    return value;
  });
  ipcMain.handle('widgets:native-fit-content', (event, height) => {
    assert.equal(event.senderFrame, event.sender.mainFrame);
    assert.ok(manager.owns(event.sender));
    manager.fitContent(event.sender, height);
  });
  ipcMain.handle('widgets:native-resize', (event, size) => {
    assert.equal(event.senderFrame, event.sender.mainFrame);
    assert.ok(manager.owns(event.sender));
    manager.resize(event.sender, size);
  });
  ipcMain.handle('widgets:native-reset-size', event => {
    assert.equal(event.senderFrame, event.sender.mainFrame);
    assert.ok(manager.owns(event.sender));
    manager.resetManualSize(event.sender);
  });
  const reset = window => window.webContents.executeJavaScript('window.electronAPI.resetNativeWidgetSize()');
  const resize = (window, size) => window.webContents.executeJavaScript('window.electronAPI.resizeNativeWidget(' + JSON.stringify(size) + ')');
  const fit = (window, height, width) =>
    window.webContents.executeJavaScript('window.electronAPI.fitNativeWidgetContent(' + JSON.stringify({ height, width }) + ')');
  const widget = (id, placement, sizing) => ({ id, projectId: id, name: id, placement, sizing, x: 60, y: 60, width: 220, height: 120, collapsed: false });
  const snapshot = { instances: [widget('desktop-widget', 'desktop'), widget('taskbar-a', 'taskbar', 'content'), widget('taskbar-b', 'taskbar', 'fixed'),
    widget('tray-widget', 'tray'), widget('ordinary', 'floating')],
    projects: [], profiles: ['desktop-widget', 'taskbar-a', 'taskbar-b', 'tray-widget', 'ordinary'].map(id => ({ id })) };
  // Shared desktop uses the same stored geometry without launching a widget renderer.
  const shared = new NativeWidgetWindows({ ...options, sharedDesktop: true });
  const sharedItem = widget('shared', 'desktop');
  const sharedSnapshot = { instances: [sharedItem], projects: [], profiles: [] };
  const origin = screen.getPrimaryDisplay().workArea;
  shared.sync('shared-account', sharedSnapshot, { id: 'shared', x: origin.x + 200, y: origin.y + 180 });
  assert.equal(windows.length, 0);
  assert.equal(shared.desktopBounds('other-account', 'shared'), undefined);
  const position = shared.desktopBounds('shared-account', 'shared');
  assert.equal(position.x, origin.x + 90);
  assert.equal(position.y, origin.y + 120);
  shared.desktopBounds('shared-account', 'shared', { ...position, width: 280, manualSize: true });
  shared.sync(null);
  shared.sync('shared-account', sharedSnapshot);
  assert.equal(shared.desktopBounds('shared-account', 'shared').width, 280);
  shared.sync('shared-account', sharedSnapshot, { id: 'shared', x: origin.x + 320, y: origin.y + 200 });
  const dropped = shared.desktopBounds('shared-account', 'shared');
  assert.equal(dropped.x, origin.x + 180, 'drop uses the release position and saved width');
  assert.equal(dropped.width, 280);
  assert.equal(shared.desktopBounds('shared-account', 'shared', 'reset').width, 220);
  shared.sync('shared-account', { ...sharedSnapshot, instances: [{ ...sharedItem, collapsed: true }] });
  assert.equal(shared.desktopBounds('shared-account', 'shared'), undefined);
  shared.sync(null);
  const waitForWindow = async (window, minimized = false) => {
    for (let i = 0; i < 120; i++) {
      if (!window.webContents.isLoadingMainFrame() && window.isMinimized() === minimized
        && (minimized || window.isVisible())) return;
      await delay(20);
    }
    assert.fail('Native Electron window did not become visible');
  };
  const withShape = shape => ({ ...snapshot, instances: snapshot.instances.map(item =>
    item.id === 'desktop-widget' ? { ...item, shape } : item) });
  const reopening = process.argv.includes('--reopen-fixture');
  const area = screen.getPrimaryDisplay().workArea;
  const drop = { id: 'desktop-widget', x: area.x + 205, y: area.y + 148 };
  manager.sync('account', reopening ? withShape('horizontal') : snapshot, reopening ? undefined : drop);
  assert.equal(windows.length, 3);
  const desktop = windows[0], desktopContents = desktop.webContents;
  await waitForWindow(desktop);
  if (!reopening) {
    assert.deepEqual(desktop.getBounds(), { x: drop.x - 110, y: drop.y - 60, width: 220, height: 120 });
    assert.deepEqual(options.readBounds('account', drop.id), desktop.getBounds());
  }
  assert.equal((await desktopContents.executeJavaScript('window.electronAPI.nativeWidgetState()')).instances[0].id, 'desktop-widget');
  assert.equal(await desktopContents.executeJavaScript('typeof window.electronAPI.localWidgets'), 'undefined');
  assert.equal(manager.allows(desktopContents, 'account', 'desktop-widget'), true);
  assert.equal(manager.allows(desktopContents, 'other-account', 'desktop-widget'), false);
  assert.equal(manager.allows(desktopContents, 'account', 'tray-widget'), false);
  const diceContext = { viewId: 'main', chatId: 7, speech: { messageId: null, status: 'idle' }, level: null,
    dice: { enabled: true, mode: 'always_twenty', value: 20, status: 'crit', canControl: true } };
  manager.publishSpeech('account', diceContext);
  const diceUpdate = manager.state(desktopContents).speech;
  assert.deepEqual(diceUpdate.value.dice, { ...diceContext.dice, canControl: false });
  for (const patch of [{ value: 21 }, { value: 0 }, { value: 1.5 }, { mode: 'invalid' }, { status: 'invalid' }]) {
    manager.publishSpeech('account', { ...diceContext, dice: { ...diceContext.dice, ...patch } });
    assert.equal(manager.state(desktopContents).speech.revision, diceUpdate.revision, 'malformed dice context is rejected');
  }
  manager.publishSpeech('another-account', { ...diceContext, dice: { ...diceContext.dice, value: 1 } });
  assert.equal(manager.state(desktopContents).speech.revision, diceUpdate.revision, 'other accounts cannot publish dice');
  manager.publishSpeech('account', { ...diceContext, dice: { ...diceContext.dice, value: 1, status: 'crit_fail' } });
  assert.equal(manager.state(desktopContents).speech.value.dice.value, 1);

  const [taskbarA, taskbarB] = windows.slice(1, 3);
  await Promise.all([waitForWindow(taskbarA, true), waitForWindow(taskbarB, true)]);
  const bounds = { x: area.x + 100, y: area.y + 110, width: 260, height: 180 };
  if (reopening) {
    assert.equal(desktop.getBounds().width, bounds.width, 'shaped startup projects stored Auto width');
    assert.equal(desktop.getBounds().height, bounds.height, 'saved manual height survives a preset hint');
    manager.sync('account', snapshot);
    assert.deepEqual(desktop.getBounds(), bounds, 'Auto geometry survives a fresh Electron process');

    const previousAppIds = JSON.parse(fs.readFileSync(path.join(__dirname, 'app-ids.json'), 'utf8'));
    assert.deepEqual(appIds, previousAppIds, 'app IDs stay stable across process restart');
    fs.writeFileSync(path.join(__dirname, 'restart.txt'), 'PASS geometry and taskbar IDs restored in a fresh Electron process');
    clearTimeout(deadline);
    app.exit(0);
    return;
  }
  if (process.platform === 'win32') {
    assert.equal(appIds.length, 2);
    assert.notEqual(appIds[0], appIds[1]);
  }
  assert.equal((await taskbarA.webContents.executeJavaScript('window.electronAPI.nativeWidgetState()')).instances[0].id, 'taskbar-a');
  assert.ok(!visibility.some(([id, visible]) => id === taskbarA.webContents.id && visible), 'starts minimized without activation');
  const measuredWhileMinimized = 238;
  await fit(taskbarA, measuredWhileMinimized);
  assert.equal(taskbarA.isMinimized(), true);
  taskbarA.restore();
  await waitForWindow(taskbarA);
  assert.equal(taskbarA.getBounds().height, 120, 'content measurements never resize a restored window');
  assert.equal(taskbarB.isMinimized(), true, 'taskbar widgets restore independently');
  assert.ok(visibility.some(([id, visible]) => id === taskbarA.webContents.id && visible), 'SDK visibility resumes on restore');
  taskbarA.minimize();
  await waitForWindow(taskbarA, true);
  assert.equal(visibility.filter(([id]) => id === taskbarA.webContents.id).at(-1)[1], false);
  taskbarB.restore();
  await waitForWindow(taskbarB);
  const fixedBounds = taskbarB.getBounds();
  manager.fitContent(taskbarB.webContents, { width: 260, height: 280 });
  assert.deepEqual(taskbarB.getBounds(), fixedBounds, 'fixed dimensions ignore intrinsic measurements');
  await fit(desktop, 236, 340);
  assert.deepEqual([desktop.getBounds().width, desktop.getBounds().height], [220, 120], 'content reports cannot grow the host');
  await fit(desktop, 92, 96);
  assert.deepEqual([desktop.getBounds().width, desktop.getBounds().height], [220, 120], 'compact content cannot shrink the host');
  await fit(desktop, area.height * 2, area.width * 2);
  assert.deepEqual([desktop.getBounds().width, desktop.getBounds().height], [220,120], 'oversized content reports are ignored');
  await resize(desktop, { width: 250, height: 140, edge: 'e' });
  assert.deepEqual([desktop.getBounds().width, desktop.getBounds().height], [250, 140], 'manual sizing pins both axes');
  assert.equal((await desktopContents.executeJavaScript('window.electronAPI.nativeWidgetState()')).manualSize, true);
  await fit(desktop, 92, 96);
  assert.deepEqual([desktop.getBounds().width, desktop.getBounds().height], [250, 140], 'stale auto reports do not fight the gesture');
  desktop.setPosition(area.x + 100, area.y + 100);
  const movedEast = desktop.getBounds().x + desktop.getBounds().width;
  await resize(desktop, { width: 210, height: 140, edge: 'w' });
  assert.equal(desktop.getBounds().x + desktop.getBounds().width, movedEast, 'left resize holds the opposite edge');
  await reset(desktop);
  await fit(desktop, 140, 250);
  assert.equal(desktop.getBounds().width, 320, 'double-click resets to the host full preset');
  manager.resize(taskbarB.webContents, { width: 250, height: 140 });
  assert.equal(taskbarB.getBounds().width, 250);
  assert.equal(taskbarB.getBounds().height, 140, 'fixed window resizes both axes');
  manager.sync('account', withShape('horizontal'));
  const shaped = desktop.getBounds();
  assert.equal(shaped.width, 280);
  assert.equal(shaped.height, 48, 'strip uses the header presentation height');
  await fit(desktop, 220);
  assert.deepEqual(desktop.getBounds(), shaped, 'explicit shape ignores content measurements');
  await delay(50);
  const frame = await desktop.webContents.capturePage();
  const pixels = frame.toBitmap();
  assert.equal(pixels[3], 0, 'transparent window corner composed with zero alpha');
  assert.equal(pixels[(Math.floor(frame.getSize().height / 2) * frame.getSize().width + 25) * 4 + 3],
    255, 'rounded card center remains fully opaque');
  await resize(desktop, { width: 280, height: 146, edge: 's' });
  assert.deepEqual([desktop.getBounds().width, desktop.getBounds().height], [280, 146], 'drag takes over from explicit aspect ratio');
  await reset(desktop);
  manager.sync('account', snapshot);
  await fit(desktop, 140, 250);
  manager.sync('account', withShape('vertical'));
  const vertical = desktop.getBounds();
  assert.deepEqual([vertical.width, vertical.height], [180, 120], 'compact preset matches the preview rectangle');
  manager.sync('account', snapshot);
  assert.equal(desktop.getBounds().width, 220, 'returning to full restores the instance rectangle');
  manager.sync('account',withShape('mini'));
  assert.deepEqual([desktop.getBounds().width,desktop.getBounds().height],[96,72],'smallest preset matches preview');
  manager.sync('account',snapshot);
  await resize(desktop, {width:900,height:700});
  assert.equal(desktop.getBounds().width,Math.min(area.width,900),'full manual size has no 480px cap');
  await resize(desktop, {width:bounds.width,height:bounds.height});
  desktop.setBounds(bounds);
  await delay(180);
  assert.deepEqual(state.read('account-desktop-widget').values.bounds, {...bounds,manualSize:true});
  manager.sync('account', withShape('horizontal'));
  await delay(180);
  assert.deepEqual(state.read('account-desktop-widget').values.bounds, {...bounds,manualSize:true}, 'persistence retains Auto dimensions while shaped');

  assert.equal(manager.toggleTray({x:area.x + area.width - 20,y:area.y + area.height - 30,width:18,height:18}), true);
  const tray = windows[3];
  await waitForWindow(tray);
  assert.equal((await tray.webContents.executeJavaScript('window.electronAPI.nativeWidgetState()')).instances[0].id, 'tray-widget');
  const trayBottom = tray.getBounds().y + tray.getBounds().height;
  await fit(tray, 160);
  assert.equal(tray.getBounds().height, 120);
  assert.equal(tray.getBounds().y + tray.getBounds().height, trayBottom, 'tray remains anchored while fitting');
  await tray.webContents.executeJavaScript('window.electronAPI.onNativeWidgetResource(event => window.lastResource = event); true');
  manager.publish('widgets:native-resource', { type:'resource_changed', operation:'get_task_result', params:{task_id:5} });
  await delay(40);
  assert.equal(await tray.webContents.executeJavaScript('window.lastResource.params.task_id'), 5);
  tray.emit('blur');
  assert.equal(tray.isDestroyed(), false, 'tool popovers or dialogs can temporarily move focus');
  assert.equal(manager.toggleTray(), true);
  assert.equal(tray.isDestroyed(), true);
  manager.sync(null);
  assert.equal(desktop.isDestroyed(), true);
  assert.equal(taskbarA.isDestroyed(), true);
  assert.ok(releases.includes(desktopContents));

  manager = new NativeWidgetWindows(options);
  manager.sync('account', snapshot);
  const restored = windows[4];
  await waitForWindow(restored);
  assert.deepEqual(restored.getBounds(), bounds, 'persistent geometry survives recreation');
  if (process.platform === 'win32') assert.deepEqual(appIds.slice(2), appIds.slice(0, 2));
  assert.ok(visibility.some(([, visible]) => visible));
  manager.sync('other-account', { projects: [], profiles: [], instances: [] });
  assert.equal(restored.isDestroyed(), true);
  const firstTrayId = require('node:crypto').randomUUID();
  manager.sync('tray-account', { instances: [widget(firstTrayId, 'tray'), widget('two', 'tray')], projects: [], profiles: [] });
  assert.equal(manager.toggleTray(undefined, 'unknown'), false);
  const icon = require('./widget-tray-icon').createWidgetTrayIcon(firstTrayId, 'fixture', (bounds, id) => manager.toggleTray(bounds, id));
  assert.equal(icon.isDestroyed(), false);
  icon.emit('click', {}, icon.getBounds());
  const firstPopup = windows.at(-1);
  await waitForWindow(firstPopup);
  assert.deepEqual(manager.state(firstPopup.webContents).instances.map(item => item.id), [firstTrayId]);
  assert.equal(manager.toggleTray(undefined, 'two'), true);
  const secondPopup = windows.at(-1);
  await waitForWindow(secondPopup);
  assert.equal(firstPopup.isDestroyed(), true);
  assert.deepEqual(manager.state(secondPopup.webContents).instances.map(item => item.id), ['two']);
  icon.destroy();
  manager.sync(null);
  fs.writeFileSync(path.join(__dirname, 'app-ids.json'), JSON.stringify(appIds.slice(0, 2)));
  fs.writeFileSync(path.join(__dirname, 'verified.txt'),
    'PASS real Electron native windows: scoped narrow preload, tray relay/focus/toggle, desktop geometry restore, taskbar minimize/restore and stable app IDs, host-owned bounds ignore content, four presets, manual sizing and reset, transparent corners and scoped resize, signout cleanup');
  clearTimeout(deadline);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
`);

const desktop = fileURLToPath(new URL('..', import.meta.url));
async function runElectron(marker: string, args: string[] = []) {
  const child = spawn(require('electron'), [path.join(directory, 'main.cjs'), ...args], {
    cwd: desktop, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const timeout = setTimeout(() => child.kill(), 22_000);
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  clearTimeout(timeout);
  assert.equal(status, 0, output);
  const result = path.join(directory, marker);
  assert.ok(fs.existsSync(result), output.trim() || 'Electron exited before verifying the native windows.');
  console.log(fs.readFileSync(result, 'utf8'));
}
await runElectron('verified.txt');
await runElectron('restart.txt', ['--reopen-fixture']);
fs.rmSync(directory, { recursive: true, force: true });
