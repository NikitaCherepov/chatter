import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const backendRequire=createRequire(new URL('../../backend-api/package.json',import.meta.url));
const Ajv=backendRequire('ajv');
function load(file:string,modules:Record<string,any>,extra:Record<string,any>={}){
 const exports:any={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,{exports,require:(name:string)=>modules[name]??{},setTimeout,clearTimeout,AbortController,Map,Set,console,__dirname:'test',...extra});return exports;
}
let requests:any[]=[];
const schema={type:'object',properties:{level:{type:'number',minimum:0,maximum:1}},required:['level'],additionalProperties:false};
const manifest={registrationId:'one',tools:[{name:'light',parameters:schema}]};
const backend=load('../../backend-api/src/services/tools/theme-tools.ts',{
 '../mcp/input-schema.js':{compileMcpInputSchema:(s:any)=>new Ajv().compile(s)},
 '../../ws-clients.js':{sendIpcToDesktop:async(userId:any,kind:any,payload:any)=>{requests.push({userId,kind,...payload});return payload.action==='list'?manifest:{level:payload.args.level};}}
});
const registry=load('../src/main/custom-tool-registration.ts',{});
const definitions=[{name:'light',description:'untrusted text',parameters:schema}];
const count=await registry.dispatchCustomTool([{registration:{definitions}}],12,{action:'count'});
assert.equal(count,1);
assert.match(backend.themeToolHint(count),/1.*list_theme_tools/);
assert.equal(await registry.dispatchCustomTool([],12,{action:'count'}),0);
for(const invalid of [0,65,1.5,'1',definitions,undefined]) assert.equal(backend.themeToolHint(invalid),'');
const context={userId:7,chatId:12};
assert.deepEqual(JSON.parse(await backend.listThemeTools.handler({},context)),manifest);
requests=[];
assert.deepEqual(JSON.parse(await backend.callThemeTool.handler({registrationId:'one',name:'light',args:{level:0.4}},context)),{level:0.4});
assert.equal(requests.at(-1).chatId,12);assert.equal(requests.at(-1).userId,7);
requests=[];
assert.equal(JSON.parse(await backend.callThemeTool.handler({registrationId:'one',name:'light',args:{level:2}},context)).error,'theme_tool_invalid_arguments');
assert.equal(requests.some(r=>r.action==='call'),false);
assert.equal(JSON.parse(await backend.callThemeTool.handler({registrationId:'old',name:'light',args:{level:0.4}},context)).error,'theme_tool_unavailable');
let cleanup:any,handler:any,disposed=false,signal:any;
const sdk=load('../src/interactive/custom-tools-sdk.ts',{'react':{useRef:(current:any)=>({current}),useEffect:(fn:any)=>{cleanup=fn();}}},{window:{chatter:{registerTools:(_defs:any,fn:any)=>{handler=fn;return()=>{disposed=true;};}}}});
sdk.useThemeTools([{name:'light',description:'Light',parameters:schema,execute:(_args:any,context:any)=>{signal=context.signal;return new Promise(resolve=>signal.addEventListener('abort',()=>resolve('aborted')));}}]);
const running=handler('light',{level:1},{id:'r',chatId:12});
assert.equal(signal.aborted,false);
await handler('',{},{id:'r',cancelled:true});
assert.equal(signal.aborted,true);assert.equal(await running,'aborted');
cleanup();assert.equal(disposed,true);
const main=load('../src/main/interactive-preview.ts',{'./appearance-shell-types':require('../src/main/appearance-shell-types.ts'),'node:path':require('node:path'),'node:crypto':require('node:crypto')});
const host=new main.InteractivePreviews('unused'),owner={};
let sent:any;
const entry={id:'entry',owner,visible:true,runtimeVisible:true,ready:true,appearance:{state:{scopeId:'account',activeChatId:12}},view:{webContents:{send:(channel:any,call:any)=>{sent={channel,call};},isDestroyed:()=>false}}};
host.entries.set('entry',entry);host.customTools.set('entry',{registrationId:manifest.registrationId,definitions:manifest.tools});
assert.equal(JSON.stringify(await host.requestCustomTool(owner,{chatId:12,action:'list'})),JSON.stringify(manifest));
await assert.rejects(host.requestCustomTool({}, {chatId:12,action:'list'}),/unavailable/);
await assert.rejects(host.requestCustomTool(owner,{chatId:13,action:'list'}),/unavailable/);
await assert.rejects(host.requestCustomTool(owner,{chatId:12,action:'call',registrationId:'old',name:'light'}),/unavailable/);
const pending=host.requestCustomTool(owner,{chatId:12,action:'call',registrationId:'one',name:'light',args:{level:0.5}});
assert.equal(sent.channel,'appearance-shell:custom-tool-call');
host.cancelCustomTools('entry');await assert.rejects(pending,/scope_changed/);
assert.equal(sent.channel,'appearance-shell:custom-tool-cancel');
entry.runtimeVisible=false;await assert.rejects(host.requestCustomTool(owner,{chatId:12,action:'list'}),/unavailable/);
console.log('PASS: custom tool discovery, schema validation, chat/owner/visibility routing, stale registrations and SDK cancellation');
