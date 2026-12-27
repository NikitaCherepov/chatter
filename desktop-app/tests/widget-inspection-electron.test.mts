import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { Script } from 'node:vm';

const require = createRequire(import.meta.url);
const repo = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-inspection-electron-'));
const { createServer, loadConfigFromFile } = await import('vite');
const config = await loadConfigFromFile({ command: 'serve', mode: 'development' }, path.join(repo, 'vite.config.mts'));
const html = '<html><body><div id="root"></div><script type="module" src="/@fs/' + repo.replaceAll('\\', '/') + '/tests/fixtures/widget-inspection.tsx"></script></body></html>';
const fixture = { name: 'widget-inspection-fixture', enforce: 'pre', transform(_code: string, id: string) {
  if (id.replaceAll('\\', '/').endsWith('/src/renderer/lib/auth.tsx')) return 'export const useAuth=()=>({user:{id:101},initialized:true});';
}, configureServer(server: any) { server.middlewares.use(async (req: any, res: any, next: any) => {
  if (req.url?.split('?')[0] !== '/qa.html') return next();
  res.setHeader('Content-Type', 'text/html'); res.end(await server.transformIndexHtml('/qa.html', html));
}); } };
const server = await createServer({ ...config.config, configFile: false, root: path.join(repo, 'src/renderer'),
  cacheDir: path.join(directory, 'vite-cache'),
  plugins: [fixture, ...config.config.plugins], server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [repo, directory] } } });
try {
  await server.listen();
  const { port } = server.httpServer.address();
  fs.writeFileSync(path.join(directory, 'main.cjs'), `
    const {app,BrowserWindow,ipcMain,protocol,nativeImage,MessageChannelMain}=require('electron');
    const {randomUUID}=require('node:crypto');
    process.on('uncaughtException',error=>{console.error(error);app.exit(1)});
    app.on('web-contents-created',(_e,c)=>c.on('console-message',({level,message})=>{
      if(level==='error')console.error(c.id,message);
    }));
    const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
    const repo=${JSON.stringify(repo)},req=require('node:module').createRequire(repo+'/package.json');req('tsx/cjs');
    const ts=req('typescript'),{WidgetStore,widgetStorageId}=req(repo+'/src/main/widgets.ts');
    const {ThemeStorage}=req(repo+'/src/main/theme-storage.ts');
    const {EmbeddedWidgets,EMBEDDED_WIDGET_SCHEME}=req(repo+'/src/main/embedded-widgets.ts');
    if(process.env.WIDGET_CAPTURE_SCALE)app.commandLine.appendSwitch('force-device-scale-factor',process.env.WIDGET_CAPTURE_SCALE);
    app.commandLine.appendSwitch('disable-renderer-backgrounding');
    app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
    app.setPath('userData',path.join(__dirname,'profile'));
    const {INTERACTIVE_SCHEME}=req(repo+'/dist/main/interactive-document.js');
    const {EFFECT_SCHEME,effectDocument}=req(repo+'/dist/main/native-effect-frame.js');
    const {compileEffect}=req(repo+'/src/main/native-effect-frame.ts');
    protocol.registerSchemesAsPrivileged([EMBEDDED_WIDGET_SCHEME, INTERACTIVE_SCHEME, EFFECT_SCHEME].map(scheme=>({scheme,privileges:{secure:true,standard:true,corsEnabled:true,supportFetchAPI:true}})));
    const store=new WidgetStore(__dirname+'/projects',__dirname+'/state'),themeStorage=new ThemeStorage(__dirname+'/storage');
    const embeddedWidgets=new EmbeddedWidgets(themeStorage,()=>null);
    // The effect frame reads its isolated SDK bundle relative to dist/main.
    const {WidgetCaptures,widgetCaptureWindowOptions}=req(repo+'/dist/main/widget-capture.js');
    fs.writeFileSync(path.join(__dirname,'preload.cjs'),ts.transpileModule(fs.readFileSync(repo+'/src/main/preload.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText);
    fs.writeFileSync(path.join(__dirname,'capture-preload.cjs'),ts.transpileModule(fs.readFileSync(repo+'/src/main/widget-capture-preload.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText);
    const captureWindows=[];let productionEntry=false;
    const widgetCaptures=new WidgetCaptures({embedded:embeddedWidgets,storage:themeStorage,store:()=>store,
      create:(width,height)=>{const w=new BrowserWindow(widgetCaptureWindowOptions(width,height,path.join(__dirname,'capture-preload.cjs')));w.on('show',()=>assert.fail('capture instance must remain invisible'));captureWindows.push(w);return w},
      load:w=>productionEntry?w.loadFile(path.join(repo,'dist/renderer/index.html'),{query:{widgetCapture:'1'}}):w.loadURL('http://127.0.0.1:${port}/qa.html?widgetCapture=1'),
    });
    const file=__dirname+'/projects/.drafts/clock/App.tsx';
    const source=label=>"import React from 'react';import {defineWidget,useWidget,useThemeStorage,useToolResource} from '@chatter/ui';export default defineWidget({controller(){const r=useToolResource('get_smart_devices',{}, {scope:'account'});const [count,set]=React.useState(0);const [n,,meta]=useThemeStorage('counter',7);return {count,sample:r.data?.sample,stored:meta.ready?n:'loading',increment(){set(x=>x+1)}}},view({count,stored,increment,sample}){const [local,setLocal]=React.useState(0);const [vp,setVp]=React.useState(window.innerHeight);React.useEffect(()=>{const resized=()=>setVp(window.innerHeight);window.addEventListener('resize',resized);return()=>window.removeEventListener('resize',resized)},[]);const l=useWidget()?.layout??{width:0,height:0};return <section style={{position:'relative',width:'100%',height:'100%',minWidth:0,minHeight:0,overflow:'hidden',background:'var(--bg-secondary)'}}><b>"+label+"</b><button data-local={local} onClick={()=>{setLocal(local+1);increment()}}>{count}</button><span data-counter>{stored}</span><span data-resource>{sample}</span><span data-viewport>{vp}</span><span data-size>{l.width}x{l.height}</span>{[['left','top','#00ffff'],['right','top','#ff00ff'],['left','bottom','#ffff00'],['right','bottom','#00ff00']].map(([x,y,c])=><i key={c} style={{position:'absolute',[x]:0,[y]:0,width:12,height:12,background:c}}/>)}</section>}})";
    fs.writeFileSync(file,source('Installed'));
    const delay=ms=>new Promise(r=>setTimeout(r,ms));
    async function run(){
      await app.whenReady();protocol.handle(EMBEDDED_WIDGET_SCHEME,r=>embeddedWidgets.response(r.url));
      protocol.handle(EFFECT_SCHEME,r=>effectDocument(r.url));
      ipcMain.on('get-app-version',event=>{event.returnValue=app.getVersion()});
      ipcMain.handle('renderer:recovery-state',()=>({safeMode:false,reason:null,recoveredAt:null}));
      ipcMain.handle('themes:manage',(_event,payload)=>{
        assert.equal(payload.action,'compile-effect');
        return compileEffect(payload.source,payload.files,payload.widget);
      });
      const win=new BrowserWindow({width:1100,height:850,show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,backgroundThrottling:false}});
      fs.writeFileSync(path.join(__dirname,'native-preload.cjs'),ts.transpileModule(fs.readFileSync(repo+'/src/main/native-widget-preload.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText);
      const {NativeWidgetWindows}=req(repo+'/src/main/native-widget-windows.ts');let nativeWindow;
      const nativeWidgets=new NativeWidgetWindows({
        create:(_placement,bounds)=>{nativeWindow=new BrowserWindow({...bounds,show:false,frame:false,webPreferences:{preload:path.join(__dirname,'native-preload.cjs'),sandbox:true,contextIsolation:true,backgroundThrottling:false}});nativeWindow.show=()=>{};nativeWindow.showInactive=()=>{};return nativeWindow;},
        load:w=>w.loadURL('http://127.0.0.1:${port}/qa.html?nativeWidget=1'),workArea:()=>({x:0,y:0,width:1100,height:850}),readBounds:()=>undefined,saveBounds:()=>{},
        setVisible:(c,v)=>embeddedWidgets.setVisibility(c,v),release:c=>embeddedWidgets.releaseOwner(c),
      });
      let testScope,nativeMenu;
      const {AppearancePackages}=req(repo+'/src/main/appearance-packages.ts');
      const appearancePackages=new AppearancePackages(__dirname+'/packages', __dirname+'/runtime');
      const dependencies={MessageChannelMain,randomUUID,assertNativeWidgetSender:()=>{},widgetEffectProfile:req(repo+'/src/main/widget-effects.ts').widgetEffectProfile,
        widgetBuildError:req(repo+'/src/main/embedded-widgets.ts').widgetBuildError,
        widgetCardError:req(repo+'/src/main/embedded-widgets.ts').widgetCardError,
        runtimeWidgetProfile:req(repo+'/src/main/embedded-widgets.ts').runtimeWidgetProfile,
        compileEffect:req(repo+'/src/main/native-effect-frame.ts').compileEffect,appearancePackages,Menu:{buildFromTemplate:items=>({popup:()=>{nativeMenu=items}})},WIDGET_SHAPES:req(repo+'/src/main/widget-shape.ts').WIDGET_SHAPES,widgetPlacementOptions:req(repo+'/src/main/widget-placements.ts').widgetPlacementOptions,BrowserWindow,mainWindow:win,showMainWindow:()=>{},assertNativeWidgetSender:()=>{},widgetCaptures,isTrustedRendererUrl:()=>true,ipcMain,assertTrustedIpcSender:()=>{},assertWidgetRuntimeSender:()=>{},widgetStore:()=>store,nativeWidgetScope:null,
        refreshNativeWidgetWindows:currentStore=>{if(testScope)nativeWidgets.sync(testScope,currentStore.load(testScope))},nativeWidgets,themeStorage,ThemeStorage,app,fs,path,widgetStorageId,embeddedWidgets};
      // Run the production preview preparation/storage and manage handlers.
      const main=fs.readFileSync(repo+'/src/main/main.ts','utf8');
      const a=main.indexOf("ipcMain.handle('widgets:manage'"),b=main.indexOf('const widgetPreviewStores');
      const handlers=main.slice(b,main.indexOf("ipcMain.handle('widgets:native-command'",b))+'\\n'+main.slice(a,main.indexOf('\\n});',a)+4);
      const c=main.indexOf('function assertWidgetCaptureSender');
      const captureHandlers=main.slice(c,main.indexOf('const nativeWidgetLayout',c));
      const setNativeScope=new Function(...Object.keys(dependencies),ts.transpileModule(handlers+'\\n'+captureHandlers,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+';return value=>{nativeWidgetScope=value}')(...Object.values(dependencies));
      const menuStart = main.indexOf("function widgetMenuTarget(");
      const menuTarget = main.slice(menuStart, main.indexOf('\\n}',menuStart)+2);
      const reviewStart=main.indexOf("ipcMain.handle('widgets:native-review-update'");
      const review=main.slice(reviewStart,main.indexOf('\\n});',reviewStart)+4);
      new Function(...Object.keys(dependencies),ts.transpileModule(menuTarget+review,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(dependencies));
      const placementStart=main.indexOf("ipcMain.handle('widgets:native-placement'");
      const placement=main.slice(placementStart,main.indexOf('\\n});',placementStart)+4);
      new Function(...Object.keys(dependencies),ts.transpileModule(menuTarget+placement,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(dependencies));
      ipcMain.handle('widgets:native-state',e=>nativeWidgets.state(e.sender));
      ipcMain.handle('widgets:dom-storage',(e,t,p)=>embeddedWidgets.storageRequest(e.sender,t,p));
      ipcMain.handle('widgets:release-dom',(e,t)=>embeddedWidgets.release(e.sender,t));

      const see=code=>win.webContents.executeJavaScript(code);
      const until=async(code)=>{for(let i=0;i<100;i++){if(await see(code))return;await delay(100);}throw Error('Timed out: '+code+' '+await see('document.body.innerText'))};
      await win.loadURL('http://127.0.0.1:${port}/qa.html');await until('!!window.qa');
      const scope=await see('window.qa.scope'),instance=store.manage(scope,{action:'install',projectId:'clock'}).instances[0];
      testScope=scope;setNativeScope(scope);
      themeStorage.request(store.storageId(scope,instance.id),{operation:'set',key:'counter',value:9});
      fs.writeFileSync(file,source('Draft'));
      fs.writeFileSync(__dirname+'/projects/.drafts/smart-home/App.tsx',source('Fresh'));
      const draft=store.projects.readDraft('smart-home');
      for (let i=1;i<=4;i++) store.projects.writeDraft({ ...draft, id:'extra-'+i, name:'Extra '+i });
      assert.throws(()=>store.manage(scope,{action:'install',projectId:'smart-home',installedOnly:true}),/widget_not_installed/);
      win.webContents.send('widgets:changed');
      await req(repo+'/tests/fixtures/theme-widget-slots.cjs')({repo, win, instance, themeStorage, see, until, delay});
      for (const added of store.load(scope).instances.filter(item=>item.id!==instance.id)) {
        store.manage(scope,{action:'remove',id:added.id});
      }
      win.webContents.send('widgets:changed');
      await until('window.widgetCatalog.length===1');
      const close=store.watch(()=>{win.webContents.send('widgets:changed');nativeWidgets.sync(scope,store.load(scope))});
      win.webContents.send('widgets:changed');

      await see('window.qa.open()');await until('!!document.querySelector("dialog")');
      await until('document.querySelector("dialog [data-embedded-widget]")?.shadowRoot?.querySelector("[data-counter]")?.textContent==="9"');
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
      // Actual host update controls follow the existing project fingerprint.
      await until('!!document.querySelector("[data-widget-update]")');
      await see('document.querySelector("[data-widget-instance]").dispatchEvent(new PointerEvent("pointerover",{bubbles:true}))');
      await until('!!document.querySelector("[data-widget-update-button]")');
      await see('document.querySelector("[data-widget-update-button]").click()');
      await until('!!document.querySelector("dialog")');
      assert(store.load(scope).profiles[0].shell.files['App.tsx'].includes('Installed'),'review click never applies');
      await see('window.qa.close()');await until('!document.querySelector("dialog")');
      const external=store.manage(scope,{action:'install',projectId:'clock',installedOnly:true}).instances.find(i=>i.id!==instance.id);
      store.manage(scope,{action:'layout',id:external.id,patch:{placement:'desktop'}});
      themeStorage.request(store.storageId(scope,external.id),{operation:'set',key:'counter',value:9});
      nativeWidgets.sync(scope,store.load(scope));
      assert.equal(nativeWindow,undefined,'desktop shares a projection and never creates a native card window');
      store.manage(scope,{action:'layout',id:external.id,patch:{placement:'taskbar'}});
      nativeWidgets.sync(scope,store.load(scope));
      // Direct store updates bypass the workspace mutation cache. Refresh it
      // so the host mounts the new instance's SharedRuntime.
      win.webContents.send('widgets:changed');
      await until('[...document.querySelectorAll("[data-widget-effect]")].some(node=>node.dataset.widgetEffect==='+JSON.stringify(external.id)+')');
      const nativeSee=code=>nativeWindow.webContents.executeJavaScript(code);
      for(let i=0;i<100;i++){if(await nativeSee('!!document.querySelector("[data-widget-update-button]")'))break;await delay(50);}
      assert(await nativeSee('!!document.querySelector("[data-widget-update-button]")'),'native update button is present');
      const nativeCard='document.querySelector("[data-embedded-widget]")?.shadowRoot';
      for(let i=0;i<100&&!await nativeSee(nativeCard+'?.querySelector("button") != null');i++)await delay(50);
      assert.equal(await nativeSee(nativeCard+'?.querySelector("button")?.textContent'),'0','native card received controller snapshot');
      await nativeSee(nativeCard+'.querySelector("button").click()');
      for(let i=0;i<100&&!await nativeSee(nativeCard+'.querySelector("button").textContent==="1"');i++)await delay(50);
      assert.equal(await nativeSee(nativeCard+'.querySelector("button").textContent'),'1','native action reached the workspace controller');
      console.log('PASS native widget: initial SharedRuntime snapshot and action roundtrip through the workspace');
      assert(nativeWidgets.state(nativeWindow.webContents).projects.find(p=>p.id==='clock').pending);
      await nativeSee('document.querySelector("[data-widget-update-button]").click()');
      await until('!!document.querySelector("dialog")');
      await until('[...document.querySelectorAll("dialog button")].some(b=>b.textContent==="Применить"&&!b.disabled)');
      await see('[...document.querySelectorAll("dialog button")].find(b=>b.textContent==="Применить").click()');
      await until('!document.querySelector("dialog")');
      await until('!document.querySelector("[data-widget-update]")');
      for(let i=0;i<100;i++){if(!(await nativeSee('!!document.querySelector("[data-widget-update-button]")')))break;await delay(50);}
      assert.equal(await nativeSee('!!document.querySelector("[data-widget-update-button]")'),false,'native indicator disappears after apply');
      assert.equal(themeStorage.read(store.storageId(scope,external.id)).values.counter,9,'update keeps preferences');
      await see('void (window.qa.originalNode=document.querySelector("[data-widget-instance] [data-embedded-widget]"))');
      fs.writeFileSync(file,source('Another draft'));await until('!!document.querySelector("[data-widget-update]")');
      fs.writeFileSync(file,source('Draft'));await until('!document.querySelector("[data-widget-update]")');
      assert(await see('window.qa.originalNode===document.querySelector("[data-widget-instance] [data-embedded-widget]")'),'draft changes do not remount installed content');
      assert.equal(store.load(scope).projects.find(p=>p.id==='clock').pending,false,'reverting source clears the marker');
      await nativeSee('document.querySelector("main [tabindex]").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}))');
      for(let i=0;i<100&&!nativeMenu;i++)await delay(20);
      const removeNative=nativeMenu.find(item=>item.label==='Убрать с экрана');
      assert(removeNative,'native context menu offers remove from screen');removeNative.click();
      assert(nativeWindow.isDestroyed(),'removed native instance stops its renderer');
      assert.equal(store.load(scope).instances.length,1,'other instance survives native removal');
      await see('document.querySelector("[data-widget-instance]").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:400,clientY:180}))');
      await until('!!document.querySelector("[role=menu]")');
      await see('[...document.querySelectorAll("[role=menu] button")].find(b=>b.textContent==="Убрать с экрана").click()');
      await until('!document.querySelector("[data-widget-instance]")');
      assert.equal(store.load(scope).instances.length,0);
      assert(store.load(scope).profiles.some(p=>p.id==='clock'),'project remains installed in library');
      assert(fs.existsSync(file),'draft files are retained');
      assert.match(fs.readFileSync(file,'utf8'),/Draft/);
      console.log('PASS context-menu removal: selected instances removed, other instance and project files retained, native renderer destroyed');
      nativeWidgets.sync(null);
      console.log('PASS update UI: draft marker, host review, native window review, apply clears both and revert clears marker');

      const before=captureWindows.length;
      await see('window.qa.abort=new AbortController();window.qa.pending=window.qa.capture("all",window.qa.abort.signal).then(()=>"bad",e=>e.message);void 0');
      for(let i=0;i<100&&captureWindows.length===before;i++)await delay(20);
      await see('window.qa.abort.abort()');
      assert.match(await see('window.qa.pending'),/widget_capture_cancelled/);
      assert.equal(await see('!!document.querySelector("dialog")'),false,'capture never opens a modal');
      fs.writeFileSync(file,"import {defineWidget} from '@chatter/ui';export default defineWidget({controller(){return {}},view(){throw Error('capture runtime failure')}})");
      assert.match(await see('window.qa.capture("full").then(()=>"bad",e=>e.message)'),/capture runtime failure/);
      assert(captureWindows.every(w=>w.isDestroyed()));
      const effect=store.projects.readDraft('clock');
      store.projects.writeDraft({...effect,shell:{...effect.shell,entry:'effects.tsx',files:{'effects.tsx':
        "import React from 'react';import {useWorld,useAnchors} from '@chatter/ui';"+
        "export function WindowOverlay(){const world=useWorld();return ['message-assistant','composer','settings-button'].every(kind=>world.some(a=>a.kind===kind)) ? <div style={{position:'absolute',inset:8,width:24,height:24,background:'#fa0000'}}/> : null}"+
        "export function SettingsOverlay(){return useAnchors('settings-header').length ? <div>Ready</div> : null}"
      }}});
      await see('window.qa.open()');
      await until('!!document.querySelector("dialog [data-appearance-part=settings-button]")');
      await see('document.querySelector("dialog [data-appearance-part=settings-button]").click()');
      await until('!!document.querySelector("dialog [data-effect-layer=SettingsOverlay][data-ready]")');
      const scene=await see('window.qa.capture("full").then(r=>r.captures[0])');
      const shot=nativeImage.createFromBuffer(Buffer.from(scene.screenshot_base64,'base64'));
      assert.deepEqual(sample(shot,16,16),[0,0,250],'standalone effect sees the assistant, composer and settings button in its own chat');
      assert(await see('!!document.querySelector("dialog [data-appearance-part=settings]")'),'capture preserves manual settings');
      await see('window.qa.close()');
      console.log('PASS standalone widget: dialog settings layer and captured chat anchors');
      const {readLocalImage}=req(repo+'/src/main/local-image.ts');
      const imagePath=path.join(__dirname,'local.png');fs.writeFileSync(imagePath,Buffer.from(captures[3].screenshot_base64,'base64'));
      const fileBytes = Buffer.from((await readLocalImage(imagePath)).source).toString('base64');
      await see('import("/lib/imageCompression.ts").then(m=>{ window.inspectImage = crop => m.prepareImageForInspection(Uint8Array.from(atob("'+fileBytes+'"), c=>c.charCodeAt(0)).buffer, crop) })');
      const region = await see('window.inspectImage({ x: 1, y: 1, width: 5, height: 7 })');
      assert.equal(region.mime_type, 'image/png');
      assert.deepEqual([region.width, region.height], [5, 7]);
      assert(region.overview_base64 && region.original.width > 5);
      await assert.rejects(()=>see('window.inspectImage({ x: '+region.original.width+', y: 0, width: 1, height: 1 })'), /crop_out_of_bounds/);
      await assert.rejects(()=>readLocalImage('relative.png'),/absolute_image_path_required/);
      fs.writeFileSync(imagePath,'not an image');await assert.rejects(()=>readLocalImage(imagePath),/unsupported_image_format/);
      console.log('PASS Electron isolated widget capture: all four corner pixels at 80/100/125/150% owner zoom, no modal interference, SDK requests, no apply, cancellation and cleanup');
      close();win.destroy();
    }
    run().then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});
  `);
  new Script(fs.readFileSync(path.join(directory, 'main.cjs'), 'utf8'), { filename: 'widget-inspection-main.cjs' });
  const result = await new Promise<{ code: number | null; log: string }>((resolve, reject) => {
    const child = spawn(require('electron'), [path.join(directory, 'main.cjs')], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } });
    let log = '';
    child.stdout.on('data', data => { log += data; }); child.stderr.on('data', data => { log += data; });
    // Include a cold Vite dependency scan and Chromium startup. Individual
    // renderer assertions retain their shorter deadlines.
    const timeout = setTimeout(() => { child.kill(); }, 120000);
    child.once('error', reject); child.once('close', code => { clearTimeout(timeout); resolve({ code, log }); });
  });
  assert.equal(result.code, 0, result.log); console.log(result.log.split('\n').filter(line => line.startsWith('PASS')).join('\n'));
} finally {
  await server.close(); fs.rmSync(directory, { recursive: true, force: true });
}
