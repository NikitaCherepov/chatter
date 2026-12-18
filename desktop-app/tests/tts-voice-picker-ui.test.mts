import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const require=createRequire(import.meta.url),{build}=require('vite');
const desktop=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'chatter-voice-picker-'));
const source=(name:string)=>JSON.stringify(path.join(desktop,'src/renderer',name).replaceAll('\\','/'));
fs.writeFileSync(path.join(directory,'index.html'),'<html data-theme="dark"><div id="root"></div><script type="module" src="/app.tsx"></script></html>');
fs.writeFileSync(path.join(directory,'app.tsx'),`
import React from 'react';import {createRoot} from 'react-dom/client';import {Toaster} from 'sonner';
import {TtsVoicePicker} from ${source('components/TtsVoicePicker.tsx')};
import {MessageSpeechActions} from ${source('components/MessageSpeechActions.tsx')};
import {ttsSubscribe,ttsGetPlaybackState} from ${source('lib/tts.ts')};
import i18n from 'i18next';import {initReactI18next} from 'react-i18next';
import ru from ${source('i18n/locales/ru/translation.json')};import ${source('global.scss')};
import chatStyles from ${source('pages/ChatPage.module.scss')};import settingsStyles from ${source('components/SettingsModal.module.scss')};
i18n.use(initReactI18next).init({lng:'ru',resources:{ru:{translation:ru}},initImmediate:false,interpolation:{escapeValue:false}});
localStorage.setItem('chatter_tts_settings',JSON.stringify({modelId:'cartesia',voiceId:'nora',volume:.3,sfxVolume:.3}));
window.generations=[];window.replacements=0;window.fetch=async(url,input)=>{window.generations.push({url,body:JSON.parse(input.body)});return new Promise(resolve=>{window.failGeneration=()=>resolve(new Response(JSON.stringify({error:'fixture_failure'}),{status:500,headers:{'Content-Type':'application/json'}}))})};
const voices=[{id:'nora',name:'Nora',lang:'en',gender:'feminine',tagline:'Warm and soft',description:'Friendly, warm voice for everyday conversations.'},
{id:'olena',name:'Олена',lang:'uk',gender:'female',tagline:'Calm guide',description:'A warm, gentle Ukrainian voice.'},
{id:'amir',name:'Amir',lang:'ar',gender:'masculine',tagline:'Deep storyteller',description:'Deep, resonant and expressive narration.'},
{id:'leo',name:'Leo',lang:'de',gender:'masculine',description:'Energetic and lively voice.'},
{id:'alex',name:'Alex',lang:'en',gender:'gender_neutral',description:'Soft and peaceful.'},
{id:'unknown',name:'Without metadata',lang:''}];
function App(){const [voice,setVoice]=React.useState('nora'),[speech,setSpeech]=React.useState(ttsGetPlaybackState);React.useEffect(()=>ttsSubscribe((_id,state)=>setSpeech(state)),[]);window.selectedVoice=voice;
return <main style={{maxWidth:750,margin:'32px auto',padding:24,background:'var(--bg-secondary)',borderRadius:12}}><h2>Озвучка · Cartesia</h2><p style={{color:'var(--text-muted)',marginBottom:20}}>Выберите голос и прослушайте его перед использованием.</p>
<TtsVoicePicker voices={voices} value={voice} onChange={setVoice}><button className={settingsStyles.previewBtn} title="Прослушать">▶</button></TtsVoicePicker>
<hr style={{margin:'28px 0'}}/><p>Сохранённая озвучка сообщения</p><div style={{display:'flex',gap:8}}><MessageSpeechActions message={{id:1,role:'assistant',content:'Hello',audio:{url:'/saved.mp3',tts_type:'cartesia',voice_id:'old',source_text:'Hello'}}} playing={speech.messageId===1} className={chatStyles.playBtn} playingClassName={chatStyles.playBtnPlaying} onGenerated={()=>window.replacements++}/></div><Toaster/></main>}
createRoot(document.getElementById('root')).render(<App/>);`);
fs.writeFileSync(path.join(directory,'main.cjs'),`
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');const {app,BrowserWindow}=require('electron');app.setPath('userData',path.join(__dirname,'profile'));
let win;const sleep=ms=>new Promise(r=>setTimeout(r,ms));async function until(check,label){const start=Date.now();while(!await check()){if(Date.now()-start>12000)throw Error('Timed out: '+label);await sleep(20)}}
app.whenReady().then(async()=>{win=new BrowserWindow({show:false,opacity:0,skipTaskbar:true,width:940,height:700,webPreferences:{backgroundThrottling:false,contextIsolation:true,sandbox:true}});win.webContents.on('console-message',(_event,level,message)=>{if(level>=2)console.error('RENDERER',message)});await win.loadFile(path.join(__dirname,'dist/index.html'));win.showInactive();
const js=async code=>{try{return await win.webContents.executeJavaScript(code,true)}catch(e){console.error('SCRIPT',code);throw e}},click=selector=>js('document.querySelector('+JSON.stringify(selector)+').click()');
const choose=async(label,text)=>{await click('[aria-label="'+label+'"]');await js('(()=>{const b=[...document.querySelectorAll("[data-native-overlay] button")].find(b=>b.textContent.includes('+JSON.stringify(text)+'));if(!b)throw Error("option missing");b.click()})()');};
await until(()=>js('!!document.querySelector("[aria-label^=Язык]")'),'catalog ready');
assert(await js('document.body.textContent.includes("6 из 6 голосов")'));
fs.writeFileSync(${JSON.stringify(path.join(os.tmpdir(),'chatter-voice-picker-preview.png'))},(await win.webContents.capturePage()).toPNG());
await choose('Язык голоса','украинский');assert(await js('document.body.textContent.includes("1 из 6 голосов")'));assert.equal(await js('window.selectedVoice'),'nora','filters do not silently change the selected voice');
assert.equal(await js('document.querySelector("[aria-label^=Голос]")?.textContent.includes("Nora")'),true,'selected name survives exclusion from filtered results');
await choose('Тип голоса','Женский');await choose('Характер звучания','Тёплый');await choose('Голос','Олена');assert.equal(await js('window.selectedVoice'),'olena');
await js('[...document.querySelectorAll("button")].find(b=>b.textContent.includes("Сбросить фильтры")).click()');assert(await js('document.body.textContent.includes("6 из 6 голосов")'));assert.equal(await js('window.selectedVoice'),'olena');
await click('[aria-label="Голос"]');await js('(()=>{const input=document.querySelector("[data-native-overlay] input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"resonant");input.dispatchEvent(new Event("input",{bubbles:true}))})()');
await until(()=>js('[...document.querySelectorAll("[data-native-overlay] button")].length===1'),'description search');assert(await js('document.querySelector("[data-native-overlay]").textContent.includes("Amir")'));
await click('[aria-label="Голос"]');
assert(await js('!!document.querySelector("[aria-label^=Воспроизвести]")'));
await click('[aria-label="Перегенерировать озвучку выбранным голосом"]');await until(()=>js('window.generations.length===1'),'regeneration request');
assert.equal(await js('window.generations[0].body.voice_id'),'nora');assert.equal(await js('window.generations[0].body.message_id'),1);
assert(await js('document.querySelector("[aria-label^=Перегенерировать]").disabled'));
await js('window.failGeneration()');await until(()=>js('document.body.textContent.includes("Не удалось сгенерировать озвучку")'),'error feedback');assert.equal(await js('window.replacements'),0);
console.log('PASS: actual voice picker, language/type/character filters, descriptor search, retained selection, minimal speech controls and failed regeneration feedback');
}).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{win?.destroy();app.exit(process.exitCode??0)});
`);
try{
  await build({root:directory,base:'./',configFile:false,logLevel:'error',resolve:{alias:Object.fromEntries(['react','react-dom','i18next','react-i18next','sonner'].map(name=>[name,path.join(desktop,'node_modules',name)]))},build:{outDir:path.join(directory,'dist'),emptyOutDir:true}});
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[path.join(directory,'main.cjs')],{cwd:desktop,env,windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c);
  const code=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>child.kill(),45000);child.once('exit',code=>{clearTimeout(timeout);resolve(code)});child.once('error',reject)});process.stdout.write(output);assert.equal(code,0);
}finally{assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(directory,{recursive:true,force:true});}
