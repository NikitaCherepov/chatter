// After tsc main + vite build + build:interactive: electron tests/ui-inspection.electron.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { app, BrowserWindow, protocol, ipcMain, nativeImage } = require('electron');
const { pathToFileURL } = require('node:url');
const { inspectTheme } = require('../dist/main/theme-inspection');
const { LocalAppearanceStore } = require('../dist/main/local-appearance');
const { EFFECT_SCHEME } = require('../dist/main/native-effect-frame');
const { UiInspections } = require('../dist/main/ui-inspection');
const { InteractivePreviews } = require('../dist/main/interactive-preview');
const { EmbeddedWidgets, EMBEDDED_WIDGET_SCHEME } = require('../dist/main/embedded-widgets');
const { WidgetCaptures, widgetCaptureWindowOptions } = require('../dist/main/widget-capture');
const { WidgetStore } = require('../dist/main/widgets');
const { ThemeStorage } = require('../dist/main/theme-storage');
const { thumbnailDemoState } = require('../dist/main/theme-thumbnail-demo');
const { WIDGET_PRESETS } = require('../dist/main/widget-shape');
const { newAppearance } = require('../dist/main/appearance-schema');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-ui-inspection-'));
app.setPath('userData', path.join(directory, 'profile'));
app.commandLine.appendSwitch('force-device-scale-factor', '1.5');
protocol.registerSchemesAsPrivileged([
  { scheme: EFFECT_SCHEME, privileges: { standard: true, secure: true } },
  { scheme: 'chatter-theme', privileges: { standard: true, secure: true } },
  { scheme: 'chatter-interactive', privileges: { standard: true, secure: true } },
  { scheme: EMBEDDED_WIDGET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);
const fixture = `import React from 'react'; import {useThemeStorage,useToolResource} from '@chatter/ui';
function useFixture() {
  const [saved,setSaved,meta]=useThemeStorage('testCount',0);
  const resource=useToolResource('get_weather',{});
  return {saved, increment:()=>{setSaved(n=>n+1); void meta.flush()}, temperature:resource.data?.temperature};
}
function Controls({saved,increment,temperature}){const [count,setCount]=React.useState(0),[text,setText]=React.useState(''),[open,setOpen]=React.useState(false); const [broken,setBroken]=React.useState(false); if(broken)throw Error('fixture_runtime_error');
return <main style={{position:'relative',width:'100vw',height:'100vh',background:'#dce4ef',padding:8,boxSizing:'border-box',overflow:'hidden'}}>
<button aria-label="Increment" onClick={()=>setCount(n=>n+1)}>Count {count}</button>
<input aria-label="Name" value={text} onChange={e=>setText(e.target.value)}/><p>Name: {text}</p>
<button aria-label="Details" onClick={()=>setOpen(!open)}>Details</button>{open&&<p>Details are open</p>}
<button disabled aria-label="Disabled">Disabled</button>
<button style={{position:'absolute',top:'110vh'}} aria-label="Clipped">Clipped</button>
<div aria-label="Items" tabIndex={0} style={{height:40,overflowY:'auto'}}>{Array.from({length:20},(_,i)=><p key={i}>Item {i}</p>)}</div>
<button aria-label="Storage" onClick={increment}>Stored {saved}</button><p>Fixture {temperature}</p><button aria-label="Break UI" onClick={()=>setBroken(true)}>Break UI</button>
<span style={{position:'absolute',right:0,bottom:0,width:6,height:6,background:'#fa0000'}}/>
</main>}`;
const source = fixture + '\nexport default function App(){return <Controls {...useFixture()} />}';
const widgetSource = fixture + "\nimport {defineWidget} from '@chatter/ui'; export default defineWidget({controller:useFixture,view:Controls})";
let shells, windows = [], captures, owner, other;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const deadline = setTimeout(() => { console.error('Inspection integration timeout'); app.exit(1); }, 90000);
app.whenReady().then(async () => {
  owner = new BrowserWindow({ show: false }); other = new BrowserWindow({ show: false });
  await owner.loadURL('data:text/html,untouched host'); await other.loadURL('data:text/html,other owner');
  const store = new WidgetStore(path.join(directory, 'widgets'), path.join(directory, 'widget-state'));
  const profile = { ...newAppearance('test-ui'), shell: { version: 1, language: 'tsx', scope: 'workspace', entry: 'App.tsx', files: { 'App.tsx': source, 'widget.json': JSON.stringify({preview:{storage:{testCount:7},tools:{get_weather:{temperature:20}}}}) } } };
  store.projects.writeDraft({ ...profile, shell: { ...profile.shell, files: { ...profile.shell.files, 'App.tsx': widgetSource } } });
  const storage = new ThemeStorage(path.join(directory, 'storage'));
  const embedded = new EmbeddedWidgets(storage, () => { throw Error('unexpected_asset'); });
  store.load = () => { throw Error('sample preview must not load the installed catalog'); };
  shells = new InteractivePreviews();
  captures = new WidgetCaptures({ store: () => store, embedded, storage,
    create: (width, height) => { const win = new BrowserWindow(widgetCaptureWindowOptions(width, height, path.resolve(__dirname, '../dist/main/widget-capture-preload.js'))); windows.push(win); return win; },
    load: win => win.loadFile(path.resolve(__dirname, '../dist/renderer/index.html'), { query: { widgetCapture: '1' } }),
  });
  ipcMain.handle('widgets:capture-state', e => captures.state(e.sender));
  ipcMain.handle('widgets:capture-ready', (e, sequence, error) => captures.ready(e.sender, sequence, error));
  ipcMain.handle('widgets:capture-request', (e, request) => captures.request(e.sender, request));
  ipcMain.handle('widgets:capture-action', (e, action) => captures.action(e.sender, action));
  ipcMain.handle('widgets:capture-cancel-request', (e, id) => captures.cancelRequest(e.sender, id));
  ipcMain.handle('widgets:prepare-dom', (e, payload) => captures.prepare(e.sender, payload));
  ipcMain.handle('widgets:dom-storage', (e, token, request) => embedded.storageRequest(e.sender, token, request));
  ipcMain.handle('widgets:release-dom', (e, token) => embedded.release(e.sender, token));
  const liveActions = []; owner.webContents.on('ipc-message', (_e, channel, value) => liveActions.push([channel, value]));
  let version = 'v1', inspectionContents;
  const themes = new LocalAppearanceStore(path.join(directory, 'themes'));
  const draft = { ...newAppearance('native-test'), effectSource: "export * from './layers'", effectFiles: {
    'layers/index.tsx': `
    import React from 'react';
    import { marker } from '@/colors';
    export function DesktopOverlay() { throw Error('desktop_should_not_run_during_inspection'); }
    export function SharedRuntime() {
      const [value,set,meta] = useThemeStorage('counter',0);
      React.useEffect(() => { if (meta.ready && value === 0) set(1); }, [meta.ready]);
      const ok = value === 1 && ui.getTarget('settings.voice') && ui.getTarget('tools.notebook') && !ui.getTarget('settings.admin');
      useThemeTools(ok ? [{name:'sample_ready',description:'test',parameters:{type:'object',properties:{}},execute(){}}] : []);
      return null;
    }
    export function SettingsOverlay() {
      const anchor = useAnchors('settings')[0];
      return anchor ? <div style={{position:'fixed',left:8,top:8,width:24,height:24,background:marker}}/> : null;
    }`,
    'colors.ts': "export const marker = '#fa0000'",
  } };
  themes.writeDraft(draft);
  const native = themes.importBundle(themes.exportBundle(draft.id, { allowDraft: true }));
  const manager = new UiInspections(async (host, scope, input, signal) => {
    const state = { ...thumbnailDemoState(profile, 'light'), canSend: true };
    const size = { width: input.width ?? 420, height: input.height ?? 300 };
    let view;
    if (input.id === native.id) {
      const entry = pathToFileURL(path.resolve(__dirname, '../dist/renderer/index.html')).href;
      view = await inspectTheme(themes, native, true, size, signal, entry + '?themeInspection=1');
      inspectionContents = view.contents;
    } else if (input.surface === 'widget') {
      state.widget = { instanceId: 'fixture', projectId: profile.id, layout: { placement: 'floating', ...size, shape: 'auto' }, palette: { '--bg-primary': '#dce4ef', '--text-primary': '#132e4c' } };
      const draft = store.preview(profile.id);
      view = await captures.openInspection(host, { id: input.request_id, scope, projectId: profile.id, version: draft.version, screenshots: 'full', waitMs: 0, state });
      await view.resize(size.width, size.height);
    } else {
      const id = shells.create(host, { language: 'tsx', source: '', dark: false, errorLabel: 'Broken', sample: true, bridge: 'appearance-chat-list-v1', project: profile.shell }, undefined, size);
      view = shells.inspectionView(host, id); shells.updateAppearanceState(host, id, state);
      const until = Date.now() + 15000;
      while (!view.ready()) { if (view.contents.isDestroyed() || Date.now() > until) throw Error(view.failure?.() || 'shell_not_ready'); await pause(25); }
    }
    return { view, ...size, version, current: () => version === 'v1' };
  });
  const command = args => manager.command(owner.webContents, 'account-a', { ...args, request_id: require('node:crypto').randomUUID(), wait_ms: args.wait_ms ?? 100 });
  const find = (snapshot, name) => { const element = snapshot.elements.find(item => item.name === name); assert.ok(element, name + ': ' + JSON.stringify(snapshot.elements)); return element.ref; };
  for (const surface of ['shell', 'widget']) {
    let result = await command({ action: 'open', surface, id: profile.id, width: 420, height: 300 });
    const session_id = result.session_id;
    assert.equal(result.data_source, 'sample'); assert.equal(result.errors.length, 0);
    assert.match(result.snapshot_id, /^ui-/);
    assert.match(result.text, /Count 0/);
    assert.equal(result.elements.find(item=>item.name==='Clipped').outside_viewport, true);
    assert.equal(result.text.match(/Fixture 20/g)?.length, 1, 'visible text reported once including shadow content');
    const image = nativeImage.createFromBuffer(Buffer.from(result.captures[0].screenshot_base64, 'base64'));
    assert.deepEqual(image.getSize(), { width: 420, height: 300 });
    const raw = image.toBitmap(), corner = (299 * 420 + 419) * 4;
    assert.ok(raw[corner + 2] > 200 && raw[corner] < 30, 'bottom-right marker remains inside HiDPI screenshot');
    assert.equal(result.elements.find(item=>item.name==='Storage').text,'Stored 7');
    assert.ok(result.text.includes('Fixture 20'), 'SDK reads the supplied fixture without a live provider');
    const oldSnapshot = result.snapshot_id;
    result = await command({ action: 'click', session_id, snapshot_id: result.snapshot_id, ref: find(result, 'Increment'),
      frames: { count: 4, duration_ms: 450 }, wait_ms: 0, include_frame_images: surface === 'widget' });
    assert.equal(result.captures.length, 1);
    const sheet = result.captures[0];
    assert.equal(sheet.preset, 'frames');
    assert.equal(sheet.times_ms.length, 4);
    if (surface === 'widget') {
      assert.equal(sheet.originals_base64.length, 4);
      for (const data of sheet.originals_base64)
        assert.deepEqual(nativeImage.createFromBuffer(Buffer.from(data, 'base64')).getSize(), { width: 420, height: 300 });
    } else assert.equal(sheet.originals_base64, undefined, 'legacy servers only get the grid');
    assert.ok(sheet.times_ms[3] >= 440 && sheet.times_ms.every((t,i) => !i || t >= sheet.times_ms[i-1]));
    assert.deepEqual(nativeImage.createFromBuffer(Buffer.from(sheet.screenshot_base64, 'base64')).getSize(),
      { width: sheet.width, height: sheet.height });
    assert.ok(result.text.includes('Count 1') || result.elements.some(item => item.text.includes('Count 1')));
    result = await command({ action: 'fill', session_id, snapshot_id: result.snapshot_id, ref: find(result, 'Name'), text: 'Привет 👋' });
    assert.equal(result.elements.find(item=>item.name==='Name').value,'Привет 👋');
    result = await command({ action: 'fill', session_id, snapshot_id: result.snapshot_id, ref: find(result, 'Name'), text: '' });
    assert.equal(result.elements.find(item=>item.name==='Name').value,'');
    result = await command({ action: 'fill', session_id, snapshot_id: result.snapshot_id, ref: find(result, 'Name'), text: 'Hello React' });
    assert.equal(result.elements.find(item => item.name === 'Name').value, 'Hello React');
    result = await command({ action: 'press_key', session_id, key: 'Tab' });
    result = await command({ action: 'press_key', session_id, key: 'Enter' });
    assert.ok(result.text.includes('Details are open'));
    result = await command({ action: 'click', session_id, snapshot_id: result.snapshot_id, ref: find(result, 'Increment'),
      then_click: { name: 'Details', after_ms: 100 }, screenshot: false });
    assert.equal(result.then_click.status, 'sent');
    assert.ok(!result.text.includes('Details are open') && result.text.includes('Count 2'));
    const partial = await command({ action: 'click', session_id, snapshot_id: result.snapshot_id, ref: find(result, 'Increment'),
      then_click: { name: 'Missing', after_ms: 50 }, screenshot: false });
    assert.equal(partial.error, 'ui_button_not_unique');
    assert.match(partial.message, /Only the first click/);
    result = await command({ action: 'snapshot', session_id, screenshot: false });
    assert.ok(result.text.includes('Count 3'));
    result = await command({ action: 'click', session_id, snapshot_id: result.snapshot_id, ref: find(result, 'Storage') });
    assert.equal(result.elements.find(item=>item.name==='Storage').text,'Stored 8');
    result = await command({ action: 'scroll', session_id, snapshot_id: result.snapshot_id, ref: find(result, 'Items'), direction: 'down', amount: 200 });
    assert.ok(result.elements.find(item => item.name === 'Items').scroll.top > 0, 'nested list actually scrolled');
    result = await command({ action: 'resize', session_id, width: 280, height: 180, screenshot: false });
    assert.equal(result.width, 280); assert.equal(result.captures, undefined);
    assert.equal(result.elements.find(item => item.name === 'Name').value, 'Hello React', 'resize preserves React state');
    for (const preset of WIDGET_PRESETS) {
      result = await command({ action: 'resize', session_id, preset: preset.id });
      assert.equal(result.width, preset.width); assert.equal(result.height, preset.height);
      assert.deepEqual(nativeImage.createFromBuffer(Buffer.from(result.captures[0].screenshot_base64, 'base64')).getSize(), {width:preset.width,height:preset.height});
      assert.equal(result.elements.find(item=>item.name==='Name').value,'Hello React');
    }
    await assert.rejects(manager.command(other.webContents, 'account-a', { action: 'snapshot', session_id }), /session_not_found/);
    await assert.rejects(manager.command(owner.webContents, 'account-b', { action: 'snapshot', session_id }), /session_not_found/);
    const stale = await command({ action: 'click', session_id, snapshot_id: oldSnapshot, ref: 'e1' });
    assert.equal(stale.error, 'ui_snapshot_stale');
    const missing = await command({ action: 'click', session_id, snapshot_id: result.snapshot_id, ref: 'gone' });
    assert.equal(missing.error, 'ui_element_stale');
    result = await command({ action: 'snapshot', session_id: missing.session_id, screenshot: false });
    assert.equal(result.elements.find(item=>item.name==='Name').value,'Hello React', 'stale click preserves the current form');
    await command({ action: 'close', session_id });
  }
  for (const surface of ['shell', 'widget']) {
    const test = await command({action:'open',surface,id:profile.id,width:420,height:500});
    await assert.rejects(command({action:'click',session_id:test.session_id,snapshot_id:test.snapshot_id,ref:find(test,'Break UI'),
      frames: surface === 'widget' ? { count: 3, duration_ms: 400 } : undefined }), /fixture_runtime_error/);
    await assert.rejects(command({action:'snapshot',session_id:test.session_id}), /session_not_found/);
  }
  // Overlapping inspect_ui calls from different conversations in one renderer.
  const openWidget = () => command({ action: 'open', surface: 'widget', id: profile.id, screenshot: false });
  const sessions = await Promise.all(Array.from({ length: 4 }, openWidget));
  await assert.rejects(openWidget(), /ui_sessions_busy/);
  const [first, second] = sessions;
  const mutated = await command({ action: 'click', session_id: first.session_id,
    snapshot_id: first.snapshot_id, ref: find(first, 'Storage'), screenshot: false });
  assert.equal(mutated.elements.find(item => item.name === 'Storage').text, 'Stored 8');
  await command({ action: 'close', session_id: first.session_id });
  sessions[0] = await openWidget();
  const unchanged = await command({ action: 'snapshot', session_id: second.session_id, screenshot: false });
  assert.equal(unchanged.elements.find(item => item.name === 'Storage').text, 'Stored 7');
  const interrupted = assert.rejects(manager.command(owner.webContents, 'account-a', {
    action: 'snapshot', request_id: 'series', session_id: second.session_id, frames: { count: 4, duration_ms: 900 },
  }), /ui_cancelled/);
  await pause(150);
  await manager.command(owner.webContents, 'account-a', { action: 'cancel', request_id: 'series' });
  await interrupted;
  await Promise.all(sessions.map(s => command({ action: 'close', session_id: s.session_id })));
  let preview = await command({ action: 'open', surface: 'shell', id: native.id, width: 900, height: 640 });
  // Frame readiness precedes asynchronous storage hydration and hook registration.
  const registered = () => preview.sample_actions.some(a => a.type === 'registerTools' && a.names.includes('sample_ready'));
  for (let i = 0; i < 10 && !registered(); i++)
    preview = await command({ action: 'snapshot', session_id: preview.session_id, screenshot: false });
  assert.deepEqual(preview.errors, []);
  assert.ok(registered(),
    'native Runtime sees the SDK catalog, reads and writes session storage and registers locally');
  await inspectionContents.executeJavaScript(`window.moves = []; document.addEventListener('mousemove', e => window.moves.push([e.clientX, e.clientY]), true)`);
  preview = await command({ action: 'move_pointer', session_id: preview.session_id, points: [{x:30,y:96},{x:87,y:128}], screenshot:false });
  assert.deepEqual(await inspectionContents.executeJavaScript('window.moves.at(-1)'), [87,128], 'movement stays in preview CSS pixels at HiDPI');
  const settingsLabel = await inspectionContents.executeJavaScript(
    `document.querySelector('[data-appearance-part="settings-button"]').getAttribute('aria-label')`);
  preview = await command({ action: 'click', session_id: preview.session_id, snapshot_id: preview.snapshot_id,
    ref: find(preview, settingsLabel), wait_ms: 600 });
  assert.ok(preview.elements.some(item => item.value === 'Alex'), 'settings form uses sample data');
  assert.ok(preview.elements.some(item => item.role === 'switch' && item.name), 'switch has its visible label');
  const bitmap = nativeImage.createFromBuffer(Buffer.from(preview.captures[0].screenshot_base64, 'base64')).toBitmap();
  const pixel = (16 * preview.width + 16) * 4;
  assert.ok(bitmap[pixel + 2] > 220 && bitmap[pixel] < 35, 'SettingsOverlay sees the modal anchor');
  await command({ action: 'close', session_id: preview.session_id });
  native.effectSource = "export function Foreground(){throw Error('native_fixture_error')}";
  await assert.rejects(command({ action: 'open', surface: 'shell', id: native.id }), /native_fixture_error/);
  let result = await command({ action: 'open', surface: 'shell', id: profile.id });
  version = 'v2'; await assert.rejects(command({ action: 'snapshot', session_id: result.session_id }), /draft_changed/); version = 'v1';
  result = await command({ action: 'open', surface: 'widget', id: profile.id });
  await command({ action: 'close', session_id: result.session_id });
  assert.ok(windows.every(win => win.isDestroyed()));
  assert.equal((await owner.webContents.executeJavaScript('document.body.textContent')), 'untouched host');
  assert.equal(liveActions.length, 0);
  await manager.stopOwner(owner.webContents);
  console.log('PASS native effects + production shell + EmbeddedWidget: trusted clicks, controlled React input, details, nested scroll, resize/state retention, HiDPI bounds, stale refs/drafts, owner/account guards and cleanup; live host unchanged');
}).then(() => finish(0)).catch(error => { console.error(error); finish(1); });
function finish(code) {
  clearTimeout(deadline); shells?.destroy(); for (const win of windows) if (!win.isDestroyed()) win.destroy();
  if (owner && !owner.isDestroyed()) owner.destroy(); if (other && !other.isDestroyed()) other.destroy();
  try { fs.rmSync(directory, { recursive: true, force: true }); } catch {}
  app.exit(code);
}
