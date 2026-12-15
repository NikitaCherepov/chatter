import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-browser-startup-'));
require('../node_modules/esbuild').buildSync({
  stdin: { contents: "export { ChatterBrowser } from './browser'; export { BrowserTabs } from './browser-tabs';", resolveDir: fileURLToPath(new URL('../src/main/', import.meta.url)) },
  outfile: path.join(dir, 'browser.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
});
fs.writeFileSync(path.join(dir, 'main.cjs'), String.raw`
const {app,BrowserWindow}=require('electron');
const http=require('node:http'),assert=require('node:assert/strict');
const {ChatterBrowser,BrowserTabs}=require('./browser.cjs');
app.commandLine.appendSwitch('disable-gpu');
app.setPath('userData',__dirname);
let host,server;const browsers=[],requests=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){
 const deadline=Date.now()+8000;
 while(!await test()){if(Date.now()>deadline)throw Error('browser startup/navigation timed out');await sleep(25)}
}
(async()=>{
 await app.whenReady();
 server=http.createServer((req,res)=>{requests.push({url:req.url,ua:req.headers['user-agent']});res.setHeader('Content-Type','text/html');res.end('<title>Startup OK</title><h1>Local browser works</h1>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port;
 host=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
 await host.loadURL('data:text/html,Host');
 // Fresh native view, full real constructor, profile initialization and panel opening.
 const browser=new ChatterBrowser(host,{homeUrl:base+'/home',partition:'startup-visible-'+Date.now()});browsers.push(browser);
 browser.setVisible(true,{x:0,y:0,width:800,height:600},'test');
 await until(()=>browser.getState().title==='Startup OK'&&!browser.getState().isLoading);
 assert.equal(browser.getState().url,base+'/home');
 assert.equal(await browser.view.webContents.executeJavaScript('document.querySelector("h1").textContent'),'Local browser works');
 await browser.control({action:'open',url:base+'/second'});
 await until(()=>browser.getState().url===base+'/second'&&!browser.getState().isLoading);
 // Background tools start with about:blank and navigate explicitly.
 const hidden=new ChatterBrowser(host,{homeUrl:'about:blank',partition:'startup-background-'+Date.now(),backgroundSize:{width:800,height:600}});browsers.push(hidden);
 await hidden.control({action:'open',url:base+'/background'});
 await until(()=>hidden.getState().title==='Startup OK'&&!hidden.getState().isLoading);
 assert.equal(hidden.getState().url,base+'/background');
 assert.ok(requests.some(r=>r.url==='/home'),'home navigation must start');
 assert.ok(requests.some(r=>r.url==='/background'),'background navigation must start');
 for(const req of requests)assert.ok(!/Electron|chatter/i.test(req.ua),'remote requests keep the cleaned browser profile');
 const updates=[];
 const tabs=new BrowserTabs(host,{homeUrl:base+'/first',partition:'tabs-'+Date.now(),onStateChange:s=>updates.push(s)});
 browsers.push(tabs);
 const first=tabs.active.id;
 tabs.active.setVisible(true,{x:10,y:15,width:650,height:410},'panel');
 await until(()=>tabs.getState().title==='Startup OK');
 await tabs.control({action:'open',url:base+'/other'});
 const initial=tabs.active.view.webContents;
 const second=(await tabs.control({action:'new_tab',url:base+'/two'})).tab_id;
 await until(()=>!tabs.getState().isLoading);
 assert.equal(tabs.getState().canGoBack,false);
 assert.equal(tabs.getState().tabs.length,2);
 assert.equal(tabs.getState().activeTabId,second);
 assert.deepEqual(tabs.active.view.getBounds(),{x:10,y:15,width:650,height:410});
 await initial.executeJavaScript('document.title="Background";document.querySelector("h1").textContent="Retained"');
 await until(()=>updates.at(-1)?.tabs[0].title==='Background');
 assert.equal(updates.at(-1).url,base+'/two');
 await assert.rejects(tabs.control({action:'press_key',key:'Enter',tab_id:first}),/active_tab_changed/);
 await tabs.control({action:'switch_tab',tab_id:first});
 assert.equal(tabs.getState().canGoBack,true);
 assert.match((await tabs.control({action:'read',tab_id:first})).text,/Retained/);
 await tabs.control({action:'back'});
 await until(()=>tabs.getState().url===base+'/first');
 await tabs.control({action:'close_tab',tab_id:second});
 assert.equal(tabs.getState().activeTabId,first);
 await assert.rejects(tabs.control({action:'switch_tab',tab_id:second}),/tab_not_found/);
 await tabs.control({action:'close_tab',tab_id:first});
 const state=await tabs.control({action:'list_tabs'});
 assert.equal(state.tabs.length,1);
 assert.notEqual(state.activeTabId,first);
 assert.equal(state.url,'');
 await until(()=>initial.isDestroyed());
 await tabs.control({action:'open',url:base+'/before-popup'});
 await tabs.active.view.webContents.executeJavaScript('void window.open("/popup", "_blank")');
 await until(()=>tabs.getState().tabs.length===2 && tabs.getState().url===base+'/popup');
 assert.equal(tabs.getState().tabs[0].url,base+'/before-popup');
 await tabs.control({action:'close_tab',tab_id:tabs.active.id});
 assert.equal(tabs.getState().url,base+'/before-popup');
 console.log('PASS: independent live browser tabs, background updates, guarded input, history, close and last-tab replacement');
 const user=tabs.active.id, agent={key:'a',callId:'1',chatId:10}, peer={key:'b',callId:'2',chatId:10};
 const a=await tabs.control({action:'new_tab',url:base+'/a',agent,background:true,viewport:{width:390,height:844}});
 const b=await tabs.control({action:'open',url:base+'/b',agent:peer});
 assert.equal(tabs.active.id,user);
 assert.notEqual(a.tab_id,b.tab_id);
 await until(()=>!tabs.getState().tabs.find(p=>p.id===a.tab_id).isLoading);
 const wc=tabs.pages.get(a.tab_id).view.webContents;
 await wc.executeJavaScript('document.onclick=e=>window.point=[e.clientX,e.clientY];void 0');
 const bgScreenshot=await tabs.control({action:'screenshot',agent});
 assert.equal(bgScreenshot.viewport_width,390);
 assert.equal(bgScreenshot.viewport_height,844);
 await tabs.control({action:'click_coordinates',agent,snapshot_id:bgScreenshot.snapshot_id,x:0.5,y:0.5});
 await until(()=>wc.executeJavaScript('window.point && Math.abs(point[0]-195)<3 && Math.abs(point[1]-422)<3'));
 assert.equal(tabs.active.id,user);
 await assert.rejects(tabs.control({action:'switch_tab',tab_id:a.tab_id,agent:peer}),/busy/);
 await tabs.control({action:'switch_tab',tab_id:a.tab_id});
 assert.equal(tabs.active.view.webContents,wc);
 await until(()=>wc.executeJavaScript('innerWidth===390 && innerHeight===844'));
 await wc.executeJavaScript('window.retained=42');
 const retry=await tabs.control({action:'new_tab',url:base+'/a',agent,background:true,viewport:{width:390,height:844}});
 assert.equal(retry.tab_id,a.tab_id);
 assert.equal(retry.reused,true);
 assert.equal(retry.tabs.find(t=>t.id===a.tab_id).owned,true);
 assert.equal(retry.tabs.find(t=>t.id===b.tab_id).owned,false);
 tabs.present(a.tab_id,'activity',true,{x:10,y:15,width:310,height:270});
 assert.equal(tabs.active.id,user);
 await assert.rejects(tabs.control({action:'switch_tab',tab_id:a.tab_id}),/displayed/);
 assert.equal((await tabs.control({action:'list_tabs',agent:peer})).activeTabId,b.tab_id);
 assert.match((await tabs.control({action:'read',agent})).text,/Local browser works/);
 assert.deepEqual(await wc.executeJavaScript('[innerWidth,innerHeight,retained]'),[390,844,42]);
 await wc.executeJavaScript('document.body.innerHTML="<button style=position:fixed;left:160px;top:380px;width:70px;height:80px>Click</button>";document.querySelector("button").onclick=()=>window.clicked=true;void 0');
 const small=await tabs.control({action:'screenshot',agent});
 assert.equal(small.viewport_width,390);
 assert.equal(small.viewport_height,844);
 await tabs.control({action:'click_coordinates',agent,snapshot_id:small.snapshot_id,x:0.5,y:0.5});
 await until(()=>wc.executeJavaScript('window.clicked'));
 const popup=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
 const page=tabs.pages.get(a.tab_id);
 tabs.present(a.tab_id,'activity',true,{x:0,y:0,width:580,height:450},false,popup);
 assert.ok(popup.contentView.children.includes(page.view));
 assert.ok(!host.contentView.children.includes(page.view));
 tabs.releaseHost(popup);
 popup.destroy();
 assert.ok(host.contentView.children.includes(page.view));
 assert.equal(await wc.executeJavaScript('retained'),42);
 tabs.present(a.tab_id,'activity',false,undefined,true);
 const independent=await tabs.control({action:'new_tab',url:base+'/a',agent:peer});
 assert.notEqual(independent.tab_id,a.tab_id);
 await tabs.control({action:'close_tab',tab_id:independent.tab_id,agent:peer});
 tabs.release('a');
 const next={key:'next',callId:'3',chatId:10};
 assert.equal((await tabs.control({action:'open',url:base+'/a',agent:next})).tab_id,a.tab_id);
 assert.equal(await wc.executeJavaScript('retained'),42);
 const otherSize=await tabs.control({action:'new_tab',url:base+'/a',agent:next,viewport:{width:800,height:600}});
 assert.notEqual(otherSize.tab_id,a.tab_id);
 tabs.release('next');
 await tabs.control({action:'switch_tab',tab_id:a.tab_id,agent:peer});
 assert.equal((await tabs.control({action:'list_tabs',agent:peer})).activeTabId,a.tab_id);
 tabs.present(a.tab_id,'workspace',true,{x:10,y:15,width:310,height:270});
 tabs.resetWorkspace();
 assert.ok(tabs.getState().tabs.every(tab=>!tab.displayedIn&&!tab.agent));
 console.log('PASS: parallel agents, fixed viewport, exclusive presentation and release');
 console.log('PASS: fresh WebContentsView startup, visible panel state, loaded document, subsequent and background navigation');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
 for(const browser of browsers)browser.destroy();
 host?.destroy();
 if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
 app.exit(process.exitCode||0);
});
`);
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
try {
  const child = spawn(require('electron'), [path.join(dir, 'main.cjs')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
  const code = await new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('Electron startup test timed out ' + output)); }, 35_000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', value => { clearTimeout(timer); resolve(value); });
  });
  process.stdout.write(output); assert.equal(code, 0);
} finally {
  const target = path.resolve(dir);
  assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
  assert.ok(path.basename(target).startsWith('chatter-browser-startup-'));
  fs.rmSync(target, { recursive: true, force: true });
}
