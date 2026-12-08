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
  if (req.url?.split('?')[0] !== '/qa.html') return next();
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
      cancelWidgetCapture:id=>ipcRenderer.invoke('widgets:capture-cancel',id),
      widgetCaptureReply:p=>ipcRenderer.invoke('widgets:capture-reply',p),
      onWidgetCaptureWorkspace:fn=>on('widgets:capture-workspace',fn),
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
    if(process.env.WIDGET_CAPTURE_SCALE)app.commandLine.appendSwitch('force-device-scale-factor',process.env.WIDGET_CAPTURE_SCALE);
    app.setPath('userData',path.join(__dirname,'profile'));
    protocol.registerSchemesAsPrivileged([{scheme:EMBEDDED_WIDGET_SCHEME,privileges:{secure:true,standard:true,corsEnabled:true,supportFetchAPI:true}}]);
    const store=new WidgetStore(__dirname+'/projects',__dirname+'/state'),themeStorage=new ThemeStorage(__dirname+'/storage');
    const embeddedWidgets=new EmbeddedWidgets(themeStorage,()=>null);
    const {WidgetCaptures,widgetCaptureWindowOptions}=req(repo+'/src/main/widget-capture.ts');
    fs.writeFileSync(path.join(__dirname,'capture-preload.cjs'),ts.transpileModule(fs.readFileSync(repo+'/src/main/widget-capture-preload.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText);
    const captureWindows=[];let productionEntry=false;
    const widgetCaptures=new WidgetCaptures({embedded:embeddedWidgets,storage:themeStorage,store:()=>store,
      create:(width,height)=>{const w=new BrowserWindow(widgetCaptureWindowOptions(width,height,path.join(__dirname,'capture-preload.cjs')));w.on('show',()=>assert.fail('capture instance must remain invisible'));captureWindows.push(w);return w},
      load:w=>productionEntry?w.loadFile(path.join(repo,'dist/renderer/index.html'),{query:{widgetCapture:'1'}}):w.loadURL('http://127.0.0.1:${port}/qa.html?widgetCapture=1'),
    });
    const file=__dirname+'/projects/.drafts/clock/App.tsx';
    const source=label=>"import React from 'react';import {useWidget,useThemeStorage,useToolResource} from '@chatter/ui';export default function App(){const [n,,meta]=useThemeStorage('counter',7);const r=useToolResource('get_smart_devices');const l=useWidget()?.layout??{width:0,height:0};return <section style={{position:'relative',width:'100%',height:'100%',minWidth:0,minHeight:0,overflow:'hidden',background:'var(--bg-secondary)'}}><b>"+label+"</b><span data-counter>{meta.ready?n:'loading'}</span><span data-resource>{r.data?.sample}</span><span data-size>{l.width}x{l.height}</span>{[['left','top','#00ffff'],['right','top','#ff00ff'],['left','bottom','#ffff00'],['right','bottom','#00ff00']].map(([x,y,c])=><i key={c} style={{position:'absolute',[x]:0,[y]:0,width:12,height:12,background:c}}/>)}</section>}";
    fs.writeFileSync(file,source('Installed'));
    const delay=ms=>new Promise(r=>setTimeout(r,ms));
    async function run(){
      await app.whenReady();protocol.handle(EMBEDDED_WIDGET_SCHEME,r=>embeddedWidgets.response(r.url));
      const win=new BrowserWindow({width:1100,height:850,show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,backgroundThrottling:false}});
      const dependencies={widgetCaptures,isTrustedRendererUrl:()=>true,ipcMain,assertTrustedIpcSender:()=>{},assertWidgetRuntimeSender:()=>{},widgetStore:()=>store,nativeWidgetScope:null,
        refreshNativeWidgetWindows:()=>{},nativeWidgets:{owns:()=>false},themeStorage,ThemeStorage,app,fs,path,widgetStorageId,embeddedWidgets};
      // Run the production preview preparation/storage and manage handlers.
      const main=fs.readFileSync(repo+'/src/main/main.ts','utf8');
      const a=main.indexOf("ipcMain.handle('widgets:manage'"),b=main.indexOf('const widgetPreviewStores');
      const handlers=main.slice(b,main.indexOf("ipcMain.handle('widgets:native-command'",b))+'\\n'+main.slice(a,main.indexOf('\\n});',a)+4);
      const c=main.indexOf('function assertWidgetCaptureSender');
      const captureHandlers=main.slice(c,main.indexOf('const nativeWidgetLayout',c));
      new Function(...Object.keys(dependencies),ts.transpileModule(handlers+'\\n'+captureHandlers,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(dependencies));
      ipcMain.handle('widgets:dom-storage',(e,t,p)=>embeddedWidgets.storageRequest(e.sender,t,p));
      ipcMain.handle('widgets:release-dom',(e,t)=>embeddedWidgets.release(e.sender,t));

      const see=code=>win.webContents.executeJavaScript(code);
      const until=async(code)=>{for(let i=0;i<100;i++){if(await see(code))return;await delay(100);}throw Error('Timed out: '+code)};
      await win.loadURL('http://127.0.0.1:${port}/qa.html');await until('!!window.qa');
      const scope=await see('window.qa.scope'),instance=store.manage(scope,{action:'install',projectId:'clock'}).instances[0];
      themeStorage.request(store.storageId(scope,instance.id),{operation:'set',key:'counter',value:9});
      fs.writeFileSync(file,source('Draft'));
      const close=store.watch(()=>win.webContents.send('widgets:changed'));

      await see('window.qa.open()');await until('!!document.querySelector("dialog")');
      const sample=(image,x,y)=>{const b=image.toBitmap();const i=(y*image.getSize().width+x)*4;return [...b.subarray(i,i+3)]};
      let captures;
      for(const zoom of [.8,1,1.25,1.5]){
        win.webContents.setZoomFactor(zoom);await delay(100);
        captures=await see('window.qa.capture().then(r=>r.captures)');
        assert.deepEqual(captures.map(s=>[s.preset,s.width,s.height]),[['mini',96,72],['strip',280,48],['compact',180,120],['full',320,240]]);
        for(const c of captures){
          const image=nativeImage.createFromBuffer(Buffer.from(c.screenshot_base64,'base64'));
          if(process.env.WIDGET_CAPTURE_ARTIFACT_DIR)fs.writeFileSync(path.join(process.env.WIDGET_CAPTURE_ARTIFACT_DIR,zoom+'-'+c.preset+'.png'),image.toPNG());
          assert.deepEqual(image.getSize(),{width:c.width,height:c.height});
          assert.deepEqual(sample(image,6,6),[255,255,0],'top-left marker: no chat pixels');
          assert.deepEqual(sample(image,c.width-6,6),[255,0,255],'top-right marker');
          assert.deepEqual(sample(image,6,c.height-6),[0,255,255],'bottom-left marker');
          assert.deepEqual(sample(image,c.width-6,c.height-6),[0,255,0],'bottom-right marker: nothing clipped');
        }
        assert(Math.abs(win.webContents.getZoomFactor()-zoom)<.001,'main window zoom must stay unchanged');
        assert(await see('!!document.querySelector("dialog")'),'manual preview remains open');
        assert(captureWindows.every(w=>w.isDestroyed()),'capture instance cleaned up');
      }
      if(fs.existsSync(path.join(repo,'dist/renderer/index.html'))){
        productionEntry=true;
        const compiled=await see('window.qa.capture("full").then(r=>r.captures[0])');
        const image=nativeImage.createFromBuffer(Buffer.from(compiled.screenshot_base64,'base64'));
        assert.deepEqual(image.getSize(),{width:320,height:240});
        assert.deepEqual(sample(image,6,6),[255,255,0],'production bootstrap/SDK top-left');
        assert.deepEqual(sample(image,314,234),[0,255,0],'production viewport bottom-right');
        productionEntry=false;
        console.log('PASS production renderer entry: separate widget instance, real compiled SDK and full viewport');
      }
      assert((await see('window.qa.calls')).some(request=>request.method==='service'&&request.operation==='get_smart_devices'),'real SDK requests reach existing owner controller');
      assert.equal(themeStorage.read(store.storageId(scope,instance.id)).values.counter,9);
      assert(store.load(scope).profiles[0].shell.files['App.tsx'].includes('Installed'));
      await see('window.qa.close()');await until('!document.querySelector("dialog")');
      const before=captureWindows.length;
      await see('window.qa.abort=new AbortController();window.qa.pending=window.qa.capture("all",window.qa.abort.signal).then(()=>"bad",e=>e.message);void 0');
      for(let i=0;i<100&&captureWindows.length===before;i++)await delay(20);
      await see('window.qa.abort.abort()');
      assert.match(await see('window.qa.pending'),/widget_capture_cancelled/);
      assert.equal(await see('!!document.querySelector("dialog")'),false,'capture never opens a modal');
      fs.writeFileSync(file,"export default function App(){throw Error('capture runtime failure')}");
      assert.match(await see('window.qa.capture("full").then(()=>"bad",e=>e.message)'),/capture runtime failure/);
      assert(captureWindows.every(w=>w.isDestroyed()));
      const {readLocalImage}=req(repo+'/src/main/local-image.ts');
      const imagePath=path.join(__dirname,'local.png');fs.writeFileSync(imagePath,Buffer.from(captures[3].screenshot_base64,'base64'));
      assert.equal((await readLocalImage(imagePath)).mime_type,'image/png');
      await assert.rejects(()=>readLocalImage('relative.png'),/absolute_image_path_required/);
      fs.writeFileSync(imagePath,'not an image');await assert.rejects(()=>readLocalImage(imagePath),/unsupported_image_format/);
      console.log('PASS Electron isolated widget capture: all four corner pixels at 80/100/125/150% owner zoom, no modal interference, SDK requests, no apply, cancellation and cleanup');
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
