import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url), ts = require('typescript');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-renderer-recovery-'));
fs.writeFileSync(path.join(directory, 'recovery.cjs'), ts.transpileModule(
  fs.readFileSync(new URL('../src/main/renderer-recovery.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText);
fs.writeFileSync(path.join(directory, 'preload.cjs'), ts.transpileModule(
  fs.readFileSync(new URL('../src/main/native-widget-preload.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText);
fs.writeFileSync(path.join(directory, 'main.cjs'), `
const assert=require('node:assert/strict');
const {app,BrowserWindow}=require('electron');
const {RendererRecovery}=require('./recovery.cjs');
app.setPath('userData',require('node:path').join(__dirname,'user-data'));
app.commandLine.appendSwitch('disable-gpu');
const deadline=setTimeout(()=>{console.error('recovery test timed out');app.exit(1)},15000);
app.whenReady().then(()=>{
 const window=new BrowserWindow({show:false,webPreferences:{preload:require('node:path').join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false}});
 let loads=0,failures=0;
 const recovery=new RendererRecovery(window.webContents,{
  intervalMs:100,
  onRecovery:state=>{failures++;assert.equal(state.safeMode,true);console.log('RECOVERY',state.reason)},
 });
 window.webContents.on('did-finish-load',()=>{
  loads++;
  if(loads===1){
   recovery.watch();
   setTimeout(()=>{
    assert.equal(failures,0,'healthy hidden widget should respond via preload');
    void window.webContents.executeJavaScript('setTimeout(()=>{while(true){}},0);void 0').catch(()=>{});
   },900);
  }else if(loads===2){
   setTimeout(async()=>{
    try{
     assert.equal(await window.webContents.executeJavaScript('1+1'),2);
     assert.equal(recovery.getState().safeMode,true);assert.equal(failures,1);
     recovery.dispose();clearTimeout(deadline);window.destroy();
     console.log('PASS real Electron: blocked renderer terminated, same window reloaded in safe mode and responsive again');app.exit(0);
    }catch(error){console.error(error);app.exit(1)}
   },150);
  }
 });
 void window.loadURL('data:text/html,<html><body>Recovery fixture</body></html>');
}).catch(error=>{console.error(error);app.exit(1)});
`);
const child=spawn(require('electron'),[path.join(directory,'main.cjs')],{windowsHide:true,stdio:['ignore','pipe','pipe']});
let output='';child.stdout.on('data',chunk=>{output+=chunk});child.stderr.on('data',chunk=>{output+=chunk});
const deadline=setTimeout(()=>child.kill(),20000);
const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve)});
clearTimeout(deadline);
assert.equal(code,0,output);
assert.match(output,/PASS real Electron/);
console.log(output.split('\n').filter(line=>/RECOVERY|PASS/.test(line)).join('\n'));
