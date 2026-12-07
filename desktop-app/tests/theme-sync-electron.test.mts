import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-theme-sync-'));
const source = fs.readFileSync(new URL('../src/renderer/lib/theme.ts', import.meta.url), 'utf8');
const theme = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
fs.writeFileSync(path.join(directory, 'theme.json'), JSON.stringify(theme));
fs.writeFileSync(path.join(directory, 'index.html'), '<!doctype html><style>:root{--surface:white}[data-theme=dark]{--surface:black}body{background:var(--surface)}</style>');
fs.writeFileSync(path.join(directory, 'main.cjs'), `
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {app,BrowserWindow,nativeTheme}=require('electron');
app.setPath('userData',path.join(__dirname,'profile'));
app.on('window-all-closed',()=>{});
const timeout=setTimeout(()=>app.exit(2),15000);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function run(){
  await app.whenReady();
  const windows=[];
  const script=JSON.parse(fs.readFileSync(path.join(__dirname,'theme.json'),'utf8'));
  for(let i=0;i<2;i++){
    const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
    windows.push(win);
    await win.loadFile(path.join(__dirname,'index.html'),{query:{window:String(i)}});
    await win.webContents.executeJavaScript('(()=>{const exports={};'+script+';window.theme=exports;window.events=[];window.addEventListener(exports.THEME_CHANGE_EVENT,e=>events.push(e.detail));exports.initializeTheme();exports.initializeTheme();})()');
  }
  const [main,widget]=windows.map(w=>w.webContents);
  const state=c=>c.executeJavaScript('({theme:document.documentElement.dataset.theme,scheme:document.documentElement.style.colorScheme,color:getComputedStyle(document.body).backgroundColor,events:window.events.length})');
  async function expect(theme){
    for(let i=0;i<80;i++){
      const values=await Promise.all([state(main),state(widget)]);
      if(values.every(s=>s.theme===theme&&s.scheme===theme&&s.color===(theme==='dark'?'rgb(0, 0, 0)':'rgb(255, 255, 255)')))return values;
      await delay(25);
    }
    assert.fail('theme did not synchronize '+JSON.stringify(await Promise.all([state(main),state(widget)])));
  }
  await main.executeJavaScript("theme.setThemePreference('light')");
  await expect('light');
  let before=await state(widget);
  await main.executeJavaScript("theme.setThemePreference('dark')");
  let after=(await expect('dark'))[1];
  assert.equal(after.events,before.events+1,'one theme event even after repeated initialization');
  await main.executeJavaScript("theme.setThemePreference('light')");
  await expect('light');
  // A preference changed by another renderer must propagate in either direction.
  await widget.executeJavaScript("theme.setThemePreference('dark')");
  await expect('dark');
  // Choose boundaries around the current time without relying on the machine time zone.
  await main.executeJavaScript("(()=>{const minute=new Date().getHours()*60+new Date().getMinutes();const hhmm=n=>{n=(n+1440)%1440;return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')};window.lightSchedule={light:hhmm(minute-60),dark:hhmm(minute+60)};window.darkSchedule={light:hhmm(minute+60),dark:hhmm(minute-60)};theme.setThemeSchedule(lightSchedule);theme.setThemePreference('schedule')})()");
  await expect('light');
  await main.executeJavaScript("theme.setThemeSchedule(darkSchedule)");
  await expect('dark');
  nativeTheme.themeSource='light';
  await main.executeJavaScript("theme.setThemePreference('system')");
  await expect('light');
  nativeTheme.themeSource='dark';
  await expect('dark');
  before=await state(widget);
  await main.executeJavaScript("localStorage.setItem('unrelated','value')");
  await delay(100);
  assert.equal((await state(widget)).events,before.events,'unrelated storage does not change the theme');
  await main.executeJavaScript("localStorage.clear()");
  await expect('dark');
  console.log('PASS cross-window themes: light/dark, bidirectional updates, schedule changes, system changes, CSS variables and duplicate initialization');
  for(const win of windows)win.destroy();
}
run().then(()=>{clearTimeout(timeout);app.exit(0)},e=>{console.error(e);app.exit(1)});
`);
try {
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(require('electron'), [path.join(directory, 'main.cjs')], {
      windowsHide: true,
      env: environment,
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.once('error', reject);
    child.once('close', code => resolve({ code, output }));
  });
  assert.equal(result.code, 0, result.output);
  console.log(result.output.split('\n').filter(line => line.includes('PASS')).join('\n'));
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
