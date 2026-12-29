import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
const require = createRequire(import.meta.url),
  ts = require("typescript");
import { build } from "vite";
import { widgetSdkPlugin } from "../widget-sdk-plugin.mts";
const desktop = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "chatter-embedded-electron-"),
);
const css =
  "body{background:rgb(200, 220, 240);padding:4px}body:has(.selector){padding:0}.counter{color:rgb(180, 0, 0)}@media(max-width:160px){.compact{display:none}}";
const controller = "controller() { const { result, error, text, run } = useAgent(); return { title: 'Readings', agent:{result,error,text}, run } }";
const project = {
  entry: "App.tsx",
  assets: {
    "assets/pixel.png":
      "chatter-theme://" + "a".repeat(24) + "/" + "b".repeat(64) + ".png",
  },
  files: {
    "styles.css": css,
    "AgentControl.tsx": `import React from 'react';
import { useActivity, useSdkCapabilities, Markdown, MessageImages, MessageList, VirtualList, SortableList, useConversation } from '@chatter/ui';
function Row({message}) { return <article>{message.content}</article>; }
export function AgentControl({agent,run}) {
  const chat = useConversation(), caps = useSdkCapabilities(), activity = useActivity();
  return <section><button data-run-agent onClick={() => run({input:'fixture'})}>Run</button>
    <output data-agent data-status={caps.activity && caps.storage && caps.tools ? activity.generation : 'unsupported'}>{agent.result?.text ?? agent.error ?? agent.text}</output>
    {!agent.result && <VirtualList items={['File']} getKey={value=>value} renderItem={value=><span data-file>{value}</span>}/>}
    {!agent.result && <SortableList layout="grid" items={['a','b']} getKey={s=>s} handleLabel={s=>'Move '+s}
      renderItem={s=><span>{s}</span>} onReorder={()=>{}}/>}
    {agent.result && <><Markdown messageId={1} content="**Ready**" /><MessageImages message={{id:1,images:[]}} /><MessageList conversation={chat} Message={Row}/></>}
  </section>;
}`,
    "App.tsx": `import {AgentControl} from './AgentControl';import React from 'react';import{defineWidget,useAgent,useClock,useProperties,useRegions,useThemeStorage,useWidget,assetSource,Button,Toggle,WidgetSurface,WidgetRow,WidgetMetric,Select}from'@chatter/ui';import{motion}from'framer-motion';import './styles.css';export default defineWidget({${controller},view({title,agent,run}){
  useProperties({kind:'clock'});
  useRegions([{id:'face',rect:{x:1,y:1,width:12,height:12}}]);
  const[n,set,meta]=useThemeStorage('count',0),now=useClock(50),widget=useWidget(),[choice,setChoice]=React.useState('auto');if(widget?.instanceId==='select')return <Select className="selector" ariaLabel="Mode" value={choice} onChange={setChoice} options={[{value:'auto',label:'Auto'},{value:'blocked',label:'Unavailable',disabled:true},{value:'quiet',label:'Quiet'},{value:'high',label:'High'}]} />;return <motion.main><WidgetSurface title={title} actions={<Toggle label="Power" checked={n>0} onCheckedChange={()=>set(0)}/> }><WidgetRow><WidgetMetric label="Humidity" value={50} unit="%"/><Button variant="primary" className="counter" data-counter onClick={()=>set(x=>x+1)}>{meta.ready?n:'loading'}</Button></WidgetRow></WidgetSurface><div data-expansion style={{height:n>0?140:0}}/><output data-clock>{now.getTime()}</output><img data-asset src={assetSource('assets/pixel.png')}/><span data-layout>{widget?.layout.width}</span><div className="compact">Details</div>{widget?.instanceId==="b" && <AgentControl agent={agent} run={run}/>}</motion.main>}})`,
  },
};
fs.writeFileSync(
  path.join(directory, "index.html"),
  `<meta http-equiv="Content-Security-Policy" content="default-src 'self';script-src 'self' chatter-widget:;style-src 'self' 'unsafe-inline';connect-src 'self' chatter-widget: data: blob:;img-src 'self' data: chatter-widget:;frame-src 'none';object-src 'none'"><div id="root"></div><script type="module" src="/app.tsx"></script>`,
);
fs.writeFileSync(
  path.join(directory, "app.tsx"),
  `
import React from 'react';import{createRoot}from'react-dom/client';import{EmbeddedWidget}from ${JSON.stringify(path.join(desktop, "src/renderer/components/EmbeddedWidget.tsx").replaceAll("\\", "/"))};
import { subscribeWidgetViews } from ${JSON.stringify(path.join(desktop, "src/renderer/lib/widget-runtime-view.ts").replaceAll("\\", "/"))};
import { useAgent } from ${JSON.stringify(path.join(desktop, "src/interactive/ai-sdk.ts").replaceAll("\\", "/"))};
import { layerEvents } from ${JSON.stringify(path.join(desktop, "src/interactive/layer-events.ts").replaceAll("\\", "/"))};
import { widgetController } from ${JSON.stringify(path.join(desktop, "src/interactive/widget-definition.ts").replaceAll("\\", "/"))};
const project=${JSON.stringify(project)};
import { appendWidgetRegions } from ${JSON.stringify(path.join(desktop, "src/renderer/lib/widget-scene.ts").replaceAll("\\", "/"))};
function SpanningCard(props) {
  const [split, setSplit] = React.useState(false);
  window.setSplit = setSplit;
  return <EmbeddedWidget {...props} projections={view => split && <div data-id="copy">{view}</div>} />;
}
window.readFields = () => {
  const el = document.querySelector('[data-id="a"] [data-embedded-widget]');
  const parent = {rect:el.getBoundingClientRect()}, regions = [];
  appendWidgetRegions(regions, el, parent, parent.rect, () => 1);
  return [parent.properties?.kind, regions[0]?.regionId];
};
// This fixture forbids frames. Mount the real controller locally and deliver its
// snapshot on the same MessagePort used for an installed card and its remounts.
function Controller({id}) {
  const SharedRuntime = React.useMemo(() => {
    const events = layerEvents({ postMessage() {} });
    const ports = new Set();
    let snapshot;
    const runtime = widgetController(events.useEvent, value => {
      snapshot = JSON.stringify(value);
      for (const port of ports) port.postMessage({snapshot});
    })({${controller}});
    return function Owner() {
      React.useLayoutEffect(() => subscribeWidgetViews('fixture', id, port => {
        ports.add(port);
        if (snapshot) port.postMessage({snapshot});
        port.onmessage = ({data:{emit}}) => {
          if (!emit) return;
          events.receive({layerEvent:{...emit,source:{layer:'Widget',surface:1}}});
          port.postMessage({emitted:emit.id,accepted:1});
        };
        return () => {ports.delete(port);port.close()};
      }), []);
      return React.createElement(runtime);
    };
  }, [id]);
  return <SharedRuntime/>;
}
for (const id of ['a','b','select']) createRoot(document.createElement('div')).render(<Controller id={id}/>);
function state(id,width,placement='floating',height=160){return {scopeId:id,chats:[],folders:[],sections:[],messages:[],view:'home',activeChatId:null,speech:{messageId:null,status:'idle'},confirmations:[],widget:{instanceId:id,projectId:'clock',layout:{placement,width,height},palette:{'--bg-primary':'white','--text-primary':'black','--font-ui':'400 14px/1.5 sans-serif','--accent':'rgb(20, 50, 80)','--accent-contrast':'white','--text-muted':'rgb(60, 90, 120)','--border-input':'rgb(190, 200, 210)','--text-secondary':'rgb(30, 45, 70)'}}}}
const a=state('a',120),b=state('b',320),select=state('select',120,'top',22);b.labels={};b.generation='reasoning';window.failures=[];
const workspace = {
  state: b, onAction() {},
  async onRequest(request, context) {
    if (request.operation !== 'runAgent' || request.params.input !== 'fixture') throw new Error('unexpected_request');
    context.onProgress({ type:'text', text:'streaming' });
    await new Promise(resolve => { window.finishAgent = resolve; });
    return {text:'completed',aborted:false};
  },
};
window.chatter = {
  subscribe(cb){cb(b);return ()=>{}},
  runAgent(params,onProgress){return workspace.onRequest({operation:'runAgent',params},{onProgress})},
};
function App(){const[key,setKey]=React.useState(0),[visible,setVisible]=React.useState(true),[height,setHeight]=React.useState(160),[fit,setFit]=React.useState(true);window.setFit=setFit;window.heights??=[];window.restart=()=>setKey(k=>k+1);window.setVisible=setVisible;return <><div data-id="a" style={{width:120,height}}><SpanningCard key={key} scope="fixture" instanceId="a" fitContent={fit} onContentHeight={h=>{window.heights.push(h);setHeight(h)}} project={project} state={a} visible={visible} onFailure={e=>window.failures.push(e)}/></div><div data-id="b" style={{width:320,height:160}}><EmbeddedWidget scope="fixture" instanceId="b" bridge={workspace} project={project} state={b} visible onFailure={e=>window.failures.push(e)}/></div><div data-id="select" style={{width:120,height:22}}><EmbeddedWidget scope="fixture" instanceId="select" project={project} state={select} visible onFailure={e=>window.failures.push(e)}/></div><button id="outside" style={{position:"absolute",top:20,right:20}}>Outside</button></>};createRoot(document.getElementById('root')).render(<App/>);
`,
);
await build({
  configFile: false,
  root: directory,
  base: "./",
  plugins: [widgetSdkPlugin(), {
    name: "check-unbundled-widget-sdk",
    transform(code, id) {
      // Dev serves the SDK directly. The renderer's production build can hide a stray CommonJS import.
      if (id === "\0widget-sdk")
        assert.ok(!/\brequire\s*\(/.test(code), "Widget SDK must run without Node require in Vite dev");
    },
  }],
  logLevel: "error",
  resolve: {
    alias: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"].map(
      (name) => ({
        find: new RegExp("^" + name.replaceAll("/", "\\/") + "$"),
        replacement: require.resolve(name),
      }),
    ),
  },
  build: {
    outDir: path.join(directory, "out"),
    minify: false,
    rollupOptions: {
      onwarn(warning: any, warn: any) {
        if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
      },
    },
  },
});
for (const name of [
  "embedded-widgets",
  "appearance-project",
  "appearance-fields",
  "theme-storage",
  "theme-storage-types",
]) {
  const source = fs.readFileSync(
    path.join(desktop, "src/main/" + name + ".ts"),
    "utf8",
  );
  let compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  compiled = compiled.replace(
    'require("typescript")',
    "require(" + JSON.stringify(require.resolve("typescript")) + ")",
  );
  fs.writeFileSync(path.join(directory, name + ".js"), compiled);
}
fs.writeFileSync(
  path.join(directory, "preload.cjs"),
  `
const{contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('electronAPI',{prepareEmbeddedWidget:async p=>({...await ipcRenderer.invoke('prepare',p),channelPeer:p.instanceId,widget:{instanceId:p.instanceId,projectId:'clock',name:'Clock'}}),embeddedWidgetStorage:(token,request)=>ipcRenderer.invoke('storage',token,request),releaseEmbeddedWidget:token=>ipcRenderer.invoke('release',token),onEmbeddedWidgetStorage:cb=>{const f=(_e,value)=>cb(value);ipcRenderer.on('widgets:storage-changed',f);return()=>ipcRenderer.removeListener('widgets:storage-changed',f)}});
`,
);
fs.writeFileSync(
  path.join(directory, "main.cjs"),
  `
const assert=require('node:assert/strict'),path=require('node:path');const{app,BrowserWindow,protocol,ipcMain}=require('electron');
const{EmbeddedWidgets}=require('./embedded-widgets'),{ThemeStorage}=require('./theme-storage');
app.setPath('userData',path.join(__dirname,'user-data'));app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{scheme:'chatter-widget',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
const project=${JSON.stringify(project)};
process.on('uncaughtException',error=>{console.error(error);app.exit(1)});
const deadline=setTimeout(()=>{console.error('test deadline');app.exit(1)},20000);
app.whenReady().then(async()=>{
 const manager=new EmbeddedWidgets(new ThemeStorage(path.join(__dirname,'storage')),()=>({data:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQEBAKSc0gAAAABJRU5ErkJggg==','base64'),mimeType:'image/png'}));protocol.handle('chatter-widget',r=>manager.response(r.url));
 ipcMain.handle('prepare',(e,p)=>manager.prepare(e.sender,project,'widget-test-'+p.instanceId,{scope:p.scope,instanceId:p.instanceId,projectId:'clock',name:'Clock'}));ipcMain.handle('storage',(e,t,r)=>manager.storageRequest(e.sender,t,r));ipcMain.handle('release',(e,t)=>manager.release(e.sender,t));
 const win=new BrowserWindow({show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
 win.webContents.on('console-message',(_e,level,message)=>{if(level>=2)console.error('renderer:',message)});
 const js=source=>win.webContents.executeJavaScript(source),wait=async(source)=>{const end=Date.now()+10000;while(Date.now()<end){if(await js(source))return;await new Promise(r=>setTimeout(r,25));}throw Error('wait failed: '+source+' errors='+await js('JSON.stringify(window.failures)'))};
 const q=id=>'document.querySelector('+JSON.stringify('[data-id="'+id+'"] [data-embedded-widget]')+')?.shadowRoot';
 try{
 await win.loadFile(path.join(__dirname,'out/index.html'));
 await wait(q('a')+'?.querySelector("[data-counter]")?.textContent==="0" && '+q('b')+'?.querySelector("[data-counter]")?.textContent==="0"');
 assert(await js(q('a')+'.textContent.includes("Readings")'), 'view renders the controller snapshot');
 await wait(q('a')+'.host.clientHeight > 14');
 assert.deepEqual(await js('window.readFields()'), ['clock','face']);
 await js('window.setSplit(true)');
 await wait(q('copy')+'?.querySelector("[data-counter]")?.textContent==="0"');
 await js('window.setSplit(false)');
 await wait('!'+q('copy'));
 assert.deepEqual(await js('window.readFields()'), ['clock','face'], 'removing the second display preserves both fields');
 await wait(q('a')+'.querySelector("[data-asset]").naturalWidth===1');
 await wait(q('b')+'.querySelector("[data-file]")?.textContent==="File"');
 await wait(q('b')+'.querySelectorAll(".chatter-sortable--grid [data-drag-handle]").length===2');

 await js(q('b')+'.querySelector("[data-run-agent]").click()');
 await wait(q('b')+'.querySelector("[data-agent]").textContent==="streaming"');
 assert.equal(await js(q('b')+'.querySelector("[data-agent]").dataset.status'),'reasoning');
 await js('window.finishAgent()');
 await wait(q('b')+'.querySelector(".chatter-markdown strong")?.textContent==="Ready" && !!'+q('b')+'.querySelector(".chatter-message-images")');
 await wait('!!'+q('b')+'.querySelector(".chatter-message-list")');
 assert.equal(await js(q('b')+'.querySelector("[data-agent]").textContent'), 'completed', 'loading optional components preserves SDK state');

 const selectRoot=q('select'), trigger=selectRoot+'.querySelector("[aria-haspopup=listbox]")';
 const menu=selectRoot+'.querySelector(":popover-open")';
 await wait(trigger+'?.textContent.trim()==="Auto"');
 assert((await js(trigger+'.getBoundingClientRect().height'))<=22);
 await js(trigger+'.focus()');
 win.focus();win.webContents.focus();
 const key=keyCode=>{
   win.webContents.sendInputEvent({type:'keyDown',keyCode});
   win.webContents.sendInputEvent({type:'keyUp',keyCode});
 };
 key('Down');
 await wait(selectRoot+'.activeElement?.textContent==="Auto"');
 assert((await js(menu+'.getBoundingClientRect().height'))>22,'top-layer menu escapes the widget clip');
 key('Down');
 await wait(selectRoot+'.activeElement?.textContent==="Quiet"');
 key('Enter');
 await wait(trigger+'.textContent.trim()==="Quiet"');
 await wait(selectRoot+'.activeElement==='+trigger);
 key('Down');
 await wait(trigger+'.getAttribute("aria-expanded")==="true"');
 const outside=await js('document.querySelector("#outside").getBoundingClientRect().toJSON()');
 const click={x:Math.floor(outside.left+outside.width/2),y:Math.floor(outside.top+outside.height/2),button:'left',clickCount:1};
 win.webContents.sendInputEvent({type:'mouseDown',...click});
 win.webContents.sendInputEvent({type:'mouseUp',...click});
 await wait(trigger+'.getAttribute("aria-expanded")==="false"');
 await js(trigger+'.click()');
 await wait(trigger+'.getAttribute("aria-expanded")==="true"');
 key('Escape');
 await wait(trigger+'.getAttribute("aria-expanded")==="false"');
 await wait(selectRoot+'.activeElement==='+trigger);

 assert.equal(await js('document.querySelectorAll("iframe").length'),0);
 assert.equal(await js('JSON.stringify(window.failures)'),'[]');
 assert.equal(await js('getComputedStyle('+q('a')+'.querySelector(".compact")).display'),'none');
 assert.notEqual(await js('getComputedStyle('+q('b')+'.querySelector(".compact")).display'),'none');
 assert.notEqual(await js('getComputedStyle(document.body).backgroundColor'),'rgb(200, 220, 240)');
 await wait('window.heights.at(-1)>=Math.ceil('+q('a')+'.querySelector("main").getBoundingClientRect().height)');
 const natural=await js('window.heights.at(-1)');assert(natural>0&&natural<300);
 assert.equal(await js('getComputedStyle('+q('a')+'.querySelector("[data-counter]")).backgroundColor'),'rgb(20, 50, 80)');
 assert.equal(await js('getComputedStyle('+q('a')+'.querySelector("[data-counter]")).color'),'rgb(180, 0, 0)','custom class overrides optional native presentation');
 assert.equal(await js(q('a')+'.querySelector("[data-widget-layout]").dataset.widgetLayout'),'vertical');
 assert.equal(await js(q('b')+'.querySelector("[data-widget-layout]").dataset.widgetLayout'),'card');
 await js(q('a')+'.querySelector("button").click()');await wait(q('a')+'.querySelector("button").textContent==="1"');
 assert.equal(await js(q('b')+'.querySelector("button").textContent'),'0');
 await wait('window.heights.at(-1)>='+(natural+130));
 await js(q('a')+'.querySelector("[role=switch]").click()');await wait('window.heights.at(-1)<='+(natural+1));
 await js('window.setFit(false)');await new Promise(r=>setTimeout(r,60));const measurements=await js('window.heights.length');
 await js(q('a')+'.querySelector("button").click()');await wait(q('a')+'.querySelector("button").textContent==="1"');
 await new Promise(r=>setTimeout(r,60));assert.equal(await js('window.heights.length'),measurements,'fixed viewport does not resize to contents');
 await js('window.setFit(true)');await wait('window.heights.at(-1)>='+(natural+130));
 await new Promise(r=>setTimeout(r,250));
 await js('window.restart()');await wait(q('a')+'?.querySelector("button")?.textContent==="1"');
 await js('window.setVisible(false)');await new Promise(r=>setTimeout(r,100));const before=await js(q('a')+'.querySelector("[data-clock]").textContent');
 await new Promise(r=>setTimeout(r,150));assert.equal(await js(q('a')+'.querySelector("[data-clock]").textContent'),before);
 await js('window.setVisible(true)');await wait(q('a')+'.querySelector("[data-clock]").textContent!=='+JSON.stringify(before));
 assert.equal(await js('JSON.stringify(window.failures)'),'[]');
 console.log('PASS real Electron DOM: two independent SDK instances, storage survives remount, Shadow CSS/container media, shared React/framer-motion, visibility pause, local assets and no iframe/native widget views under production-style CSP, optional native components, keyboard and unclipped Select, custom styles, content height growth/shrink and fixed sizing');
 clearTimeout(deadline);manager.releaseOwner(win.webContents);win.destroy();app.exit(0);
 }catch(error){console.error(error);console.error(await js('document.body.innerHTML'));app.exit(1)}
}).catch(error=>{console.error(error);app.exit(1)});
`,
);
const child = spawn(require("electron"), [path.join(directory, "main.cjs")], {
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", (s) => (output += s));
child.stderr.on("data", (s) => (output += s));
const deadline = setTimeout(() => child.kill(), 25000);
const code = await new Promise((resolve, reject) => {
  child.on("error", reject);
  child.on("exit", resolve);
});
clearTimeout(deadline);
assert.equal(code, 0, output);
console.log(
  output
    .split("\n")
    .filter((line) => line.includes("PASS"))
    .join("\n"),
);
