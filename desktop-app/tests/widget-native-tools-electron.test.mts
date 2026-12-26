
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-widget-tools-'));
for (const name of ['custom-tool-registration', 'extension-channels', 'widget-native-tools', 'theme-tool-hosts', 'tool-surfaces-types']) {
  const source = fs.readFileSync(new URL('../src/main/' + name + '.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  fs.writeFileSync(path.join(directory, name + '.js'), compiled.outputText);
}

fs.writeFileSync(path.join(directory, 'main.cjs'), `
const assert=require('node:assert/strict');
const path=require('node:path');
const {app,BrowserWindow,View}=require('electron');
const {WidgetNativeTools}=require('./widget-native-tools');
const {ThemeToolHosts}=require('./theme-tool-hosts');
const {dispatchCustomTool}=require('./custom-tool-registration');
app.setPath('userData',path.join(__dirname,'user-data'));
app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async()=>{
  const window=new BrowserWindow({show:false,width:640,height:480});
  const other=new BrowserWindow({show:false});
  // Exercise actual Electron child views without bringing the test application to the foreground.
  window.isVisible=()=>true;
  const owner=window.webContents, outsider=other.webContents, events=[];
  owner.send=(_channel,event)=>events.push(event);
  const hosts=new ThemeToolHosts({load:contents=>contents.loadURL('data:text/html,test'),browser:()=>null,openExternal(){}});
  const {ExtensionChannels}=require('./extension-channels');
  const native=new WidgetNativeTools(hosts,new ExtensionChannels());
  const account='account-fixture';
  const chat=17;
  const states={
    scopeId:account,
    catalog:[{id:'map',available:true,embedded:true,context:'account'}],
    instances:[{id:'map',toolId:'map',chatId:null,presentation:'theme',minimized:false,order:1}],
  };
  const ctx=(instanceId,chatId,visible=true)=>({
    scopeId:JSON.stringify([account,instanceId,'workspace']),viewId:'view-fixture',chatId,tools:states,visible,
  });
  const register=(token,name,registrationId=token,sender=owner)=>native.message(sender,token,{
    channel:'appearance-shell:custom-tools',value:{registrationId,definitions:[{name,description:name,parameters:{type:'object',properties:{}}}]},
  });
  const context=(token,chatId,visible=true,instanceId=token)=>native.message(owner,token,{channel:'context',value:ctx(instanceId,chatId,visible)});
  const source=(chatId=chat)=>native.sources(account,chatId);
  const request=(payload,chatId=chat)=>dispatchCustomTool(source(chatId),chatId,payload);
  const definition={name:'shared',description:'Shared shell tool',parameters:{type:'object',properties:{}}};
  const shell={key:'shell',registration:{registrationId:'shell-version',definitions:[definition]},call:async()=> 'shell'};

  // A desktop theme keeps its channel in the tray without exposing hidden tools.
  const controller='effect:demo';
  native.attach(owner,controller,true,{scope:account,instanceId:controller});
  context(controller,null);
  register(controller,'background','demo');
  const listChannels=()=>{
    native.message(owner,controller,{channel:'appearance-shell:channel',value:{type:'list',id:'list'}});
    return events.pop().value;
  };
  assert.equal(source().length,1);
  native.setDesktopControllers([controller]);
  native.updateWindow(owner,false);
  assert.deepEqual(listChannels().result,[]);
  assert.equal(source().length,0);
  native.setDesktopControllers([]);
  assert.equal(listChannels().error,'channel_unavailable');
  native.updateWindow(owner,true);
  assert.equal(source().length,1);
  native.release(controller);

  // A separate card can keep a widget's controller reachable without granting
  // desktop effects or enabling commands in the hidden main window.
  const identity={scope:account,instanceId:'card',projectId:'test',name:'test'};
  native.attach(owner,controller,false,identity);
  context(controller,null,true,'card');
  register(controller,'background','demo');
  native.attach(outsider,'card-view',true,identity);
  const showCard=visible=>native.message(outsider,'card-view',{channel:'context',value:ctx('card',null,visible)});
  showCard(true);
  assert.deepEqual(listChannels().result,[]);
  assert.equal(source().length,0);
  showCard(false);
  assert.equal(listChannels().error,'channel_unavailable');
  native.release('card-view');
  native.release(controller);

  native.attach(owner,'one',true,{scope:account,instanceId:'one'});
  native.attach(owner,'two',true,{scope:account,instanceId:'two'});
  register('one','shared');
  register('two','widgetOnly');
  context('one',chat,true,'wrong-instance');
  context('two',chat);
  assert.deepEqual(source().map(x=>x.registration.registrationId),['two']);
  context('one',chat);
  register('one','hijacked','spoof',outsider);
  register('fake-token','hijacked');
  const discovered=await dispatchCustomTool([shell,...source()],chat,{action:'list'});
  assert.deepEqual(discovered.tools.map(x=>x.name),['shared','widgetOnly']);
  assert.equal(await dispatchCustomTool([shell,...source()],chat,{action:'call',registrationId:discovered.registrationId,name:'shared',args:{}}),'shell');
  const waiting=dispatchCustomTool([shell,...source()],chat,{action:'call',registrationId:discovered.registrationId,name:'widgetOnly',args:{value:1}});
  const sent=events.at(-1);
  assert.equal(sent.token,'two');
  assert.equal(sent.channel,'appearance-shell:custom-tool-call');
  assert.equal(sent.value.chatId,chat);
  const result={channel:'appearance-shell:custom-tool-result',value:{id:sent.value.id,result:{ok:true}}};
  native.message(outsider,'two',result);
  native.message(owner,'one',result);
  native.message(owner,'two',result);
  assert.deepEqual(await waiting,{ok:true});

  const manifest=await request({action:'list'});
  const pending=request({action:'call',registrationId:manifest.registrationId,name:'widgetOnly',args:{}});
  const rejected=assert.rejects(pending,/theme_tool_scope_changed/);
  context('two',chat+1);
  await rejected;
  assert.equal(events.at(-1).token,'two');
  assert.equal(events.at(-1).channel,'appearance-shell:custom-tool-cancel');
  assert.deepEqual(source().map(x=>x.registration.registrationId),['one','two']);
  assert.deepEqual(native.sources('another-account',chat),[]);
  native.attach(outsider,'desktop',true,{scope:account,instanceId:'desktop'});
  native.attach(outsider,'draft',true,{scope:account,instanceId:'draft'},false);
  for (const token of ['desktop','draft']) {
    register(token,token,token,outsider);
    native.message(outsider,token,{channel:'context',value:ctx(token,null)});
  }
  assert.equal(await request({action:'count'}),3);
  const remote=await request({action:'list'},chat+2);
  await assert.rejects(request({action:'call',registrationId:remote.registrationId,name:'desktop',args:{}}),/theme_tool_unavailable/);
  const received=[];
  outsider.send=(_channel,event)=>received.push(event);
  const desktopCall=request({action:'call',registrationId:remote.registrationId,name:'desktop',args:{}},chat+2);
  assert.equal(received[0].value.chatId,chat+2);
  const cancelled=assert.rejects(desktopCall,/theme_tool_scope_changed/);
  native.cancelAccount(account);
  await cancelled;
  native.updateWindow(outsider,false);
  assert.equal(await request({action:'count'}),2);
  native.release('desktop');
  native.release('draft');
  await assert.rejects(request({action:'call',registrationId:manifest.registrationId,name:'shared',args:{}}),/theme_tool_unavailable/);
  native.updateWindow(owner,false);
  assert.deepEqual(source(),[]);
  native.updateWindow(owner,true);
  context('two',chat);

  const rect={x:22,y:30,width:120,height:50}, clip={x:30,y:31,width:100,height:40};
  const placement={id:'map',scopeId:account,bounds:rect,clip,visible:true};
  const place=(token,value=placement)=>native.message(owner,token,{channel:'appearance-shell:tool-place',value});
  place('one',{...placement,scopeId:'wrong-account'});
  assert.equal(window.contentView.children.length,0);
  place('one');
  place('two');
  assert.equal(window.contentView.children.length,2);
  assert.deepEqual(window.contentView.children[0].getBounds(),clip);
  const until=async predicate=>{
    const timeout=Date.now()+5000;
    while(!predicate()){
      if(Date.now()>timeout)throw Error('Missing native surface status: '+JSON.stringify(events));
      await new Promise(resolve=>setTimeout(resolve,25));
    }
  };
  const status=token=>events.findLast(event=>event.token===token&&event.channel==='appearance-shell:tool-status')?.value;
  await until(()=>status('one')?.ready===true&&status('two')?.error==='tool_slot_busy');
  const shellParent=new View();
  window.contentView.addChildView(shellParent);
  hosts.place('shell-native',owner,window,shellParent,states,placement,1);
  await until(()=>status('one')?.error==='tool_slot_busy');
  hosts.release('shell-native');
  await until(()=>status('one')?.ready===true);
  context('one',chat,false);
  await until(()=>status('two')?.ready===true);
  context('one',chat);
  await until(()=>status('one')?.ready===true&&status('two')?.error==='tool_slot_busy');
  native.release('one');
  assert.deepEqual(source().map(x=>x.registration.registrationId),['two']);
  native.release('two');
  assert.equal(window.contentView.children.length,1);
  console.log('PASS real Electron widget tools: account, token and chat scoping, aggregation, cancellation, native clipping and viewport arbitration');
  window.destroy();
  other.destroy();
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
`);

const child = spawn(require('electron'), [path.join(directory, 'main.cjs')], {
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', chunk => { output += chunk; });
child.stderr.on('data', chunk => { output += chunk; });
const deadline = setTimeout(() => child.kill(), 20000);
const code = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', resolve);
});
clearTimeout(deadline);
assert.equal(code, 0, output);
console.log(output.trim());

