import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';
const desktop=path.resolve(fileURLToPath(new URL('..',import.meta.url))),require=createRequire(import.meta.url),{build}=require('vite');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'chatter-notifications-ui-'));
const module=(file:string)=>JSON.stringify(path.join(desktop,'src/renderer',file).replaceAll('\\','/'));
fs.writeFileSync(path.join(directory,'index.html'),'<div id="root"></div><script type="module" src="/app.tsx"></script>');
const theme=`import React from 'react';import {useNotifications,useChatterState,useChatLibrary,Markdown} from '@chatter/ui';
+function Passive(){useChatterState();return null}
+export default function App(){const [own,setOwn]=React.useState(true);const notifications=useNotifications({render:own});const library=useChatLibrary();return <main>
+<Passive/><button id="native-chat" onClick={()=>library.openNativeConversation()}>Ordinary chat</button><button id="ownership" onClick={()=>setOwn(v=>!v)}>Toggle notifications</button>
+<div id="custom-message" style={{color:'#a9dfbf'}}><Markdown messageId={1} content={'Readable **text** and \\u0060inline\\u0060'}/></div>
+{own&&<aside id="notifications">{notifications.items.map(n=><article key={n.id} data-notification={n.id}><strong>{n.title}</strong><p>{n.description}</p>{n.actions.map(a=><button key={a.id} data-notification-action={a.id} onClick={a.run}>{a.label}</button>)}{n.dismissible&&<button data-notification-dismiss onClick={n.dismiss}>Close</button>}</article>)}</aside>}
+</main>}`.replace(/^\+/gm,'');
fs.writeFileSync(path.join(directory,'app.tsx'),`
import React from 'react';import {createRoot} from 'react-dom/client';import {toast} from 'sonner';
import {AppearanceShell} from ${module('components/AppearanceShell.tsx')};
import {NotificationHost,themeNotifications} from ${module('components/NotificationHost.tsx')};
import {AuthProvider} from ${module('lib/auth.tsx')};
import i18n from 'i18next';import {initReactI18next} from 'react-i18next';
import translations from ${module('i18n/locales/ru/translation.json')};
i18n.use(initReactI18next).init({lng:'ru',resources:{ru:{translation:translations}},interpolation:{escapeValue:false},initImmediate:false});
import {queueShellReturnHint} from ${module('lib/appearance-runtime.ts')};
window.applyShell=()=>queueShellReturnHint({activeId:'notifications-fixture',profiles:[{id:'notifications-fixture',revision:1,shell}]});
window.testAction=0;window.testDismiss=0;window.hostActions=[];window.notify=(id,duration=10000)=>toast.success('Saved '+id,{id,duration,description:'Host notification',action:{label:'Open',onClick:()=>window.testAction++},onDismiss:()=>{if(id==='dismiss')window.testDismiss++}});
window.rich=()=>toast.custom(()=> <div style={{height:220}}>Rich fallback</div>,{id:'rich',duration:10000});window.removeRich=()=>toast.dismiss('rich');window.notificationSnapshot=themeNotifications.getSnapshot;
const shell={version:1,language:'tsx',scope:'workspace',entry:'App.tsx',files:{'App.tsx':${JSON.stringify(theme)}}};
function App(){const [visible,setVisible]=React.useState(true);window.setVisible=setVisible;
return <AuthProvider><div style={{position:'absolute',inset:'40px 0 0'}}><AppearanceShell theme={{id:'notifications-fixture',name:'Notifications',revision:1}} shell={shell} visible={visible} state={{scopeId:'fixture',tools:{scopeId:'account-fixture',catalog:[],instances:[]},chats:[],sections:[],messages:[],activeChatId:1,view:'conversation',query:'',confirmations:[],labels:{copy:'Copy'},palette:{text:'#ff0000',accent:'#ff0000',surface:'#ffffff'},dark:false}}
onAction={action=>{window.hostActions.push(action);if(action.type==='openConversation')setVisible(false)}} onClose={()=>setVisible(false)} onFailure={()=>setVisible(false)}/></div><NotificationHost theme="light"/></AuthProvider>}
createRoot(document.getElementById('root')).render(<App/>);`);
fs.writeFileSync(path.join(directory,'preload.cjs'),`
const {contextBridge,ipcRenderer}=require('electron');const listen=(channel,callback)=>{const listener=(_event,value)=>callback(value);ipcRenderer.on(channel,listener);return()=>ipcRenderer.removeListener(channel,listener)};
contextBridge.exposeInMainWorld('electronAPI',{interactiveCreate:input=>ipcRenderer.invoke('fixture:create',input),interactivePlace:value=>ipcRenderer.invoke('fixture:place',value),interactiveStop:id=>ipcRenderer.invoke('fixture:stop',id),appearanceShellState:(id,state)=>ipcRenderer.invoke('fixture:state',id,state),onInteractiveStatus:callback=>listen('interactive-preview:status',callback),onAppearanceShellAction:callback=>listen('interactive-preview:appearance-action',callback),onAppearanceImageRequest:()=>()=>{},onAppearanceDocumentRequest:()=>()=>{}});`);
fs.writeFileSync(path.join(directory,'main.cjs'),`
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');const {app,BrowserWindow,protocol,ipcMain}=require('electron');
const {InteractivePreviews}=require(${JSON.stringify(path.join(desktop,'dist/main/interactive-preview.js'))});const {INTERACTIVE_SCHEME}=require(${JSON.stringify(path.join(desktop,'dist/main/interactive-document.js'))});
protocol.registerSchemesAsPrivileged([{scheme:INTERACTIVE_SCHEME,privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);app.setPath('userData',path.join(__dirname,'user-data'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));async function until(check,label){const start=Date.now();while(!await check()){if(Date.now()-start>15000)throw Error('Timed out: '+label);await sleep(30);}}
let host,manager;const errors=[];
app.whenReady().then(async()=>{
 host=new BrowserWindow({show:false,opacity:0,skipTaskbar:true,width:1100,height:800,webPreferences:{sandbox:true,contextIsolation:true,preload:path.join(__dirname,'preload.cjs'),backgroundThrottling:false}});manager=new InteractivePreviews();
 host.webContents.on('console-message',(_event,level,message)=>{if(level>=2&&!message.includes('Security Warning')){errors.push(message);console.error(message)}});
 ipcMain.handle('fixture:create',(event,input)=>{const id=manager.create(event.sender,input);manager.entries.get(id).view.webContents.on('console-message',(_event,level,message)=>{if(level>=2)console.error('THEME',message)});return id;});const send=host.webContents.send.bind(host.webContents);host.webContents.send=(channel,value)=>{if(channel==='interactive-preview:status'&&value.phase==='failed')console.error('STATUS',JSON.stringify(value));return send(channel,value);};ipcMain.handle('fixture:stop',(event,id)=>manager.stop(event.sender,id));ipcMain.handle('fixture:place',(event,payload)=>manager.place(event.sender,payload));ipcMain.handle('fixture:state',(event,id,state)=>manager.updateAppearanceState(event.sender,id,state));
 await host.loadFile(path.join(__dirname,'dist/index.html'));host.showInactive();
 const js=code=>host.webContents.executeJavaScript(code),active=()=>[...manager.entries.values()].find(e=>e.visible&&e.ready);
 await until(()=>active(),'theme ready');let view=active().view.webContents;
 const theme=code=>view.executeJavaScript(code);
 // Explicit Electron userGesture exercises the real bridge without focusing the user's desktop.
 const click=async(selector)=>{await view.executeJavaScript('document.querySelector('+JSON.stringify(selector)+').click()',true);await sleep(80);};
 await until(()=>active().view.getBounds().height>100,'view placed');
 const assertShellTop=async()=>{assert.equal(await js('!!document.querySelector("[data-appearance-shell] > header, [data-appearance-recovery-hint]")'),false);assert.equal(active().clip.getBounds().y + active().view.getBounds().y,await js('document.querySelector("[data-appearance-shell]").getBoundingClientRect().top'));};
 await assertShellTop();
 assert.equal(await theme('getComputedStyle(document.querySelector("#custom-message .chatter-markdown>div")).color'),'rgb(169, 223, 191)','Markdown inherits theme text instead of ordinary palette');
 assert.equal(await theme('getComputedStyle(document.querySelector("#custom-message code")).color'),'rgb(169, 223, 191)','inline code inherits theme color');
 await js('window.notify("action")');
 await until(()=>theme('document.querySelector("#notifications")?.textContent.includes("Saved action")'),'native toast projected');
 await until(()=>js('window.notificationSnapshot().custom'),'custom ownership');
 assert.equal(await js('getComputedStyle(document.querySelector("[data-sonner-toaster]")).visibility'),'hidden','native copy hidden while theme owns notifications');
 await click('[data-notification-action=action]');await until(()=>js('window.testAction===1'),'original host callback');await until(()=>theme('document.querySelectorAll("[data-notification]").length===0'),'notification dismissed after action');
 assert.equal(await js('window.testAction'),1);
 await js('window.notify("dismiss")');await until(()=>theme('document.querySelectorAll("[data-notification]").length===1'),'dismiss candidate');await click('[data-notification-dismiss]');await until(()=>js('window.testDismiss===1'),'onDismiss preserved');
 await js('window.notify("expiry",180)');await until(()=>theme('document.querySelector("#notifications")?.textContent.includes("Saved expiry")'),'short toast shown');await until(()=>theme('document.querySelectorAll("[data-notification]").length===0'),'native expiry remains active while hidden');
 console.log('PASS: actual Sonner -> isolated SDK renderer, actions/dismissal/expiry, inherited text/code colors and full-height shell');
 await click('#ownership');await until(()=>js('!window.notificationSnapshot().custom'),'native fallback');
 await js('window.notify("native")');await until(()=>js('getComputedStyle(document.querySelector("[data-sonner-toaster]")).visibility==="visible"'),'native toast restored');
 await click('#ownership');await until(()=>js('window.notificationSnapshot().custom'),'custom owner restored');
 await js('window.rich()');await until(()=>js('!window.notificationSnapshot().custom'),'rich JSX fallback');await until(()=>!active(),'rich fallback stays above the native shell surface');assert.equal(await theme('document.querySelectorAll("[data-notification]").length'),0);
 await js('window.removeRich()');await until(()=>js('window.notificationSnapshot().custom'),'custom restored after rich toast');await until(()=>active(),'shell surface restored after native notification');
 await click('#native-chat');await until(()=>js('window.hostActions.some(a=>a.type==="openConversation")'),'theme button opens native conversation');await until(()=>js('!window.notificationSnapshot().custom'),'hidden theme releases ownership');await js('window.setVisible(true)');await until(()=>active(),'theme returned');
 await assertShellTop();
 await js('window.setVisible(false)');await until(()=>!active(),'shell hidden behind settings');
 await js('window.applyShell()');const hint='[data-appearance-recovery-hint]';
 const hasHint=()=>js('!!document.querySelector("'+hint+'")');
 assert.equal(await hasHint(),false);
 await js('window.setVisible(true)');await until(hasHint,'first visible shell after apply');
 const bounds=()=>js('document.querySelector("'+hint+'").getBoundingClientRect().top');
 await until(async()=>active() && active().clip.getBounds().y + active().clip.getBounds().height <= await bounds(),'hint outside native view');
 // Give the hidden fixture keyboard focus without activating a desktop window.
 host.webContents.debugger.attach();
 await host.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
 await js('document.querySelector("'+hint+'").focus()');
 assert.equal(await js('getComputedStyle(document.activeElement).animationPlayState'),'paused','focused hint pauses its lifetime');
 await sleep(6300);
 assert(await hasHint(),'keyboard focus pauses timeout');
 await js('document.querySelector("'+hint+'").blur()');await until(async()=>!await hasHint(),'hint fades');
 await js('window.setVisible(false)');await until(()=>!active(),'left shell');
 await js('window.setVisible(true)');await until(()=>active(),'returned without applying');await assertShellTop();
 await js('window.applyShell()');await until(hasHint,'explicit reapplication');
 const point=await js('(()=>{const r=document.querySelector("'+hint+'").getBoundingClientRect();return {x:Math.floor(r.x+r.width/2),y:Math.floor(r.y+r.height/2)}})()');
 host.webContents.sendInputEvent({type:'mouseMove',...point});
 await until(()=>js('getComputedStyle(document.querySelector("'+hint+'")).animationPlayState==="paused"'),'pointer pauses hint');
 await js('document.querySelector("'+hint+'").click()');await until(()=>!active(),'hint opens ordinary chat');
 await js('window.setVisible(true)');await until(()=>active(),'theme returned after hint click');
 await assertShellTop();
 host.webContents.debugger.detach();
 view=active().view.webContents;
 view.sendInputEvent({type:'keyDown',keyCode:'Backspace',modifiers:['control','alt']});view.sendInputEvent({type:'keyUp',keyCode:'Backspace',modifiers:['control','alt']});
 await until(()=>!active(),'independent emergency shortcut');
 await until(()=>js('!window.notificationSnapshot().custom'),'recovery restores native notifications');
 assert.equal(errors.length,0,errors.join('\\n'));
 console.log('PASS: passive ownership, native/rich fallback, hide/reentry and independent emergency exit');
}).catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{manager?.destroy();host?.destroy();app.exit(process.exitCode??0)});
`);
try {
await build({base:'./',root:directory,configFile:false,logLevel:'error',resolve:{alias:{react:path.join(desktop,'node_modules/react'),'react-dom':path.join(desktop,'node_modules/react-dom'),'react-i18next':path.join(desktop,'node_modules/react-i18next'),i18next:path.join(desktop,'node_modules/i18next'),sonner:path.join(desktop,'node_modules/sonner')}},build:{outDir:path.join(directory,'dist'),emptyOutDir:true}});
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const child=spawn(require('electron'),[path.join(directory,'main.cjs')],{env,cwd:desktop,windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c);
const code=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>child.kill(),60000);child.once('exit',code=>{clearTimeout(timer);resolve(code)});child.once('error',reject);});process.stdout.write(output);assert.equal(code,0);

} finally {
  const temporaryRoot=path.resolve(os.tmpdir())+path.sep;
  assert(path.resolve(directory).startsWith(temporaryRoot));
  fs.rmSync(directory,{recursive:true,force:true});
}
