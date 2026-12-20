import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url),
  desktop = path.resolve(fileURLToPath(new URL('..', import.meta.url))),
  { build } = require('vite');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-ai-ui-'));
const theme = `import React from 'react';import {useAgent,useAgentSessions,useImageGenerator,useDecision,useChatterState} from '@chatter/ui';
function Panel(){const sessions=useAgentSessions(),[history,setHistory]=React.useState(""),a=useAgent(),i=useImageGenerator(),d=useDecision(),toolAbort=React.useRef(),chat=useChatterState();return <><output id="chat">{chat?.activeChatId??"home"}</output><button id="history" onClick={async()=>{const page=await sessions.get('test:pilot');setHistory(page.turns[0].output)}}>{history}</button><button id="tool"  onClick={()=>{toolAbort.current=new AbortController();void a.run({input:"fixture task",tools:["get_smart_devices"],maxLoops:3},toolAbort.current.signal);}}>Run with tools</button><button id="abort-tool" onClick={()=>toolAbort.current?.abort()}>Abort tool run</button><button id="run" onClick={()=>a.run({input:'test'})}>Run</button><button id="stop" onClick={a.stop}>Stop</button><button id="image" onClick={()=>i.generate({prompt:'test'})}>Image</button><output id="text">{a.text}</output><output id="reasoning">{a.reasoning}</output><output id="running">{String(a.running)}</output><output id="error">{a.error}</output><output id="done">{a.result?.text}</output><output id="picture">{i.image?.url}</output><button id="decision" onClick={()=>d.run({input:"Hello",questions:[{id:"greeting",question:"Greeting?"}]})}>Decide</button><output id="probability">{d.probabilities.greeting}</output></>}
export default function App(){const [show,setShow]=React.useState(true);return <React.StrictMode><button id="toggle" onClick={()=>setShow(v=>!v)}>Toggle</button>{show&&<Panel/>}</React.StrictMode>}`;
const sourcePath = (value: string) =>
  JSON.stringify(path.join(desktop, value).replaceAll('\\', '/'));
fs.writeFileSync(
  path.join(directory, 'index.html'),
  '<div id="root"></div><script type="module" src="/app.tsx"></script>',
);
fs.writeFileSync(
  path.join(directory, 'app.tsx'),
  `
import React from 'react';import {createRoot} from 'react-dom/client';import {AppearanceShell} from ${sourcePath('src/renderer/components/AppearanceShell.tsx')};
import {readThemeAgentStream} from ${sourcePath('src/renderer/lib/theme-ai-stream.ts')};
let calls=0;window.requests=[];window.cancels=0;window.unmountCancels=0;window.cancelSettings=[];window.toolRuns=[];window.toolRunCancels=0;
const shell={version:1,scope:'workspace',language:'tsx',entry:'App.tsx',files:{'App.tsx':${JSON.stringify(theme)}}};
async function read(request,context){window.requests.push(request.operation);if(request.method==='settings')return new Promise((resolve,reject)=>context.signal.addEventListener('abort',()=>reject(new Error('settings_request_canceled')),{once:true}));
 if(request.method==='service'&&request.operation==='spawn_subagent'){window.toolRuns.push(request.params);
  return new Promise((resolve,reject)=>{window.finishTool=()=>resolve({status:'success',answer:'Tool answer',tools_granted:['get_smart_devices'],tools_rejected:[],subagentTrace:{usage:{outputTokens:7}}});
  context.signal.addEventListener('abort',()=>{window.toolRunCancels++;reject(new Error('runtime_canceled'));},{once:true});});}
 if(request.operation==='agentSession')return {session:null,turns:[{output:context.themeId+'-'+request.params.sessionId}],more:false};
 if(request.operation==='runDecision')return {model:'test',answers:[{id:'greeting',probability:0.87}],inputTokens:1,outputTokens:1,elapsedMs:1};
 if(request.operation==='generateImage')return {assetId:1,url:'/api/v1/images/generated.png',mimeType:'image/png',width:4,height:4,promptUsed:'test',preview:{source:'data:image/webp;base64,AA==',base64:'AA==',mimeType:'image/webp',width:4,height:4}};
 const index=++calls,encoder=new TextEncoder();
 const body=new ReadableStream({start(c){const send=e=>c.enqueue(encoder.encode('data: '+JSON.stringify(e)+'\\n\\n'));send({type:'reasoning',text:'Idea'});send({type:'text',text:'Hello'});
 const timer=setTimeout(()=>{send({type:'done',result:{text:'Hello done',aborted:false,usage:null}});c.close();},20000);
 window.finishAgent=()=>{clearTimeout(timer);send({type:'done',result:{text:'Hello done',aborted:false,usage:null}});c.close();};
 context.signal.addEventListener('abort',()=>{clearTimeout(timer);window.cancels++;},{once:true});}});
 return readThemeAgentStream(body,context.onProgress,context.signal);
}
function App(){const [scope,setScope]=React.useState('scope-a'),[chatId,setChatId]=React.useState(17);window.changeScope=()=>setScope('scope-b');window.changeChat=setChatId;return <div style={{position:'absolute',inset:'40px 0 0'}}><AppearanceShell localAssetAccount="fixture-account" theme={{id:'fixture',name:'fixture',revision:1}} shell={shell} visible={true} state={{scopeId:scope,chats:[],folders:[],sections:[],messages:[],view:chatId?'conversation':'home',activeChatId:chatId,confirmations:[]}} onReadDocument={read} onCancelRequest={id=>window.cancelSettings.push(id)} onAction={()=>{}} onClose={()=>{}} onFailure={()=>{window.themeFailed=true}}/></div>};createRoot(document.getElementById('root')).render(<App/>);`,
);
fs.writeFileSync(
  path.join(directory, 'preload.cjs'),
  `
const {contextBridge,ipcRenderer}=require('electron');const listen=(key,cb)=>{const fn=(_e,v)=>cb(v);ipcRenderer.on(key,fn);return()=>ipcRenderer.removeListener(key,fn)};
contextBridge.exposeInMainWorld('electronAPI',{interactiveCreate:v=>ipcRenderer.invoke('create',v),interactivePlace:v=>ipcRenderer.invoke('place',v),interactiveStop:id=>ipcRenderer.invoke('stop',id),appearanceShellState:(id,s)=>ipcRenderer.invoke('state',id,s),appearanceDocumentResult:(...a)=>ipcRenderer.invoke('result',...a),appearanceDocumentProgress:(...a)=>ipcRenderer.invoke('progress',...a),onAppearanceDocumentRequest:cb=>listen('interactive-preview:appearance-document',cb),onAppearanceRequestCancel:cb=>listen('interactive-preview:appearance-cancel',cb),onInteractiveStatus:cb=>listen('interactive-preview:status',cb),onAppearanceShellAction:cb=>listen('interactive-preview:appearance-action',cb),onAppearanceImageRequest:cb=>listen('interactive-preview:appearance-image',cb)});`,
);
fs.writeFileSync(
  path.join(directory, 'main.cjs'),
  `
const assert=require('node:assert/strict'),path=require('node:path'),{app,BrowserWindow,protocol,ipcMain}=require('electron');
const {InteractivePreviews}=require(${sourcePath('dist/main/interactive-preview.js')});
protocol.registerSchemesAsPrivileged([{scheme:'chatter-interactive',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);app.setPath('userData',path.join(__dirname,'user-data'));
let host,manager;const sleep=ms=>new Promise(r=>setTimeout(r,ms));async function until(check){const t=Date.now();while(!await check()){if(Date.now()-t>12000)throw Error('AI fixture timeout');await sleep(25)}}
app.whenReady().then(async()=>{
host=new BrowserWindow({show:false,opacity:0,skipTaskbar:true,width:1000,height:750,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false,preload:path.join(__dirname,'preload.cjs')}});manager=new InteractivePreviews();
ipcMain.handle('create',(e,v)=>manager.create(e.sender,v));ipcMain.handle('place',(e,v)=>manager.place(e.sender,v));ipcMain.handle('stop',(e,id)=>manager.stop(e.sender,id));ipcMain.handle('state',(e,id,s)=>manager.updateAppearanceState(e.sender,id,s));ipcMain.handle('result',(e,...a)=>manager.resolveAppearanceDocument(e.sender,...a));ipcMain.handle('progress',(e,...a)=>manager.progressAppearanceDocument(e.sender,...a));
await host.loadFile(path.join(__dirname,'dist/index.html'));host.showInactive();const js=s=>host.webContents.executeJavaScript(s),active=()=>[...manager.entries.values()].find(e=>e.visible&&e.ready);await until(()=>active());
const theme=s=>active().view.webContents.executeJavaScript(s),click=s=>theme('document.querySelector('+JSON.stringify(s)+').click()');
await until(()=>theme('!!document.querySelector("#run")'));assert.equal(await js('window.requests.length'),0,'mount never generates');
await click('#run');await until(()=>theme('document.querySelector("#text").textContent==="Hello"'));assert.equal(await theme('document.querySelector("#running").textContent'),'true');assert.equal(await theme('document.querySelector("#reasoning").textContent'),'Idea');
await click('#run');assert.equal(await js('window.requests.length'),1,'busy guard blocks duplicate jobs');await js('window.finishAgent()');await until(()=>theme('document.querySelector("#done").textContent==="Hello done"'));
await click('#history');await until(()=>theme('document.querySelector("#history").textContent==="fixture-test:pilot"'));
await click('#tool');await until(()=>js('window.toolRuns.length===1'));assert.deepEqual(await js('window.toolRuns[0]'),{task:'fixture task',tools:['get_smart_devices'],max_loops:3});await js('window.finishTool()');await until(()=>theme('document.querySelector("#done").textContent==="Tool answer"'));
await click('#tool');await until(()=>js('window.toolRuns.length===2'));await click('#abort-tool');await until(()=>js('window.toolRunCancels===1'));assert.equal(await theme('document.querySelector("#error").textContent'),'ai_canceled');
await js('window.changeChat(null)');await until(()=>theme('document.querySelector("#chat").textContent==="home"'));
await click('#tool');await until(()=>theme('document.querySelector("#error").textContent==="runtime_chat_scope_unavailable"'));assert.equal(await js('window.toolRuns.length'),2);
await click('#image');await until(()=>theme('document.querySelector("#picture").textContent==="/api/v1/images/generated.png"'));
await click('#decision');await until(()=>theme('document.querySelector("#probability").textContent==="0.87"'));
await click('#run');await until(()=>theme('document.querySelector("#text").textContent==="Hello"'));await click('#stop');await until(()=>js('window.cancels===1'));assert.equal(await theme('document.querySelector("#error").textContent'),'ai_canceled');assert.equal(await theme('document.querySelector("#text").textContent'),'Hello');
await click('#run');await until(()=>theme('document.querySelector("#text").textContent==="Hello"'));await click('#toggle');await until(()=>js('window.cancels===2'));await click('#toggle');await until(()=>theme('!!document.querySelector("#run")'));
await click('#run');await until(()=>theme('document.querySelector("#text").textContent==="Hello"'));await js('window.changeScope()');await until(()=>js('window.cancels===3'));await until(()=>theme('document.querySelector("#text").textContent===""'));
const staged=manager.create(host.webContents,{themeId:'fixture',bridge:'appearance-chat-list-v1',language:'html',source:'<main>hidden</main>',dark:false,errorLabel:'error'});manager.updateAppearanceState(host.webContents,staged,{scopeId:'scope-b',chats:[],sections:[],messages:[]});const candidate=manager.entries.get(staged);await until(()=>candidate.ready);
assert.equal(await candidate.view.webContents.executeJavaScript('chatter.runAgent({input:"no hidden billing"}).then(()=>"bad",e=>e.message)'),'ai_unavailable');manager.stop(host.webContents,staged);
assert.equal(await js('window.themeFailed||false'),false);assert.equal(active().documentRequests.size,0);
console.log('PASS: actual React hooks + sandbox preload + native manager + owner renderer streaming, image results, busy guard, explicit stop, unmount/scope abort, hidden-stage rejection and cleanup');
}).catch(async e=>{console.error(e);for(const entry of manager?.entries.values()??[])console.error('entry',entry.visible,entry.ready,await entry.view.webContents.executeJavaScript('document.body.innerHTML.slice(0,1800)').catch(()=>''));process.exitCode=1}).finally(()=>{manager?.destroy();host?.destroy();app.exit(process.exitCode??0)});`,
);
try {
  await build({
    root: directory,
    base: './',
    configFile: false,
    logLevel: 'error',
    css: { preprocessorOptions: { scss: { api: 'modern-compiler' } } },
    resolve: {
      alias: Object.fromEntries(
        ['react', 'react-dom', 'react-i18next', 'i18next'].map((name) => [
          name,
          path.join(desktop, 'node_modules', name),
        ]),
      ),
    },
    build: { outDir: path.join(directory, 'dist'), emptyOutDir: true },
  });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [path.join(directory, 'main.cjs')], {
    env,
    cwd: desktop,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => child.kill(), 60000);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
    child.once('error', reject);
  });
  process.stdout.write(output);
  assert.equal(code, 0);
} finally {
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
