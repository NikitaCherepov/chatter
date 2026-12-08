import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
const repo = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-inspection-electron-'));
const { createServer, loadConfigFromFile } = require('vite');
const config = await loadConfigFromFile({ command: 'serve', mode: 'development' }, path.join(repo, 'vite.config.ts'));
const html = '<html><body><div id="root"></div><script type="module" src="/@fs/' + repo.replaceAll('\\', '/') + '/tests/fixtures/widget-inspection.tsx"></script></body></html>';
const fixture = { name: 'widget-inspection-fixture', enforce: 'pre', transform(_code: string, id: string) {
  if (id.replaceAll('\\', '/').endsWith('/src/renderer/lib/auth.tsx')) return 'export const useAuth=()=>({user:{id:101},initialized:true});';
}, configureServer(server: any) { server.middlewares.use(async (req: any, res: any, next: any) => {
  if (req.url !== '/qa.html') return next();
  res.setHeader('Content-Type', 'text/html'); res.end(await server.transformIndexHtml('/qa.html', html));
}); } };
const server = await createServer({ ...config.config, configFile: false, root: path.join(repo, 'src/renderer'),
  plugins: [fixture, ...config.config.plugins], server: { host: '127.0.0.1', port: 0, fs: { allow: [repo] } } });
try {
  await server.listen();
  const { port } = server.httpServer.address();
  fs.writeFileSync(path.join(directory, 'preload.cjs'), `
    const {contextBridge,ipcRenderer}=require('electron');
    const on=(channel,fn)=>{const f=(_e,value)=>fn(value);ipcRenderer.on(channel,f);return()=>ipcRenderer.removeListener(channel,f)};
    contextBridge.exposeInMainWorld('electronAPI',{
      platform:'win32',localWidgets:p=>ipcRenderer.invoke('widgets:manage',p),
      prepareEmbeddedWidget:p=>ipcRenderer.invoke('widgets:prepare-dom',p),
      embeddedWidgetStorage:(t,p)=>ipcRenderer.invoke('widgets:dom-storage',t,p),
      releaseEmbeddedWidget:t=>ipcRenderer.invoke('widgets:release-dom',t),
      capturePageRegion:b=>ipcRenderer.invoke('window:capture-page-region',b),
      onWidgetsChanged:fn=>on('widgets:changed',fn),onEmbeddedWidgetStorage:fn=>on('widgets:storage-changed',fn),
      onEmbeddedWidgetVisibility:fn=>on('widgets:visibility',fn),
    });
  `);
  fs.writeFileSync(path.join(directory, 'main.cjs'), `
    const {app,BrowserWindow,ipcMain,protocol,nativeImage}=require('electron');
    const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
    const repo=${JSON.stringify(repo)},req=require('node:module').createRequire(repo+'/package.json');req('tsx/cjs');
    const ts=req('typescript'),{WidgetStore,widgetStorageId}=req(repo+'/src/main/widgets.ts');
    const {ThemeStorage}=req(repo+'/src/main/theme-storage.ts');
    const {EmbeddedWidgets,EMBEDDED_WIDGET_SCHEME}=req(repo+'/src/main/embedded-widgets.ts');
    app.setPath('userData',path.join(__dirname,'profile'));
    protocol.registerSchemesAsPrivileged([{scheme:EMBEDDED_WIDGET_SCHEME,privileges:{secure:true,standard:true,corsEnabled:true,supportFetchAPI:true}}]);
    const store=new WidgetStore(__dirname+'/projects',__dirname+'/state'),themeStorage=new ThemeStorage(__dirname+'/storage');
    const embeddedWidgets=new EmbeddedWidgets(themeStorage,()=>null);
    const file=__dirname+'/projects/.drafts/clock/App.tsx';
    const source=label=>"import React from 'react';import {useWidget,useThemeStorage} from '@chatter/ui';export default function App(){const [n,,meta]=useThemeStorage('counter',7);const l=useWidget()?.layout??{width:0,height:0};return <section style={{height:'100%',background:'var(--bg-secondary)'}}><b>"+label+"</b><span data-counter>{meta.ready?n:'loading'}</span><span data-size>{l.width}x{l.height}</span></section>}";
    fs.writeFileSync(file,source('Installed'));
    const delay=ms=>new Promise(r=>setTimeout(r,ms));
    async function run(){
      await app.whenReady();protocol.handle(EMBEDDED_WIDGET_SCHEME,r=>embeddedWidgets.response(r.url));
      const win=new BrowserWindow({width:1100,height:850,show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true}});
      const dependencies={ipcMain,assertTrustedIpcSender:()=>{},assertWidgetRuntimeSender:()=>{},widgetStore:()=>store,nativeWidgetScope:null,
        refreshNativeWidgetWindows:()=>{},nativeWidgets:{owns:()=>false},themeStorage,ThemeStorage,app,fs,path,widgetStorageId,embeddedWidgets};
      // Run the production preview preparation/storage and manage handlers.
      const main=fs.readFileSync(repo+'/src/main/main.ts','utf8');
      const a=main.indexOf("ipcMain.handle('widgets:manage'"),b=main.indexOf('const widgetPreviewStores');
      const handlers=main.slice(b,main.indexOf("ipcMain.handle('widgets:native-command'",b))+'\\n'+main.slice(a,main.indexOf('\\n});',a)+4);
      new Function(...Object.keys(dependencies),ts.transpileModule(handlers,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(dependencies));
      ipcMain.handle('widgets:dom-storage',(e,t,p)=>embeddedWidgets.storageRequest(e.sender,t,p));
      ipcMain.handle('widgets:release-dom',(e,t)=>embeddedWidgets.release(e.sender,t));
      ipcMain.handle('window:capture-page-region',async(e,b)=>({dataUrl:(await e.sender.capturePage(b)).toDataURL()}));
      const see=code=>win.webContents.executeJavaScript(code);
      const until=async(code)=>{for(let i=0;i<100;i++){if(await see(code))return;await delay(100);}throw Error('Timed out: '+code)};
      await win.loadURL('http://127.0.0.1:${port}/qa.html');await until('!!window.qa');
      const scope=await see('window.qa.scope'),instance=store.manage(scope,{action:'install',projectId:'clock'}).instances[0];
      themeStorage.request(store.storageId(scope,instance.id),{operation:'set',key:'counter',value:9});
      fs.writeFileSync(file,source('Draft'));
      const close=store.watch(()=>win.webContents.send('widgets:changed'));
      win.showInactive();
      const captures=await see('window.qa.capture().then(r=>r.captures)');
      assert.deepEqual(captures.map(s=>[s.preset,s.width,s.height]),[['mini',96,72],['strip',280,48],['compact',180,120],['full',320,240]]);
      for(const capture of captures)assert.deepEqual(nativeImage.createFromBuffer(Buffer.from(capture.screenshot_base64,'base64')).getSize(),{width:capture.width,height:capture.height});
      assert.equal(themeStorage.read(store.storageId(scope,instance.id)).values.counter,9);
      assert(store.load(scope).profiles[0].shell.files['App.tsx'].includes('Installed'));
      await until('!document.querySelector("dialog")');
      await see('window.qa.open()');await until('!!document.querySelector("dialog")');
      assert.equal(await see('window.qa.capture().then(()=>"bad",e=>e.message)'),'widget_preview_busy');
      await see('window.qa.close()');await until('!document.querySelector("dialog")');
      await see('window.qa.abort=new AbortController();window.qa.pending=window.qa.capture("all",window.qa.abort.signal).then(()=>"bad",e=>e.message);void 0');
      await until('!!document.querySelector("dialog")');await see('window.qa.abort.abort()');
      assert.equal(await see('window.qa.pending'),'widget_capture_cancelled');
      await until('!document.querySelector("dialog")');
      fs.writeFileSync(file,"export default function App(){throw Error('capture runtime failure')}");
      assert.match(await see('window.qa.capture("full").then(()=>"bad",e=>e.message)'),/capture runtime failure/);
      await until('!document.querySelector("dialog")');
      const {readLocalImage}=req(repo+'/src/main/local-image.ts');
      const imagePath=path.join(__dirname,'local.png');fs.writeFileSync(imagePath,Buffer.from(captures[3].screenshot_base64,'base64'));
      assert.equal((await readLocalImage(imagePath)).mime_type,'image/png');
      await assert.rejects(()=>readLocalImage('relative.png'),/absolute_image_path_required/);
      fs.writeFileSync(imagePath,'not an image');await assert.rejects(()=>readLocalImage(imagePath),/unsupported_image_format/);
      console.log('PASS Electron widget capture: four real PNGs, shared preview/storage, no apply, busy/cancel/runtime failure, local raster reader');
      close();win.destroy();
    }
    run().then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});
  `);
  const result = await new Promise<{ code: number | null; log: string }>((resolve, reject) => {
    const child = spawn(require('electron'), [path.join(directory, 'main.cjs')], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } });
    let log = '';
    child.stdout.on('data', data => { log += data; }); child.stderr.on('data', data => { log += data; });
    const timeout = setTimeout(() => { child.kill(); }, 55000);
    child.once('error', reject); child.once('close', code => { clearTimeout(timeout); resolve({ code, log }); });
  });
  assert.equal(result.code, 0, result.log); console.log(result.log.split('\n').filter(line => line.startsWith('PASS')).join('\n'));
} finally {
  await server.close(); fs.rmSync(directory, { recursive: true, force: true });
}
