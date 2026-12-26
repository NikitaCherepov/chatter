const assert = require('node:assert/strict');

module.exports = async ({ repo, win, instance, themeStorage, see, until, delay }) => {
  const { InteractivePreviews } = require(repo + '/dist/main/interactive-preview.js');
  const { configureChatWindows } = require(repo + '/dist/main/chat-windows.js');
  const { TOOL_SURFACES_EXAMPLES } = require(repo + '/dist/main/theme-tool-surfaces-documentation.js');
  const manager = new InteractivePreviews(undefined, undefined, themeStorage);
  const owner = win.webContents;
  // Native child views need compositor frames for scroll and occlusion tracking.
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.setSkipTaskbar(true);
  win.showInactive();
  const waitFor = async (check, label) => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return;
      await delay(50);
    }
    throw Error('Timed out: ' + label);
  };
  configureChatWindows(win, () => {}, undefined, undefined, frame => manager.widgetSlot(owner, frame));
  await see(`window.resizeErrors=[];
    window.addEventListener('error', event=>{if(event.message.includes("ResizeObserver")) window.resizeErrors.push(event.message)});
    void 0`);
  const root = 'document.querySelector(\'[data-widget-instance="' + instance.id + '"] [data-embedded-widget]\')';
  await until(root + '?.shadowRoot?.querySelector("[data-counter]")?.textContent==="9"');
  await see('window.liveWidget=' + root + ';void 0');
  const catalog = async () => (await see('window.widgetCatalog')).map(item => ({ ...item, height: 165 }));
  const state = { scopeId: 'owner-scope', chats: [], sections: [], messages: [], view: 'home',
    widgets: await catalog(), widgetLibrary: await see('window.widgetLibrary') };
  assert(state.widgetLibrary.projects.some(p => p.id === 'clock' && p.installed && p.pending));
  assert(state.widgetLibrary.projects.some(p => p.id === 'smart-home' && !p.installed));
  const entry = manager.create(owner, {
    source: '', language: 'tsx', themeId: 'test-desktop', localAssetAccount: 'test-owner', dark: false, errorLabel: 'failed',
    bridge: 'appearance-chat-list-v1',
    project: { entry: 'App.tsx', files: {
      'Desktop.tsx': TOOL_SURFACES_EXAMPLES['WidgetDesktop.tsx'],
      'App.tsx': `import React from 'react';import Desktop from './Desktop';import {useWidgets, WidgetViewport} from '@chatter/ui';
        export default function App(){
          const [open,setOpen]=React.useState(true), widgets=useWidgets();
          window.toggle=setOpen;
          return open?<main style={{width:680}}><Desktop/>
            {widgets.length===1&&<WidgetViewport instanceId={widgets[0].id}/>}
            <WidgetViewport instanceId="missing"/></main>:null;
        }`,
    } },
  });
  const shell = manager.entries.get(entry).view.webContents;
  shell.setBackgroundThrottling(false);
  const bounds = { x: 25, y: 30, width: 720, height: 510 };
  const place = visible => manager.place(owner, { id: entry, visible, bounds, clip: bounds });
  const view = () => manager.entries.get(entry).clip.children[1];
  const click = async expression => {
    const point = await shell.executeJavaScript('(()=>{const b=(' + expression + ').getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()');
    shell.focus();
    for (const type of ['mouseDown','mouseUp']) shell.sendInputEvent({type, ...point, button:'left', clickCount:1});
  };
  const button = text => '[...document.querySelectorAll("[data-widget-picker] > button")].find(b=>b.textContent==='+JSON.stringify(text)+')';
  const returned = async () => {
    await until(root + '===window.liveWidget && window.liveWidget.ownerDocument===document');
    assert.equal(await see('window.liveWidget.shadowRoot.querySelector("[data-counter]").textContent'), '9');
    assert.equal(await see('window.liveWidget.shadowRoot.querySelector("button").textContent'), '1');
    assert.equal(await see('window.liveWidget.shadowRoot.querySelector("button").dataset.local'), '1', 'view state survived the portal transfer');
  };
  try {
    place(true);
    manager.updateAppearanceState(owner, entry, state);
    await until('window.liveWidget.isConnected && window.liveWidget.ownerDocument!==document');
    await waitFor(() => shell.executeJavaScript('!!document.querySelector("[data-widget-busy]")'), 'sortable example mounted');
    assert.equal(manager.entries.get(entry).clip.children.length, 2, 'one widget view for duplicate slots');
    assert.equal(await shell.executeJavaScript('document.querySelectorAll("[data-widget-busy]").length'), 1);
    assert.equal(await shell.executeJavaScript('!!document.querySelector("[data-widget-unavailable]")'), true);
    assert.equal(view().getBounds().height, 165);
    await until('window.liveWidget.shadowRoot.querySelector("[data-size]").textContent.endsWith("x165")');
    await until('window.liveWidget.shadowRoot.querySelector("[data-viewport]").textContent==="165"');
    const child = view().children[0].webContents;
    assert.equal(await child.executeJavaScript(root + '.shadowRoot.querySelector("[data-counter]").textContent'), '9');
    const point = await child.executeJavaScript('(()=>{const b=' + root + '.shadowRoot.querySelector("button").getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()');
    for (const type of ['mouseDown','mouseUp']) child.sendInputEvent({type, ...point, button:'left', clickCount:1});
    await until('window.liveWidget.shadowRoot.querySelector("button").textContent==="1"');
    await shell.executeJavaScript('const menu=document.createElement("section");menu.role="menu";menu.style="position:fixed;inset:0";document.body.appendChild(menu);void 0');
    await waitFor(() => !view().getVisible(), 'widget yields to menu');
    await shell.executeJavaScript('menu.remove()');
    await waitFor(() => view().getVisible(), 'widget after menu');
    place(false);
    await returned();
    place(true);
    await until('window.liveWidget.isConnected && window.liveWidget.ownerDocument!==document');
    await shell.executeJavaScript('window.toggle(false)');
    await returned();
    await shell.executeJavaScript('window.toggle(true)');
    await until('window.liveWidget.isConnected && window.liveWidget.ownerDocument!==document');
    assert.equal(await shell.executeJavaScript('window.chatter.addWidget("owner-scope","clock")'), false, 'no scripted installation');
    await click(button(state.widgetLibrary.labels.add));
    await until('window.widgetCatalog.length===2');
    const second = (await catalog()).find(w => w.id !== instance.id).id;
    const secondRoot = root.replace(instance.id, second);
    await until(secondRoot + '?.shadowRoot?.querySelector("b")?.textContent==="Installed"');
    manager.updateAppearanceState(owner, entry, { ...state, widgets: await catalog() });
    const first = () => shell.executeJavaScript('document.querySelector("[data-drag-handle]")?.dataset.dragHandle');
    await waitFor(async () => manager.entries.get(entry).clip.children.length === 3 &&
      await first() === instance.id, 'two live widgets');
    shell.focus();
    await shell.executeJavaScript('document.querySelector("[data-drag-handle]").focus()');
    const key = async keyCode => {
      for (const type of ['keyDown', 'keyUp']) shell.sendInputEvent({ type, keyCode });
      await delay(110);
    };
    await key('Space');
    await waitFor(() => manager.entries.get(entry).clip.children.slice(1).every(v => !v.getVisible()), 'drag hides native views');
    const horizontal = await shell.executeJavaScript('(()=>{const [a,b]=document.querySelectorAll("[data-drag-handle]");return b.offsetLeft>a.offsetLeft || b.getBoundingClientRect().x>a.getBoundingClientRect().x})()');
    await key(horizontal ? 'Right' : 'Down');
    await key('Space');
    await waitFor(async () => await first() === second, 'changed order');
    await waitFor(() => themeStorage.read('test-desktop').values['widgets.order']?.[0] === second, 'saved order');
    await shell.executeJavaScript('window.toggle(false)');
    await returned();
    await shell.executeJavaScript('window.toggle(true)');
    await waitFor(async () => await first() === second && manager.entries.get(entry).clip.children.length === 3, 'restored order');
    manager.updateAppearanceState(owner, entry, { ...state, widgets: [] });
    await returned();
    assert.equal(manager.entries.get(entry).clip.children.length, 1);
    // The picker remains usable when no live instance is shown.
    await click('document.querySelector("[data-widget-picker] [aria-expanded]")');
    await waitFor(() => shell.executeJavaScript('!!document.querySelector("[data-widget-picker] input")'), 'searchable catalog');
    await delay(240);
    await click('document.querySelector("[data-widget-picker] input")');
    await shell.insertText(state.widgetLibrary.projects.find(p => p.id === 'smart-home').name);
    await waitFor(() => shell.executeJavaScript('document.querySelectorAll("[role=option]").length===1'), 'filtered catalog');
    await click('document.querySelector("[role=option][value=smart-home]")');
    await waitFor(() => shell.executeJavaScript('!document.querySelector("[role=listbox]")'), 'closed picker');
    await waitFor(() => shell.executeJavaScript('!(' + button(state.widgetLibrary.labels.add) + ')'), 'draft only');
    await click(button(state.widgetLibrary.labels.preview));
    await until('!!document.querySelector("dialog")');
    place(false);
    await until('[...document.querySelectorAll("dialog button")].some(b=>b.textContent==="Применить"&&!b.disabled)');
    assert.equal((await catalog()).length, 2, 'preview does not publish');
    await see('[...document.querySelectorAll("dialog button")].find(b=>b.textContent==="Применить").click()');
    await until('!document.querySelector("dialog") && window.widgetCatalog.length===3');
    const fresh = (await catalog()).find(w => w.projectId === 'smart-home');
    assert(fresh, 'applied widget available to the theme');
    manager.updateAppearanceState(owner, entry, { ...state, widgets:[fresh], widgetLibrary:await see('window.widgetLibrary') });
    place(true);
    await waitFor(() => view()?.getVisible(), 'new instance appears in theme');
    await waitFor(() => view().children[0].webContents.executeJavaScript(root.replace(instance.id, fresh.id) + '?.shadowRoot?.querySelector("b")?.textContent==="Fresh"'), 'live draft after apply');
    assert.deepEqual(await see('window.resizeErrors'), []);
    console.log('PASS real widget picker: installed version with pending update, blocked script, draft selection, preview, explicit apply and live placement');
    console.log('PASS live widgets in an applied shell, same DOM, input and storage, resize, duplicate, overlay, keyboard reorder, saved order and removal');
  } finally {
    manager.destroy();
    win.hide();
    win.setIgnoreMouseEvents(false);
    win.setOpacity(1);
  }
};
