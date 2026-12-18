// Actual theme SDK + trusted ToolWindowApp/NotebookTool + live ChatterBrowser. Local fixture API only.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  http = require('node:http');
const { app, BrowserWindow, protocol, ipcMain } = require('electron');
const { InteractivePreviews } = require('../dist/main/interactive-preview.js');
const { ThemeToolHosts } = require('../dist/main/theme-tool-hosts.js');
const { ChatterBrowser } = require('../dist/main/browser.js');
const { TOOL_CATALOG } = require('../dist/main/tool-surfaces-types.js');
const { INTERACTIVE_SCHEME } = require('../dist/main/interactive-document.js');
protocol.registerSchemesAsPrivileged([
  { scheme: INTERACTIVE_SCHEME, privileges: { standard: true, secure: true } },
]);
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-tool-surfaces-'));
app.setPath('userData', directory);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label = 'condition') {
  const start = Date.now();
  while (!(await Promise.race([check(), sleep(3000).then(() => false)]))) {
    if (Date.now() - start > 18000) throw Error('Tool surfaces timeout: ' + label);
    await sleep(30);
  }
}
let notes = [],
  noteId = 0;
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.end();
    return;
  }
  if (req.url === '/music') {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Music surface page</title><input id=music-input value=music>');
    return;
  }
  if (req.url === '/page') {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Tool surface page</title><input id="page-input" value="page state">');
    return;
  }
  let body = '';
  for await (const part of req) body += part;
  const url = new URL(req.url, 'http://localhost');
  let result = {};
  if (url.pathname === '/api/v1/notes') {
    if (req.method === 'POST') {
      const value = JSON.parse(body);
      notes.push({ ...value, id: ++noteId, created_at: 1, updated_at: 1 });
      result = { id: noteId };
    } else result = { notes, total: notes.length };
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result));
});
let host, browser, music, manager, hosts, id, contents, base;
const nativeViews = new Map(),
  loads = [],
  focused = [];
const state = {
  view: 'home',
  activeChatId: null,
  chats: [],
  folders: [],
  sections: [],
  messages: [],
  messagesLoading: false,
  hasOlderMessages: false,
  olderMessagesLoading: false,
  sending: false,
  canSend: true,
  attachmentCount: 0,
  query: '',
  loading: false,
  locale: 'en',
  dark: false,
  palette: { background: '#fff', text: '#000', surface: '#eee', accent: '#08f' },
  labels: {},
  tools: {
    scopeId: 'fixture-one',
    catalog: TOOL_CATALOG.map((tool) => ({
      ...tool,
      title: tool.id,
      description: tool.id,
      multiple: false,
      available: tool.context === 'account',
    })),
    instances: [],
  },
};
const source = `import React from 'react';import {SortableList,useTools,useToolWindow,useToolViewport} from '@chatter/ui';
function Frame({id}){const window=useToolWindow(id),slot=useToolViewport(id);window.id;return <section {...window.frameProps} style={{position:'relative',zIndex:window.instance?.order,display:window.instance?.minimized?'none':'block'}}><header>{id}<button id={'min-'+id} onClick={window.minimize}>Min</button><button id={'close-'+id} onClick={window.close}>Close</button></header><div id={'slot-'+id} ref={slot.ref} style={{height:400,width:'100%'}}/></section>}
export default function App(){const tools=useTools(),[order,setOrder]=React.useState([]),[overlay,setOverlay]=React.useState(false);window.sdk=tools;window.overlay=setOverlay;return <main><button id='open-notebook' onClick={()=>tools.open('notebook')}>Notebook</button><button id='open-browser' onClick={()=>tools.open('browser')}>Browser</button><button id='open-music' onClick={()=>tools.open('youtube-music')}>Music</button><button id='restore-music' onClick={()=>tools.restore('youtube-music')}>Restore Music</button><button id='restore' onClick={()=>tools.restore('notebook')}>Restore</button><div id='windows' style={{marginTop:20}}><style>{'.test-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}'}</style><SortableList className='test-grid' layout='grid' items={tools.instances.filter(item=>item.presentation==='theme').sort((a,b)=>(order.indexOf(a.id)+1||99)-(order.indexOf(b.id)+1||99))} getKey={item=>item.id} handleLabel={item=>'Move '+item.id} onReorder={items=>setOrder(items.map(item=>item.id))} renderItem={item=><Frame id={item.id}/>}/></div>{overlay&&<div role='menu' style={{position:'fixed',inset:0,zIndex:9999,background:'white'}}>Menu</div>}</main>}`;
const push = () => manager.updateAppearanceState(host.webContents, id, structuredClone(state));
app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    ipcMain.on('get-app-version', (event) => (event.returnValue = 'fixture'));
    ipcMain.handle('i18n:get-system-languages', () => ['en']);
    ipcMain.handle('i18n:get-installation-language', () => 'en');
    host = new BrowserWindow({
      show: false,
      opacity: 0,
      skipTaskbar: true,
      width: 1100,
      height: 850,
      webPreferences: {
        preload: path.join(__dirname, '../dist/main/preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    await host.loadFile(path.join(__dirname, '../dist/renderer/index.html'), {
      query: { toolWindow: 'fixture' },
    });
    await host.webContents.executeJavaScript(
      'localStorage.setItem("chatter_server_connection",' +
        JSON.stringify(JSON.stringify({ apiBase: base, key: 'fixture' })) +
        ');localStorage.setItem("chatter_user",' +
        JSON.stringify(JSON.stringify({ id: 1, plan: 'pro', is_admin: 1 })) +
        ');void 0',
    );
    host.setIgnoreMouseEvents(true);
    host.showInactive();
    host.isVisible = () => true;
    browser = new ChatterBrowser(host, {
      homeUrl: 'about:blank',
      partition: 'tool-surfaces-fixture',
      onStateChange: (s) => hosts?.broadcast('browser:state', s),
      onFocus: (owner) => hosts?.browserFocused(owner),
    });
    music = new ChatterBrowser(host, {
      homeUrl: base + '/music',
      stateChannel: 'youtube-music:state',
      partition: 'tool-surfaces-fixture',
      onStateChange: (s) => hosts?.broadcast('youtube-music:state', s),
      onFocus: (owner) => hosts?.browserFocused(owner),
    });
    hosts = new ThemeToolHosts({
      focus: (_key, kind) => focused.push(kind),
      browser: (kind) => (kind === 'youtube-music' ? music : browser),
      openExternal: () => {
        throw Error('No external navigation in fixture');
      },
      load: async (webContents, query) => {
        nativeViews.set(query.toolWindow, webContents);
        loads.push(query.toolWindow);
        await webContents.loadFile(path.join(__dirname, '../dist/renderer/index.html'), { query });
      },
    });
    manager = new InteractivePreviews(undefined, undefined, undefined, hosts);
    ipcMain.handle('browser:get-state', () => browser.getState());
    ipcMain.handle('browser:set-visible', (event, p) => hosts.placeBrowser(event.sender, p));
    ipcMain.handle('browser:control', (_event, p) => browser.control(p));
    ipcMain.handle('youtube-music:get-state', () => music.getState());
    ipcMain.handle('youtube-music:set-visible', (event, p) =>
      hosts.placeBrowser(event.sender, p, 'youtube-music'),
    );
    ipcMain.handle('youtube-music:control', (_event, p) => music.control(p));
    const send = host.webContents.send.bind(host.webContents);
    host.webContents.send = (channel, payload) => {
      if (
        channel === 'interactive-preview:appearance-action' &&
        payload.action.type === 'toolAction'
      ) {
        const a = payload.action,
          kind = a.action === 'open' ? a.toolId : a.id;
        let instance = state.tools.instances.find((item) => item.id === kind);
        if (a.action === 'close')
          state.tools.instances = state.tools.instances.filter((item) => item.id !== kind);
        else if (a.action === 'minimize') instance.minimized = true;
        else {
          if (!instance) {
            instance = {
              id: kind,
              toolId: kind,
              presentation: 'theme',
              minimized: false,
              chatId: null,
              order: 0,
            };
            state.tools.instances.push(instance);
          }
          instance.minimized = false;
          instance.order = Math.max(0, ...state.tools.instances.map((item) => item.order)) + 1;
        }
        push();
      }
      return send(channel, payload);
    };
    id = manager.create(host.webContents, {
      language: 'tsx',
      source: '',
      project: { entry: 'App.tsx', files: { 'App.tsx': source } },
      dark: false,
      errorLabel: 'fixture failed',
      bridge: 'appearance-chat-list-v1',
    });
    contents = host.contentView.children.at(-1).children[0].webContents;
    contents.setBackgroundThrottling(false);
    manager.place(host.webContents, {
      id,
      visible: true,
      bounds: { x: 0, y: 0, width: 1080, height: 800 },
      clip: { x: 0, y: 0, width: 1080, height: 800 },
    });
    push();
    const js = (code) => contents.executeJavaScript(code),
      click = (selector) =>
        contents.executeJavaScript(
          'document.querySelector(' + JSON.stringify(selector) + ').click()',
          true,
        );
    const input = (wc, selector, value) =>
      wc.executeJavaScript(
        `(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
        true,
      );
    await until(async () => await js('!!window.sdk'), 'theme SDK');
    assert.equal(
      await js('window.sdk.open("notebook")'),
      false,
      'opening requires a genuine gesture',
    );
    await click('#open-notebook');
    await click('#open-browser');
    await until(
      () => nativeViews.has('notebook') && nativeViews.has('browser'),
      'two native hosts',
    );
    const notebook = nativeViews.get('notebook'),
      browserUi = nativeViews.get('browser');
    await until(
      async () =>
        await notebook.executeJavaScript(
          '[...document.querySelectorAll("button")].some(b=>/Создать|Create/.test(b.textContent))',
        ),
      'native notebook UI',
    );
    await notebook.executeJavaScript(
      '[...document.querySelectorAll("button")].find(b=>/Создать|Create/.test(b.textContent)).click()',
      true,
    );
    await until(
      async () => await notebook.executeJavaScript('!!document.querySelector("textarea")'),
      'notebook editor',
    );
    await input(notebook, 'textarea', 'Draft survives placement');
    await until(
      async () =>
        await notebook.executeJavaScript(
          'document.querySelector("textarea").value==="Draft survives placement"',
        ),
      'typed note',
    );
    await until(
      async () => await browserUi.executeJavaScript('!!document.querySelector("form input")'),
      'native browser UI',
    );
    await input(browserUi, 'form input', base + '/page');
    await browserUi.executeJavaScript('document.querySelector("form").requestSubmit()', true);
    await until(() => browser.getState().title === 'Tool surface page', 'live browser page');
    await until(() => browser.getState().visible, 'visible browser viewport');
    const page = browser.view.webContents;
    page.focus();
    await until(() => focused.includes('browser'), 'browser page focuses its theme window');
    await page.executeJavaScript(
      'document.querySelector("#page-input").value="kept browser state"',
    );
    contents.focus();
    await js('document.querySelector("[data-drag-handle=notebook]").focus()');
    const sortKey = async keyCode => {
      contents.sendInputEvent({ type: 'keyDown', keyCode });
      contents.sendInputEvent({ type: 'keyUp', keyCode });
      await sleep(115);
    };
    await sortKey('Space');
    await until(async () => await js('!!document.querySelector("[data-chatter-sorting]")')
      && !browser.getState().visible, 'sorting suspends native slots');
    await sortKey('Right');
    await sortKey('Space');
    await until(async () => await js('document.querySelector("[data-item]")?.dataset.item==="browser"')
      && browser.getState().visible, 'native slots follow reordered grid');
    await click('#open-music');
    await until(
      () =>
        nativeViews.has('youtube-music') &&
        music.getState().visible &&
        music.getState().title === 'Music surface page',
      'embedded music page',
    );
    const musicUi = nativeViews.get('youtube-music'),
      musicPage = music.view.webContents;
    assert.throws(() => hosts.placeBrowser(musicUi, {}, 'browser'), /tool_browser_scope/);
    assert.throws(() => hosts.placeBrowser(browserUi, {}, 'youtube-music'), /tool_browser_scope/);
    await musicPage.executeJavaScript(
      'window.playbackPosition=42;document.querySelector("#music-input").value="kept music state"',
    );
    musicPage.focus();
    await until(() => focused.includes('youtube-music'), 'music page focuses its own theme frame');
    assert.equal(browser.getState().title, 'Tool surface page');
    assert.equal(music.getState().title, 'Music surface page');
    await until(
      async () =>
        await musicUi.executeJavaScript('document.body.textContent.includes("Music surface page")'),
      'music state reaches native toolbar',
    );
    await click('#min-youtube-music');
    await until(() => !music.getState().visible, 'music minimized');
    assert.equal(
      browser.getState().visible,
      true,
      'minimizing music does not hide regular browser',
    );
    assert(!musicUi.isDestroyed());
    await click('#restore-music');
    await until(() => music.getState().visible, 'music restored');
    assert.equal(await musicPage.executeJavaScript('window.playbackPosition'), 42);
    await js('document.querySelector("#windows").style.marginTop="100px";void 0');
    await sleep(120);
    assert.equal(nativeViews.get('notebook').id, notebook.id);
    assert.equal(
      loads.filter((kind) => kind === 'notebook').length,
      1,
      'moving does not recreate native contents',
    );
    assert.equal(
      await notebook.executeJavaScript('document.querySelector("textarea").value'),
      'Draft survives placement',
    );
    await click('#min-notebook');
    await sleep(100);
    assert(!notebook.isDestroyed());
    await click('#restore');
    await until(
      async () =>
        await notebook.executeJavaScript(
          'document.querySelector("textarea").value==="Draft survives placement"',
        ),
      'restored draft',
    );
    assert.equal(
      await page.executeJavaScript('document.querySelector("#page-input").value'),
      'kept browser state',
    );
    host.webContents.setZoomFactor(1.25);
    manager.place(host.webContents, {
      id,
      visible: true,
      bounds: { x: 0, y: 0, width: 1080, height: 800 },
      clip: { x: 0, y: 0, width: 1080, height: 800 },
    });
    await until(async () => {
      const width = await js(
        'document.querySelector("#slot-notebook").getBoundingClientRect().width',
      );
      const native = [...hosts.hosts.values()].find((entry) => entry.toolId === 'notebook');
      return Math.abs(native.view.getBounds().width - width * 1.25) <= 1;
    }, 'native content follows app zoom');
    assert.equal(
      await page.executeJavaScript('document.querySelector("#page-input").value'),
      'kept browser state',
    );
    host.webContents.setZoomFactor(1);
    manager.place(host.webContents, {
      id,
      visible: true,
      bounds: { x: 0, y: 0, width: 1080, height: 800 },
      clip: { x: 0, y: 0, width: 1080, height: 800 },
    });
    const hostCount = loads.length;
    for (let tick = 0; tick < 40; tick++) {
      state.query = 'streaming tick ' + tick;
      push();
    }
    await sleep(120);
    assert.equal(loads.length, hostCount, 'conversation updates do not reload native tools');
    assert.equal(
      await page.executeJavaScript('document.querySelector("#page-input").value'),
      'kept browser state',
    );
    await js('window.overlay(true)');
    await until(
      () => !browser.getState().visible && !music.getState().visible,
      'both native pages yield to menus',
    );
    await js('window.overlay(false)');
    await until(
      () => browser.getState().visible && music.getState().visible,
      'both pages restore after menus',
    );
    manager.place(host.webContents, {
      id,
      visible: false,
      bounds: { x: 0, y: 0, width: 1080, height: 800 },
      clip: { x: 0, y: 0, width: 1080, height: 800 },
    });
    assert.equal(browser.getState().visible, false);
    assert.equal(music.getState().visible, false);
    manager.place(host.webContents, {
      id,
      visible: true,
      bounds: { x: 0, y: 0, width: 1080, height: 800 },
      clip: { x: 0, y: 0, width: 1080, height: 800 },
    });
    await until(() => browser.getState().visible && music.getState().visible, 'shell restored');
    assert.equal(
      await musicPage.executeJavaScript('document.querySelector("#music-input").value'),
      'kept music state',
    );
    await click('#close-youtube-music');
    await until(() => musicUi.isDestroyed(), 'music host released');
    assert.equal(music.getState().visible, false);
    assert.equal(browser.getState().visible, true, 'closing music preserves the browser');
    assert.equal(
      await page.executeJavaScript('document.querySelector("#page-input").value'),
      'kept browser state',
    );
    await click('#open-music');
    await until(() => music.getState().visible, 'music reopened');
    assert.equal(
      music.view.webContents.id,
      musicPage.id,
      'music engine survives window close/reopen',
    );
    assert.equal(await musicPage.executeJavaScript('window.playbackPosition'), 42);

    await js('window.oldClose=window.sdk.close;void 0');
    state.tools = { ...state.tools, scopeId: 'fixture-two' };
    push();
    await until(async () => await js('window.sdk.scopeId==="fixture-two"'), 'new scope');
    assert.equal(
      await contents.executeJavaScript('window.oldClose("notebook")', true),
      false,
      'old callbacks cannot affect another account',
    );
    await click('#close-notebook');
    await until(() => nativeViews.get('notebook').isDestroyed(), 'native host released on close');
    manager.stop(host.webContents, id);
    assert.equal(browser.getState().visible, false);
    assert.equal(music.getState().visible, false);
    console.log(
      'PASS: real isolated catalog/actions, trusted notebook, browser and music simultaneously with separate live pages and IPC scope checks, genuine gestures, native state across move/minimize/restore/zoom and conversation updates, native page focus, DOM menu occlusion, shell hide/restore, stale callbacks and host cleanup',
    );
  })
  .catch(async (error) => {
    console.error(
      'NATIVE DEBUG',
      [...nativeViews].map(([id, wc]) => ({
        id,
        destroyed: wc.isDestroyed(),
        url: wc.isDestroyed() ? '' : wc.getURL(),
        loading: !wc.isDestroyed() && wc.isLoading(),
      })),
    );
    if (contents && !contents.isDestroyed())
      console.error(
        'SLOT DEBUG',
        await contents.executeJavaScript(
          'JSON.stringify({instances:window.sdk?.instances,slots:[...document.querySelectorAll("[id^=slot-]")].map(el=>({rect:el.getBoundingClientRect().toJSON(),style:getComputedStyle(el).visibility})),scope:window.chatter.getToolsState()?.scopeId})',
        ),
      );
    if (manager)
      for (const entry of manager.entries.values())
        console.error('HOST DEBUG', {
          visible: entry.visible,
          hostVisible: entry.host.isVisible(),
          placements: [...entry.toolPlacements.values()],
          bounds: entry.view.getBounds(),
          clip: entry.clip.getBounds(),
        });
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    manager?.destroy();
    browser?.destroy();
    music?.destroy();
    host?.destroy();
    server.close();
    app.exit(process.exitCode ?? 0);
  });
