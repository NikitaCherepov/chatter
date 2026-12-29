import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { LocalAppearanceStore, openAppearanceWorkspace, saveAppearanceLocation, copyAppearanceWorkspace } = require('../src/main/local-appearance.ts');
const { newAppearance, parseAppearanceProfile, APPEARANCE_CAPABILITIES } = require('../src/main/appearance-schema.ts');
const { compileAppearanceProject } = require('../src/main/appearance-project.ts');
const ts = require('typescript');
const { zipSync, unzipSync } = require('fflate');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-local-themes-'));
try {
  const directory = path.join(temporary, 'themes');
  const store = new LocalAppearanceStore(directory);
  const styled = { ...newAppearance('scoped-style'), styles: '.dark .composer:focus-within { box-shadow: 0 2px 6px #140b3480; }' };
  const cssStore = new LocalAppearanceStore(path.join(temporary, 'native-css'));
  cssStore.writeDraft(styled);
  assert.deepEqual(cssStore.readDraft(styled.id), styled);
  cssStore.save(styled, true);
  const styledZip = cssStore.exportBundle(styled.id, { server: { revision: cssStore.load().appearance.profiles[0].revision } });
  const styledFiles = unzipSync(styledZip);
  assert.equal(Buffer.from(styledFiles['styles.css']).toString(), styled.styles);
  assert.equal(JSON.parse(Buffer.from(styledFiles['theme.json']).toString()).styles, undefined);
  assert.equal(cssStore.importBundle(styledZip).styles, styled.styles);
  const decorated = { ...styled, id: 'ivy', effectSource: 'export default function Ivy(){return <svg/>}' };
  cssStore.save(decorated, false);
  const ivyZip = cssStore.exportBundle(decorated.id);
  const ivyFiles = unzipSync(ivyZip);
  assert.equal(JSON.parse(Buffer.from(ivyFiles['theme.json']).toString()).effectSource, undefined);
  const ivyDraft = cssStore.importBundle(ivyZip);
  assert.equal(ivyDraft.effectSource, decorated.effectSource);
  assert.equal(cssStore.load().workspace.drafts.find(item => item.id === ivyDraft.id)?.hasEffectCode, true);
  assert.throws(() => parseAppearanceProfile({ ...decorated, effectAssets: ['../icon.png'] }));
  const { compileEffect } = require('../src/main/native-effect-frame.ts');
  for (const kind of ['appearance', 'shell']) assert.match(store.documentation(kind).readme, /docs\/live-wallpapers\.md/);
  const wallpaperDocs = fs.readFileSync(path.join(directory, 'docs/live-wallpapers.md'), 'utf8');
  const sample = wallpaperDocs.match(/^    import React[\s\S]*?^    }$/m)?.[0];
  assert(sample, 'the standalone wallpaper example is available in the generated workspace');
  const manifest = JSON.parse(wallpaperDocs.match(/^    \{"id":"dusk".*\}$/m)![0]);
  assert(parseAppearanceProfile({ ...manifest, effectSource: sample }).wallpaper);
  const wallpaper = await compileEffect(sample);
  assert.deepEqual(wallpaper.layers, ['WindowOverlay', 'DesktopWallpaper']);
  assert.ok(wallpaper.desktop && wallpaper.shared);
  assert.deepEqual(wallpaper.wallpaper, { only: true, controller: false });
  const mixed = await compileEffect(sample + '\nexport function SharedRuntime(){} export function Background(){}');
  assert.deepEqual(mixed.wallpaper, { only: false, controller: true });
  {
    const library = new LocalAppearanceStore(path.join(temporary, 'wallpaper-library'));
    library.save(styled, true);
    const profile = parseAppearanceProfile({ ...manifest, effectSource: sample });
    const applied = library.save(profile, true);
    assert.equal(applied.appearance.activeId, styled.id);
    assert.equal(applied.workspace.wallpaperId, profile.id);
    const select = (id?: string | null) => library.change({ action: 'wallpaper', id, revision: library.load().appearance.revision });
    assert.throws(() => select(styled.id), /appearance_kind_mismatch/);
    assert.equal(select(null).workspace.wallpaperId, null);
    assert.equal(select().workspace.wallpaperId, undefined);
    assert.equal(select(profile.id).appearance.activeId, styled.id);
    const layout = (mode: string) => library.change({ action: 'wallpaper-layout', mode, revision: library.load().appearance.revision });
    const assign = (displayId: string, id?: string | null) => library.change({
      action: 'wallpaper', displayId, id, revision: library.load().appearance.revision,
    });
    assert.throws(() => layout('other'), /appearance_invalid/);
    layout('separate');
    assert.throws(() => assign('__proto__', null), /appearance_invalid/);
    assign('-19', null);
    assign('2');
    assign('3', profile.id);
    layout('span');
    const savedLayout = new LocalAppearanceStore(library.directory).load().workspace;
    assert.equal(savedLayout.wallpaperMode, 'span');
    assert.deepEqual(layout('separate').workspace.wallpaperScreens, { '-19': null, '2': '', '3': profile.id });
    layout('mirror');
    assert.equal(new LocalAppearanceStore(library.directory).load().workspace.wallpaperId, profile.id);
    const deleted = library.change({ action: 'delete', id: profile.id, revision: library.load().appearance.revision });
    assert.equal(deleted.workspace.wallpaperId, null);
    assert.equal(deleted.appearance.activeId, styled.id);
  }
  assert.deepEqual((await compileEffect(decorated.effectSource)).layers, ['Foreground']);
  const fx = await compileEffect("import * as THREE from 'three'; import gsap from 'gsap'; import {motion} from 'framer-motion'; export function Background(){ return <motion.div>{gsap.version + THREE.REVISION}</motion.div> }");
  assert.deepEqual(fx.libraries.sort(), ['framer-motion', 'gsap', 'three']);
  assert.deepEqual(fx.layers, ['Background']);
  assert.equal(fx.runtime, false);
  const layered = await compileEffect("import { useActivity } from '@chatter/ui'; export function ContentOverlay(){} export function Runtime(){ useActivity(); return null }");
  assert.deepEqual(layered.libraries, []);
  assert.equal(layered.runtime, true);
  assert.deepEqual(layered.layers, ['ContentOverlay', 'WindowOverlay']);
  await assert.rejects(compileEffect("import './local'; export default () => null"), /effects\.tsx:1:\d+ File not found/);
  const modular = { ...styled, id: 'sky', effectSource: "export { Background } from './layers'", effectFiles: {
    'layers/index.tsx': "import React from 'react'; import { x } from '@/math.js'; export function Background(){return <svg width={x}/>}",
    'math.ts': "import data from './data.json'; export const x = data.x",
    'data.json': '{"x":42}',
  } };
  cssStore.writeDraft(modular);
  fs.writeFileSync(path.join(temporary, 'native-css/.drafts/sky/private.json'), '{}');
  assert.deepEqual(cssStore.readDraft(modular.id), modular);
  cssStore.save(cssStore.readDraft(modular.id), false);
  fs.writeFileSync(path.join(temporary, 'native-css/.drafts/sky/data.json'), '{"x":24}');
  assert.equal(cssStore.readDraft(modular.id).effectFiles['data.json'], '{"x":24}');
  const skyZip = cssStore.exportBundle(modular.id, { server: { revision: 1 } });
  assert.equal(unzipSync(skyZip)['private.json'], undefined);
  const sky = cssStore.importBundle(skyZip);
  assert.deepEqual(sky.effectFiles, modular.effectFiles);
  assert.deepEqual((await compileEffect(sky.effectSource, sky.effectFiles)).layers, ['Background']);
  for (const [source, error] of [
    ["import '../../outside'", /escapes the project/], ["import 'other'", /imports/],
    ["import('./other')", /imports/], ["export const broken = ;", /layers\/index\.tsx:1:/],
  ] as const) {
    await assert.rejects(compileEffect(sky.effectSource, { 'layers/index.tsx': source }), error);
  }
  const { parseEffectProject } = require('../src/main/appearance-project.ts');
  const files = Object.fromEntries(Array.from({ length: 255 }, (_, i) => [i + '.ts', '']));
  parseEffectProject('x'.repeat(1_500_000), files);
  assert.throws(() => parseEffectProject('x', { ...files, 'extra.ts': '' }), /appearance_project_limit/);
  assert.throws(() => parseEffectProject('x', { 'large.ts': 'x'.repeat(1_500_000) }), /appearance_project_limit/);
  assert.throws(() => parseEffectProject('x', { 'Effects.tsx': 'y' }));
  assert.throws(() => parseEffectProject('x', { '../file.ts': 'y' }));
  await assert.rejects(compileEffect('export default () => <svg>'), /effects\.tsx:1:/);
  await assert.rejects(compileEffect("import 'other'; export function Background(){}"), /imports/);
  const { appearanceImageResponse } = require('../src/main/local-appearance.ts');
  const portable = { ...styled, id: 'portable', fonts: { 'Night Type': 'assets/night.woff2' },
    styles: '.chat-title { font-family: "Night Type"; }' };
  const fontBytes = fs.readFileSync(new URL('../src/renderer/styles/pixelify-sans/files/pixelify-sans-cyrillic-wght-normal.woff2', import.meta.url));
  const { styles: nativeStyles, ...fontManifest } = portable;
  const zipWithFont = (bytes: Buffer) => zipSync({ 'theme.json': Buffer.from(JSON.stringify(fontManifest)),
    'styles.css': Buffer.from(nativeStyles), 'assets/night.woff2': bytes });
  assert.throws(() => cssStore.importBundle(zipWithFont(Buffer.from('not a font'))), /appearance_font_invalid/);
  for (const file of ['../night.ttf', 'assets/night.png', 'https://example.org/font.woff2'])
    assert.throws(() => parseAppearanceProfile({ ...portable, fonts: { 'Night Type': file } }));
  const loaded = cssStore.importBundle(zipWithFont(fontBytes));
  cssStore.save(loaded, true);
  const fontStore = new LocalAppearanceStore(path.join(temporary, 'font-receiver'));
  const received = fontStore.importBundle(cssStore.exportBundle(loaded.id, { server: { revision: 1 } }));
  const url = received.fonts['Night Type'];
  assert.notEqual(url, loaded.fonts['Night Type']);
  assert.deepEqual(fontStore.readAsset(url).data, fontBytes);
  assert.equal(appearanceImageResponse({ method: 'GET', url }, () => fontStore).status, 403);
  const videoFile = path.join(temporary, 'city.mp4');
  const videoBytes = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
  fs.writeFileSync(videoFile, videoBytes);
  const { image } = await cssStore.importVideo(videoFile);
  const city = { ...styled, id: 'city', background: { ...styled.background, type: 'video', image } };
  cssStore.save(city, false);
  assert.ok(cssStore.load().workspace.profiles.find((item: any) => item.id === city.id).bytes > videoBytes.length);
  const seek = (range: string) => appearanceImageResponse({ method: 'GET', url: image, headers: new Headers({ range }) }, () => cssStore);
  const part = seek('bytes=4-7');
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 4-7/24');
  assert.equal(await part.text(), 'ftyp');
  assert.equal(await seek('bytes=-4').text(), 'iso2');
  assert.equal(seek('bytes=26-').status, 416);
  assert.throws(() => parseAppearanceProfile({ ...city, background: { ...city.background, image: 'https://example.org/a.mp4' } }));
  const cityZip = cssStore.exportBundle(city.id, { server: { revision: 1 } });
  assert.equal(cssStore.importBundle(cityZip).background.image, image);
  const secondVideo = Buffer.concat([videoBytes, Buffer.of(1)]);
  fs.writeFileSync(videoFile, secondVideo);
  const night = { ...city.background, image: (await cssStore.importVideo(videoFile)).image, dim: .8 };
  const dual = { ...city, id: 'dual', backgroundLight: city.background, backgroundDark: night,
    effects: [{ type: 'particles', kind: 'petals', count: 40, interaction: 'attract',
      strength: .8, radius: 180, inertia: .85, damping: .96, returnSpeed: .15 }],
    styles: `@keyframes bloom {from{opacity:0}to{opacity:1}}
      .message-assistant::after {animation:bloom 5s infinite}
      .reasoning, .work-log {padding: 4px 8px}
      .reasoning::before, .work-log::after, .model-select::after, .context-usage::before {width: 12px; height: 12px}
      .cache-track {background: #253044}
      .cache-fill {background: #70bdff}`,
    animations: { assistantMessage: { keyframes: 'bloom', mask: { type: 'pixels' } } } };
  const summary = cssStore.save(dual, false).workspace.profiles.find((item: any) => item.id === dual.id);
  assert.equal(summary.videoBytes, videoBytes.length + secondVideo.length);
  const dualBundle = cssStore.exportBundle(dual.id, { server: { revision: 1 } });
  assert.equal(Object.keys(unzipSync(dualBundle)).filter(k => k.endsWith('.mp4')).length, 2);
  const importedDual = cssStore.importBundle(dualBundle);
  assert.deepEqual(importedDual.backgroundDark, night);
  assert.deepEqual(importedDual.effects, dual.effects);
  assert.equal(importedDual.styles, dual.styles);
  assert.throws(() => parseAppearanceProfile({ ...dual, effects: [{ ...dual.effects[0], radius: -1 }] }),
    (error: any) => error.diagnostics?.[0]?.path === 'effects[0].radius');
  assert.throws(() => parseAppearanceProfile({ ...dual, effects: [{ type: 'particles', count: 9000 }] }));
  assert.throws(() => parseAppearanceProfile({ ...dual, animations: { userMessage: { keyframes: 'missing' } } }));
  for (const styles of ['.composer::after{background-image:url("assets/../file.png")}',
    '@keyframes bad{from{position:fixed}to{opacity:0}}', '.message-user::before{content:"fake"}', 'body { color: #fff }', '.composer { position: fixed }', '.composer { background: url(x) }',
    '.composer { background: var(--color) }', '.chat-item { color: #fff !important }', '.chat-item { box-shadow: 0 0 999px black }',
    '@import "x";', '.composer { color: #fff; } .composer, * { color: #fff }',
    '.wallpaper { background-image: linear-gradient(black, url(x)) }',
    '.message-user { font-family: "</style>" }', '.chat-item { background: red; display: none; }']) {
    assert.throws(() => parseAppearanceProfile({ ...styled, styles }),
      (error: any) => error.diagnostics?.[0]?.file === 'styles.css', styles);
  }
  const budgetStore = new LocalAppearanceStore(path.join(temporary, 'project-budget'));
  const sourceLibrary = new LocalAppearanceStore(path.join(temporary, 'many-source'));
  const targetLibrary = new LocalAppearanceStore(path.join(temporary, 'many-target'));
  const manyProfiles = Array.from({length:40},(_,i)=>newAppearance('library-'+i));
  assert.equal(sourceLibrary.migrate({version:1,revision:0,activeId:null,profiles:manyProfiles}).appearance.profiles.length,40);
  targetLibrary.migrate({version:1,revision:0,activeId:null,profiles:[newAppearance('existing')]});
  targetLibrary.importLegacyWorkspace(sourceLibrary.directory);
  assert.equal(targetLibrary.load().appearance.profiles.length,41,'workspace merge retains all themes beyond the former limit');
  assert.deepEqual(targetLibrary.load().workspace.migrationErrors,[]);
  const manyApplied=targetLibrary.save(newAppearance('beyond-limit'),true);
  assert.equal(manyApplied.appearance.profiles.length,42);
  assert.equal(manyApplied.appearance.activeId,'beyond-limit');
  const importedTheme=targetLibrary.importBundle(targetLibrary.exportBundle('beyond-limit'));
  const importedApplied=targetLibrary.save({...importedTheme,id:'imported-beyond-limit',revision:0},true);
  assert.equal(importedApplied.appearance.profiles.length,43,'ZIP import can be saved/applied beyond the former limit');
  const reopenedLibrary=new LocalAppearanceStore(targetLibrary.directory).load();
  assert.equal(reopenedLibrary.appearance.profiles.length,43,'indexes above 32 themes survive reopening');
  assert.equal(reopenedLibrary.appearance.activeId,'imported-beyond-limit');
  for(const mirror of ['../src/main/appearance-schema.ts','../src/renderer/lib/appearance-schema.ts']){
    const contract=require(mirror);
    assert.equal(contract.parseAppearanceSettings(reopenedLibrary.appearance).profiles.length,43);
    assert.equal('profiles' in contract.APPEARANCE_CAPABILITIES.limits,false,'handbook does not advertise a collection cap');
    assert.throws(()=>contract.parseAppearanceSettings({...reopenedLibrary.appearance,profiles:[manyProfiles[0],manyProfiles[0]]}),/appearance_invalid/,'duplicate IDs remain invalid');
  }
  console.log('PASS: unlimited theme count across migration, workspace merge, save/apply, ZIP import, index reload and both desktop schemas');
  const unicodeSource = '/*' + 'я'.repeat(250000) + '*/';
  budgetStore.writeDraft({ ...newAppearance('large-project'), shell: { version: 1, language: 'tsx', scope: 'workspace', entry: 'App.tsx',
    files: { 'App.tsx': 'export default function App(){return <main/>}', 'styles.css': unicodeSource } } });
  assert.equal(budgetStore.readDraft('large-project').shell.files['styles.css'], unicodeSource,
    'on-disk byte guards must allow UTF-8 sources within the shared character budget');

  assert.ok(store.readDocumentation().length < 6000, 'the tool returns a concise index, not embedded sources and an API dump');
  assert.ok(!store.readDocumentation().includes('export default'));
  assert.ok(store.readDocumentation().includes('MUST centralize colors and font families/sizes'));
  assert.ok(fs.readFileSync(path.join(directory,'docs/styling.md'),'utf8').includes('Literal values belong in the shared variable definitions'));
  const starter=path.join(directory,'templates/component');
  assert.ok(fs.readFileSync(path.join(starter,'App.tsx'),'utf8').includes("import './global.css'"));
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(fs.readFileSync(path.join(starter,'styles.css'),'utf8')));
  for (const name of ['runtime.md','messages.md','media.md','confirmations.md','appearance.json'])
    assert.ok(fs.existsSync(path.join(directory,'docs',name)));
  assert.ok(fs.readFileSync(path.join(directory,'docs/runtime.md'),'utf8').includes('useChatterState({navigation:true, confirmations:true})'));
  assert.ok(fs.existsSync(path.join(directory,'templates/component/components/Composer.tsx')));
  const htmlTemplate=JSON.parse(fs.readFileSync(path.join(directory,'templates/html/theme.json'),'utf8'));
  assert.equal(htmlTemplate.shell.entry,'index.html');
  assert.equal(htmlTemplate.shell.files,undefined);
  assert.throws(()=>parseAppearanceProfile({...newAppearance('old'),shell:{version:1,language:'html',source:'<main/>'}}),/appearance_invalid/);
  const manyFiles={ 'App.tsx':'export default function App(){return null}', ...Object.fromEntries(Array.from({length:255},(_,i)=>['components/F'+i+'.tsx','export default function F(){return null}'])) };
  const largeTheme={...newAppearance('many-components'),shell:{version:1,language:'tsx',entry:'App.tsx',files:manyFiles}};
  budgetStore.writeDraft(largeTheme);
  assert.equal(Object.keys(budgetStore.readDraft(largeTheme.id).shell.files).length,256);
  budgetStore.save(budgetStore.readDraft(largeTheme.id),false);
  const roundTrip=budgetStore.importBundle(budgetStore.exportBundle(largeTheme.id));
  assert.equal(Object.keys(roundTrip.shell.files).length,256,'full project plus declarations survives ZIP export/import');
  assert.throws(()=>parseAppearanceProfile({...largeTheme,shell:{...largeTheme.shell,files:{...manyFiles,'extra.ts':'export {}'}}}),/appearance_project_limit/);

  const beforeDocs = store.load().appearance;
  assert.ok(fs.readFileSync(path.join(directory,'templates/component/components/Composer.tsx'),'utf8').includes('useComposer()'),'new local starters use SDK controllers');
  assert.ok(fs.readFileSync(path.join(directory,'templates/component/components/Models.tsx'),'utf8').includes('models.reasoning.bind()'),'model starter includes reasoning selection');
  const guidePath = path.join(directory, 'THEMES.md');
  assert.equal(store.readDocumentation(), fs.readFileSync(guidePath, 'utf8'));
  assert.ok(store.readDocumentation().includes('theme.json'));
  assert.ok(store.readDocumentation().includes('workLog'));
  assert.ok(fs.readFileSync(path.join(directory, 'chatter.d.ts'), 'utf8').includes('workLog:WorkLogStep[]'));
  // Editor declarations must resolve the bundled component API, not only runtime syntax.
  const virtualRoot = path.resolve('desktop-app/.theme-typecheck');
  const virtualFiles = new Map([
    ...fs.readdirSync(directory).filter(name => name.endsWith('.d.ts')).map(name => [
      path.join(virtualRoot, name), fs.readFileSync(path.join(directory, name), 'utf8'),
    ] as [string, string]),
    [path.join(virtualRoot,'Notifications.tsx'),'import React from "react";import {useNotifications} from "@chatter/ui";export function Notifications(){const n=useNotifications();return <aside>{n.items.map(item=><div key={item.id}>{item.title}{item.actions.map(a=><button key={a.id} onClick={a.run}>{a.label}</button>)}<button onClick={item.dismiss}>Close</button></div>)}</aside>}'],
    [path.join(virtualRoot,'ChatSettings.tsx'),'import React from "react";import {useChatSettings,useChatInstructions,useIntuitionEditor,useChatLibrary} from "@chatter/ui";export function ChatSettings(){const chat=useChatSettings(10),instructions=useChatInstructions(10),intuition=useIntuitionEditor(10),library=useChatLibrary({filters:{hasImages:true}});return <button onClick={async()=>{chat.memory.set("memory_mode","chat");await chat.memory.save();chat.prompt.set("promptId",null);await chat.prompt.save();instructions.set("mode","off");await instructions.save();intuition.set("mode","inherit");await intuition.suggest("Signals",true);library.setFilters({promptId:null,model:"Model",hasFiles:false});library.search("hello",{hasImages:true});}}>{chat.ready?"Ready":"Loading"}</button>}'],
    [path.join(virtualRoot,'ChatSettings.tsx'),'import React from "react";import {useChatSettings,useChatInstructions,useIntuitionEditor,useChatLibrary} from "@chatter/ui";export function ChatSettings(){const chat=useChatSettings(10),instructions=useChatInstructions(10),intuition=useIntuitionEditor(10),library=useChatLibrary({filters:{hasImages:true}});return <button onClick={async()=>{chat.memory.set("memory_mode","chat");await chat.memory.save();chat.prompt.set("promptId",null);await chat.prompt.save();instructions.set("mode","off");await instructions.save();intuition.set("mode","inherit");await intuition.suggest("Signals",true);library.setFilters({promptId:null,model:"Model",hasFiles:false});library.search("hello",{hasImages:true});}}>{chat.ready?"Ready":"Loading"}</button>}'],
    [path.join(virtualRoot,'AI.tsx'),'import React from "react";import {useAgent,useImageGenerator} from "@chatter/ui";export function AI(){const agent=useAgent(),images=useImageGenerator();return <button onClick={async()=>{const r=await agent.run({input:"Biography",reasoningLevel:"low"});if(r.ok)await images.generate({prompt:r.value.text});agent.stop();images.stop();}}>{agent.text}{images.image&&<img src={images.image.preview.source}/>}</button>}'],
    [path.join(virtualRoot,'Storage.tsx'),'import React from "react";import {useThemeStorage} from "@chatter/ui";export function Storage(){const [count,setCount,storage]=useThemeStorage("count",0);const load=()=>window.chatter.requestThemeStorage({operation:"read"});return <button disabled={!storage.ready} onClick={()=>{setCount(n=>n+1);void storage.flush();void load();}}>{count}</button>}'],
    [path.join(virtualRoot,'Character.tsx'),'import React from "react";import {usePrompts,usePersonas,useChatCreation} from "@chatter/ui";export function Character(){const prompts=usePrompts(),personas=usePersonas(),chats=useChatCreation();return <button disabled={!chats.ready} onClick={async()=>{const result=await prompts.create({name:"Character",content:"Description",select:false});if(result.ok){await prompts.read(result.value.createdId);await personas.read(1);await chats.create({promptId:result.value.createdId,personaId:1,open:false,firstMessage:{content:"Hello",images:[{promptId:result.value.createdId}]}});await chats.startPrompt(result.value.createdId,{firstMessage:null});}}}>Create</button>}'],
    [path.join(virtualRoot, 'components/Field.tsx'), fs.readFileSync(path.join(directory, 'examples/settings/Field.tsx'), 'utf8')],
    [path.join(virtualRoot, 'components/Section.tsx'), fs.readFileSync(path.join(directory, 'examples/settings/Section.tsx'), 'utf8')],
    [path.join(virtualRoot, 'App.tsx'), 'import React from "react";import {Markdown,MessageImages,Attachments,useChatterState} from "@chatter/ui";export default function App(){const state=useChatterState({navigation:true,confirmations:true});const message=state?.messages[0];const tokens=state?.context.tokens;const transcript=state?.voice.transcript;const model=state?.models.selectedId;return message?<><Markdown messageId={message.id} content={message.content}/><MessageImages message={message}/><Attachments message={message}/><button onClick={()=>window.chatter.selectModel(model??null)}>{message.info.modelName} {tokens}</button><button onClick={()=>window.chatter.startVoiceRecording()}>{transcript?.text}</button><button onClick={()=>window.chatter.stopVoiceRecording()}>Stop</button><button onClick={()=>window.chatter.cancelVoiceRecording()}>Cancel</button></>:null;}'],
  ]);
  for (const file of fs.readdirSync(path.join(directory, 'examples/settings'))) {
    if (file.endsWith('.tsx')) virtualFiles.set(path.join(virtualRoot, 'components', file), fs.readFileSync(path.join(directory, 'examples/settings', file), 'utf8'));
  }
  const compilerOptions = { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.React, noEmit: true, strict: true, esModuleInterop: true, types: [], skipLibCheck: false };
  const compilerHost = ts.createCompilerHost(compilerOptions), originalRead = compilerHost.readFile, originalExists = compilerHost.fileExists;
  compilerHost.readFile = (file: string) => virtualFiles.get(path.normalize(file)) ?? originalRead(file);
  compilerHost.fileExists = (file: string) => virtualFiles.has(path.normalize(file)) || originalExists(file);
  compilerHost.getSourceFile = (file: string, version: any) => { const source = compilerHost.readFile(file); return source === undefined ? undefined : ts.createSourceFile(file, source, version); };
  const originalDirectoryExists = compilerHost.directoryExists;
  compilerHost.directoryExists = (file: string) => path.normalize(file) === virtualRoot || path.normalize(file) === path.join(virtualRoot, 'components') || originalDirectoryExists?.(file) || false;
  for(const name of fs.readdirSync(path.join(directory,'examples/chat')))virtualFiles.set(path.join(virtualRoot,'components',name),fs.readFileSync(path.join(directory,'examples/chat',name),'utf8'));
  assert.ok(store.readDocumentation().includes('docs/tool-surfaces.md'));
  assert.ok(fs.readFileSync(path.join(directory, 'docs/tool-surfaces.md'), 'utf8').includes('multiple:false'));
  for (const name of ['ToolDesktop.tsx', 'ToolFrame.tsx'])
    virtualFiles.set(path.join(virtualRoot, 'components', name), fs.readFileSync(path.join(directory, 'examples/tools', name), 'utf8'));
  virtualFiles.set(path.join(virtualRoot, 'Widget.tsx'), `
    import React from 'react';
    import { defineWidget, WidgetSurface } from '@chatter/ui';
    export default defineWidget({
      controller() {
        const [count, set] = React.useState(0);
        return { count, increment: () => set(n => n + 1), setText: (text: string) => text.length };
      },
      view({count, increment, setText}) {
        // @ts-expect-error actions preserve their argument types
        setText(count);
        const result: void = setText(count.toFixed());
        return <WidgetSurface><button onClick={increment}>{count}</button></WidgetSurface>;
      }
    });`);
  const effects = fs.readFileSync(path.join(directory, 'docs/native-effects.md'), 'utf8');
  const example = effects.split('#### Proposing a missing transition')[1]?.match(/^    import [\s\S]*?(?=^\S)/m);
  assert.ok(example, 'the transition example should be part of the generated SDK guide');
  virtualFiles.set(path.join(virtualRoot, 'Transitions.ts'), example[0] + '\ndeclare const feet: WorldPoint, goal: WorldPoint;');
  virtualFiles.set(path.join(virtualRoot, 'Spatial.tsx'), `
    import React from 'react';
    import { SpatialObject, world, channels, ui, useMessageEvents, useActivity, useBehavior, useNeeds, useInteractions, useFrame, useAnchors, useInteraction, type SpatialHandle } from '@chatter/ui';
    export function Foreground() {
      useMessageEvents(e => { if (e.type === 'complete') console.log(e.anchor.id); });
      return null;
    }
    export function WindowOverlay() {
      const ref = React.useRef<SpatialHandle>(null);
      const plant = useNeeds({ water: { initial:.2, rate:-.01 } });
      const offers = useInteractions('plant', { water: (_, source) => !source.signal.aborted && plant.water.add(.5) });
      const brain = useBehavior({traits:{curiosity:.6}, needs:{hunger:{rate:.01}}, interval:[1, 2], actions:{roam: {
        resume:true, run: signal => ref.current?.travelTo({x:100,y:100},{signal})
      }}});
      brain.needs.hunger.setRate(brain.traits.curiosity);
      const flower = world.nearestInteraction({x:1,y:2}, 'water', 100);
      if (flower) void world.interact(flower, 'water');
      const ctrl = new AbortController();
      void world.findInteraction({x:1,y:2}, 'sit', {radius: 800, signal:ctrl.signal}).then(target => {
        if (target) void world.reserveInteraction(target, 'sit', {autoRenew:true, signal:ctrl.signal});
      });
      void ref.current?.perform('sit', {movement:'fly',duration:75000,signal:ctrl.signal,
        onStart: target => console.log(target.objectId), onEnd: target => console.log(target.id)});

      const seat = world.nearestInteraction({x:1,y:2}, 'sit', {radius:100, reachable:true, movement:'fly'});
      if (seat) void world.reserveInteraction(seat, 'sit', {ttl:5000}).then(async lease => {
        if (!lease) return;
        try {
          if (await ref.current?.travelTo(seat, {movement:'fly', dynamicObstacles:true, signal:lease.signal}) === 'arrived')
            await lease.interact();
        } finally { lease.release(); }
      });
      ref.current?.travelTo({x:1,y:2}, {acceleration:400, braking:500, inertia:.7, curve:t=>t*t,
        gaits:{walk:1}, onMotion: frame => console.log(frame.gait, frame.velocity.x, frame.phase)});
      brain.react('visit', { expires:5, run: () => brain.remember('shelf') });
      useFrame((scene, dt) => console.log(dt), scene => scene.visible ? 0 : .2);
      const message = world.find('message-assistant');
      const [friend] = world.query({ kind:'object', excludeSelf:true, properties:{ species:'cat' } });
      if (friend?.peer) void channels.emit('play', 'pass', ref.current?.bounds(), friend);
      if (message) { ui.transform(message, { rotation: 2 }); ui.release(message); }
      const hit = world.nearestSurface({ x: 25, y: 80, direction: 'down', maxDistance: 500,
        excludeSelf: true, size: { width: 80, height: 100 }, searchRadius: 60, sameDisplay: true, avoid: [] });
      if (hit) {
        const pin = world.attach(hit.anchor);
        console.log(pin.current, pin.reason, pin.status);
      }
      const { composerFocused, typing, lastActivityAt } = useActivity();
      const net = world.createNetwork({ shapeMemory: 0.03 });
      const a = net.pin({x:10,y:15});
      const b = net.point({x:40,y:25});
      net.rope(a, b, {segments:8, breakRatio:2});
      if (message) net.bind(b, world.attach(message));
      net.step(.01);
      world.planRoute(a, b, {movement:'fly', speed:120, acceleration:200, braking:250, inertia:.5, curve:t=>t*t});
      ref.current?.travelTo(b, {movement:'direct', waypoints:[a], turnRadius:30});
      if (message) ref.current?.travelTo(message, {movement:'crawl', edge:'right', onStep:s=>console.log(s.normal)});
      if (message) ref.current?.travelTo(message, {movement:'direct', arcHeight:40, speed:700});
      const drop = world.trajectory({ x: 40, y: 30, velocity: {x: 0, y: 10}, duration: .1, bounce: .6 });
      if (message && !world.canReach(drop.point, message)) {
        const steps = world.planRoute(drop.point, message, { cost: step => step.duration, wallJump: true });
        if (steps) ref.current?.travelTo(message, { movement: 'platformer', onStep: s => console.log(s.type) });
      }
      const win = world.nearestSurface({ x: 25, y: 80, kind: 'window' });
      const ledge = world.nearestWindowEdge({ x:25, y:80, size:{width:80, height:100} });
      if (ledge) ref.current?.travelTo(ledge.anchor, { movement:'fly', edge:ledge.edge });
      const anchors = useAnchors('composer');
      useInteraction(() => anchors[0]?.rect ?? null, e => console.log(e.id, e.buttons));
      // @ts-expect-error only cardinal directions are supported
      world.nearestSurface({ x: 0, y: 0, direction: 'diagonal' });
      return <SpatialObject ref={ref} width={80} height={100} draggable depth="auto" anchorLoss="hold" elevation="interactive"
        id="cat" properties={{species:'cat'}} collidable={false}
        proximity={120} onProximity={e => { if (e.type !== 'leave') console.log(e.direction.x, e.distance); }}
        anchor={win?.anchor} position={{ x: 0, y: -100 }} collisions={{ kind: 'window' }}
        onCollision={e => { if (e.normal.y < 0 && win) ref.current?.attach(win.anchor.windowId); }}
        onInteraction={e => { if (e.type === 'click') ref.current?.resetPosition(); }}>
        {hit?.edge} {hit?.distance}
      </SpatialObject>;
    }`);
  const editorProgram = ts.createProgram([...virtualFiles.keys()], compilerOptions, compilerHost);
  assert.deepEqual(ts.getPreEmitDiagnostics(editorProgram).filter((item: any) => item.category === ts.DiagnosticCategory.Error)
    .map((item: any) => ts.flattenDiagnosticMessageText(item.messageText, '\n')), [], 'generated @chatter/ui declarations type-check with the real React API');
  fs.appendFileSync(guidePath, '\nUpdated desktop guide\n');
  assert.ok(store.readDocumentation().includes('Updated desktop guide'), 'docs are read from the current local file');
  assert.deepEqual(store.load().appearance, beforeDocs, 'reading docs preserves all theme settings');
  assert.equal(store.load().workspace.migrationComplete, false);
  const ordinary = newAppearance('ordinary');
  ordinary.name = 'Plain colors'; ordinary.revision = 7;
  const html = { ...newAppearance('html'), shell: { version: 1, language: 'html', entry: 'index.html', files: { 'index.html': '<main>HTML</main>' } } };
  const single = { ...newAppearance('single'), shell: { version: 1, language: 'tsx', entry: 'App.tsx', files: { 'App.tsx': 'export default function App(){return <main>Single file project</main>}' } } };
  const project = parseAppearanceProfile({ ...newAppearance('project'), shell: APPEARANCE_CAPABILITIES.shell.project.template });
  const legacy = { version: 1, revision: 9, activeId: 'ordinary', profiles: [ordinary, html, single, project] };
  {
    const isolated = new LocalAppearanceStore(path.join(temporary, 'shell-selection'));
    isolated.migrate(legacy);
    const activate = (id: string | null, keepShell = false) => isolated.change({
      action: 'activate', id, keepShell, revision: isolated.load().appearance.revision,
    });
    assert.equal(activate('html').workspace.baseId, 'ordinary');
    assert.equal(activate('project').workspace.baseId, 'ordinary');
    assert.equal(activate(null, true).appearance.activeId, 'project');
    assert.equal(isolated.load().workspace.baseId, null);
    assert.equal(activate('ordinary', true).appearance.activeId, 'project');
    const next = new LocalAppearanceStore(path.join(temporary, 'shell-selection')).load();
    assert.equal(next.workspace.baseId, 'ordinary');
    assert.equal(next.workspace.drafts.find(item => item.id === 'project')?.shell, true);
    assert.equal(activate(next.workspace.baseId!).appearance.activeId, 'ordinary');
    const applied = isolated.save(single, true);
    assert.equal(applied.workspace.baseId, 'ordinary');
    assert.equal(isolated.change({ action: 'delete', id: 'single', revision: applied.appearance.revision }).appearance.activeId, 'ordinary');
  }
  const migrated = store.migrate(legacy);
  assert.equal(migrated.appearance.profiles.length, 4);
  assert.equal(migrated.appearance.activeId, 'ordinary');
  assert.deepEqual(migrated.appearance.profiles[0], ordinary);
  const plainPath = migrated.workspace.profiles.find((item: any) => item.id === 'ordinary').directory;
  assert.equal(fs.existsSync(path.join(plainPath, 'theme.json')), true);
  assert.equal(fs.existsSync(path.join(plainPath, 'App.tsx')), false, 'ordinary themes only require a manifest');
  assert.equal(JSON.parse(fs.readFileSync(path.join(plainPath, 'theme.json'), 'utf8')).light.accent, ordinary.light.accent);
  const htmlPath = migrated.workspace.profiles.find((item: any) => item.id === 'html').directory;
  assert.equal(fs.readFileSync(path.join(htmlPath, 'index.html'), 'utf8'), html.shell.files['index.html']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(htmlPath, 'theme.json'), 'utf8')).shell.source, undefined, 'source is materialized into real files');
  assert.deepEqual(store.readDraft('single').shell, single.shell, 'one-file React project retains exact code');
  assert.deepEqual(store.readDraft('project').shell, project.shell);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, '.migration-backup.json'), 'utf8')), legacy);
  const draftPath = path.join(directory, '.drafts', 'ordinary', 'theme.json');
  const edited = JSON.parse(fs.readFileSync(draftPath, 'utf8'));
  edited.light.accent = '#ff0000';
  fs.writeFileSync(draftPath, JSON.stringify(edited));
  assert.equal(store.readDraft('ordinary').light.accent, '#ff0000');
  assert.equal(store.load().appearance.profiles[0].light.accent, ordinary.light.accent, 'draft writes cannot mutate active settings');
  store.migrate({ ...legacy, profiles: [newAppearance('unexpected')] });
  assert.equal(store.readDraft('ordinary').light.accent, '#ff0000', 'repeat migration never overwrites a draft');
  assert.equal(store.load().appearance.profiles.some((item: any) => item.id === 'unexpected'), false);
  const next = store.save(store.readDraft('ordinary'), true);
  assert.equal(next.appearance.profiles[0].revision, 8);
  assert.equal(next.appearance.profiles[0].light.accent, '#ff0000');
  const reopened = new LocalAppearanceStore(directory);
  assert.equal(reopened.load().appearance.profiles[0].light.accent, '#ff0000', 'publication survives a restart');
  assert.throws(() => store.save(ordinary, true), /appearance_conflict/);
  const restored = store.change({ action: 'rollback', id: 'ordinary', revision: next.appearance.revision });
  assert.equal(restored.appearance.profiles[0].revision, 9, 'rollback publishes a new monotonic revision');
  assert.equal(restored.appearance.profiles[0].light.accent, ordinary.light.accent);
  const folders = fs.readdirSync(path.join(directory, '.saved', 'ordinary'));
  assert.equal(folders.length, 2, 'only the current and preceding snapshots are retained');
  const selected = restored.workspace.profiles.find((item: any) => item.id === 'ordinary').directory;
  fs.writeFileSync(path.join(selected, 'theme.json'), '{');
  const recovered = store.load();
  assert.equal(recovered.appearance.profiles[0].light.accent, '#ff0000', 'a corrupt publication falls back to the valid previous snapshot');
  assert.ok(recovered.workspace.issues.some((issue: string) => issue.includes('appearance_previous_restored')));
  assert.equal(new LocalAppearanceStore(directory).load().appearance.profiles[0].light.accent, '#ff0000');
  const projectDraft = store.prepareDraft('new-project', true).workspace.drafts.find((item: any) => item.id === 'new-project').directory;
  assert.ok(fs.existsSync(path.join(projectDraft, 'components', 'Composer.tsx')));
  assert.ok(fs.readFileSync(path.join(projectDraft, 'chatter.d.ts'), 'utf8').includes('sendMessage(text:string):boolean'));
  assert.deepEqual(compileAppearanceProject(store.readDraft('new-project').shell, ts).diagnostics, []);
  fs.mkdirSync(path.join(projectDraft, 'components', 'nested'));
  fs.writeFileSync(path.join(projectDraft, 'components', 'nested', 'index.tsx'), 'export default function Panel(){return <p>Nested</p>}');
  fs.writeFileSync(path.join(projectDraft, 'App.tsx'), 'import Panel from "@/components/nested"; import type {ThemeState} from "./chatter"; export default function App(){return <Panel/>}');
  const componentProject = store.readDraft('new-project');
  assert.ok(componentProject.shell.files['components/nested/index.tsx']);
  assert.equal(componentProject.shell.files['chatter.d.ts'], undefined);
  assert.deepEqual(compileAppearanceProject(componentProject.shell, ts).diagnostics, [], 'aliases, index files and editor-only API types work together');
  store.writeDraft({ ...componentProject, shell: { ...componentProject.shell, files: { 'App.tsx': 'export default function App(){return null}' } } });
  assert.deepEqual(Object.keys(store.readDraft('new-project').shell.files), ['App.tsx'], 'rewriting a draft removes obsolete files');
  assert.throws(() => store.readDraft('../ordinary'), /appearance_invalid/);
  const invalidStore = new LocalAppearanceStore(path.join(temporary, 'invalid'));
  const partial = invalidStore.migrate({ ...legacy, profiles: [ordinary, { ...html, id: '../escape' }] });
  assert.equal(partial.appearance.profiles.length, 1);
  assert.equal(partial.workspace.migrationErrors.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(temporary, 'invalid', '.migration-backup.json'), 'utf8')).profiles.length, 2);
  const otherStore = new LocalAppearanceStore(path.join(temporary, 'other-workspace'));
  assert.equal(otherStore.load().appearance.profiles.length, 0);
  const events: string[][] = [];
  fs.mkdirSync(path.join(projectDraft, 'components'), { recursive: true });
  const stop = store.watch((ids: string[]) => events.push(ids));
  fs.writeFileSync(path.join(projectDraft, 'App.tsx'), 'export default function App(){return <p>Changed</p>}');
  fs.writeFileSync(path.join(projectDraft, 'components', 'test-change.tsx'), 'export const value = 2');
  await new Promise(resolve => setTimeout(resolve, 350));
  stop();
  assert.deepEqual(events, [['new-project']], 'coalesce nested edits by project without invalidating the whole library');
  assert.equal(store.draftChanges(events[0]).changes[0].draft.directory, projectDraft);
  assert.equal(store.draftChanges(['missing']).changes[0].draft, undefined);
  assert.ok(store.draftTime('new-project') > 0);
  assert.equal(store.load().appearance.activeId, 'ordinary');
  const destination = fs.mkdtempSync(path.join(temporary, 'chosen-'));
  const relocated = copyAppearanceWorkspace(store, destination);
  assert.deepEqual(relocated.load().appearance, store.load().appearance);
  assert.equal(relocated.readDraft('ordinary').light.accent, store.readDraft('ordinary').light.accent);
  assert.ok(fs.existsSync(path.join(directory, '.state.json')), 'choosing a different directory retains the original as a backup');
  assert.deepEqual(copyAppearanceWorkspace(store, destination).load().appearance, relocated.load().appearance, 'an existing local workspace can be reopened');
  const occupied = fs.mkdtempSync(path.join(temporary, 'occupied-'));
  fs.writeFileSync(path.join(occupied, 'unrelated.txt'), 'keep');
  assert.throws(() => copyAppearanceWorkspace(store, occupied), /appearance_directory_not_empty/);
  assert.equal(copyAppearanceWorkspace(store, otherStore.directory).directory, otherStore.directory, 'another local workspace has no account ownership restriction');
  assert.throws(() => copyAppearanceWorkspace(store, path.join(directory, '.drafts')), /appearance_directory_overlap/);
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlS8AAAAASUVORK5CYII=', 'base64');
  const localImage = store.importImage(pixel.toString('base64'));
  assert.ok(localImage.startsWith('chatter-theme://'));
  assert.deepEqual(store.readImage(new URL(localImage).pathname.slice(1)), pixel);
  assert.throws(() => store.importImage(Buffer.from('<svg/>').toString('base64')), /appearance_image_invalid/);
  assert.throws(() => store.readImage('../outside'), /appearance_image_invalid/);
  const withImage = { ...newAppearance('with-image'), background: { ...ordinary.background, type: 'image', image: localImage } };
  const imageSaved = store.save(withImage, false);
  const imageDirectory = imageSaved.workspace.profiles.find((item: any) => item.id === 'with-image').directory;
  const imageManifest = JSON.parse(fs.readFileSync(path.join(imageDirectory, 'theme.json'), 'utf8'));
  assert.ok(imageManifest.background.image.startsWith('assets/'));
  assert.ok(fs.existsSync(path.join(imageDirectory, imageManifest.background.image)));
  const bundle = store.exportBundle('with-image');
  const receiver = new LocalAppearanceStore(path.join(temporary, 'receiver'));
  fs.writeFileSync(path.join(imageDirectory, 'private.txt'), 'not part of the project');
  const serverZip = store.exportBundle('with-image', { server: { revision: imageManifest.revision } });
  assert.deepEqual(Object.keys(unzipSync(serverZip)).sort(), [imageManifest.background.image, 'theme.json']);
  assert.throws(() => store.exportBundle('with-image', { server: { revision: 0 } }), /appearance_conflict/);
  const cloudImage = receiver.importBundle(serverZip);
  assert.deepEqual(receiver.readImage(new URL(cloudImage.background.image).pathname.slice(1)), pixel);
  const imported = receiver.importBundle(bundle);
  assert.notEqual(imported.id, 'with-image');
  assert.equal(imported.revision, 0);
  assert.notEqual(new URL(imported.background.image).hostname, new URL(localImage).hostname);
  assert.deepEqual(receiver.readImage(new URL(imported.background.image).pathname.slice(1)), pixel);
  assert.equal(receiver.load().appearance.profiles.length, 0, 'archive import creates only a draft');
  {
    const id = imported.id;
    receiver.save(imported, true);
    const clean = receiver.libraryState(id);
    const pending = receiver.importBundle(serverZip, { targetId: id });
    const update = (token: string, copyName?: string) => receiver.change({ action: 'save', apply: true,
      profile: { ...pending, name: 'Latest', revision: clean.revision }, libraryUpdate: { token, copyName } });
    assert.equal(clean.editedDraft, false);
    assert.equal(receiver.load().workspace.drafts.length, 2, 'checking an update creates no extra draft');
    receiver.writeDraft({ ...imported, name: 'Work in progress' });
    assert.throws(() => update(clean.token), /appearance_conflict/);
    const edited = receiver.libraryState(id);
    assert.equal(edited.editedDraft, true);
    const result = update(edited.token, 'Personal copy');
    const personal = result.appearance.profiles.find((item: any) => item.id !== id)!;
    assert.equal(personal.name, 'Personal copy');
    assert.equal(receiver.readDraft(personal.id).name, 'Work in progress');
    assert.equal(receiver.readDraft(id).name, 'Latest');
    assert.equal(result.appearance.activeId, id);
    assert.equal(receiver.libraryState(id).editedDraft, false);
    receiver.change({ action: 'rollback', id, revision: result.appearance.revision });
    assert.equal(receiver.libraryState(id).hash, clean.hash);
  }
  assert.throws(() => receiver.importBundle(zipSync({ '../escape': new Uint8Array([1]), 'theme.json': new TextEncoder().encode(JSON.stringify(ordinary)) })), /appearance_invalid_archive/);
  const imageMigration = new LocalAppearanceStore(path.join(temporary, 'image-migration'));
  const migratedImageUrl = imageMigration.importImage(pixel.toString('base64'));
  const oldImage = { ...newAppearance('old-image'), background: { ...ordinary.background, type: 'image', image: '/api/v1/images/old.png' } };
  const imageLegacy = { version: 1, revision: 0, activeId: 'old-image', profiles: [oldImage] };
  const imageMoved = imageMigration.migrate(imageLegacy, { '/api/v1/images/old.png': migratedImageUrl });
  assert.equal(imageMoved.appearance.profiles[0].background.image, migratedImageUrl);
  assert.equal(JSON.parse(fs.readFileSync(path.join(imageMigration.directory, '.migration-backup.json'), 'utf8')).profiles[0].background.image, '/api/v1/images/old.png');
  const editing = new LocalAppearanceStore(path.join(temporary, 'editing'));
  const firstEdit = editing.save(newAppearance('editable'), true).appearance.profiles[0];
  const secondEdit = editing.save({ ...firstEdit, name: 'Changed in settings' }, true).appearance.profiles[0];
  assert.equal(editing.readDraft('editable').name, 'Changed in settings', 'saving settings refreshes an unmodified working copy');
  const external = JSON.parse(fs.readFileSync(path.join(editing.directory, '.drafts/editable/theme.json'), 'utf8'));
  external.name = 'New work in files';
  fs.writeFileSync(path.join(editing.directory, '.drafts/editable/theme.json'), JSON.stringify(external));
  editing.save({ ...secondEdit, name: 'Approved snapshot' }, true);
  assert.equal(editing.readDraft('editable').name, 'New work in files', 'publishing a captured proposal preserves newer external edits');
  const appData = path.join(temporary, 'app-data');
  const oldDefault = new LocalAppearanceStore(path.join(appData, 'themes', 'a'.repeat(24)));
  const oldCustom = new LocalAppearanceStore(path.join(temporary, 'old-custom'));
  const withHistory = oldDefault.save({ ...newAppearance('duplicate'), name: 'First account theme' }, true).appearance.profiles[0];
  oldDefault.save({ ...withHistory, name: 'First account updated' }, true);
  oldCustom.save({ ...newAppearance('duplicate'), name: 'Other server theme' }, true);
  const legacyImage = oldDefault.importImage(pixel.toString('base64'));
  oldDefault.save({ ...newAppearance('local-raster'), background: { ...ordinary.background, type: 'image', image: legacyImage } }, false);
  oldDefault.writeDraft({ ...newAppearance('unfinished'), shell: { version: 1, language: 'tsx', entry: 'App.tsx', files: { 'App.tsx': 'export default function App(){return <main>Original</main>}' } } });
  fs.writeFileSync(path.join(oldDefault.directory, '.drafts/unfinished/App.tsx'), 'unfinished source');
  fs.mkdirSync(path.join(oldDefault.directory, '.drafts/broken'), { recursive: true });
  fs.writeFileSync(path.join(oldDefault.directory, '.drafts/broken/theme.json'), '{broken');
  fs.renameSync(path.join(oldDefault.directory, '.workspace.json'), path.join(oldDefault.directory, '.scope.json'));
  fs.writeFileSync(path.join(appData, 'theme-locations.json'), JSON.stringify({ ['b'.repeat(24)]: oldCustom.directory }));
  const newest = new Date(Date.now() + 2000);
  fs.utimesSync(path.join(oldDefault.directory, '.state.json'), newest, newest);
  const common = openAppearanceWorkspace(appData), combined = common.load();
  assert.equal(common.directory, path.join(appData, 'themes'));
  assert.equal(combined.appearance.profiles.length, 3, 'saved themes from default and custom directories are combined');
  assert.equal(new Set(combined.appearance.profiles.map(profile => profile.id)).size, 3, 'colliding IDs never overwrite another theme');
  assert.equal(combined.appearance.profiles.find(profile => profile.id === combined.appearance.activeId)?.name, 'First account updated');
  assert.equal(combined.workspace.profiles.find(profile => profile.name === 'First account updated')?.hasPrevious, true);
  const unfinished = combined.workspace.drafts.find(draft => draft.id.startsWith('unfinished-'));
  assert.equal(fs.readFileSync(path.join(unfinished.directory, 'App.tsx'), 'utf8'), 'unfinished source');
  assert.ok(combined.workspace.drafts.some(draft => draft.id.startsWith('broken-')), 'invalid drafts are retained too');
  const migratedRaster = combined.appearance.profiles.find(profile => profile.id.startsWith('local-raster-'));
  assert.deepEqual(common.readImage(new URL(migratedRaster.background.image).pathname.slice(1)), pixel);
  assert.equal(oldDefault.load().appearance.activeId, 'duplicate', 'old workspaces remain as backups');
  assert.deepEqual(openAppearanceWorkspace(appData).load().appearance, combined.appearance, 'reopening never imports duplicates or resets selection');
  const commonMoved = fs.mkdtempSync(path.join(temporary, 'global-selected-'));
  copyAppearanceWorkspace(common, commonMoved);
  saveAppearanceLocation(appData, commonMoved);
  assert.equal(openAppearanceWorkspace(appData).directory, commonMoved, 'the selected directory belongs to the app, without account/server keys');
  assert.deepEqual(openAppearanceWorkspace(appData).load().appearance, combined.appearance);
  console.log('PASS: one app-wide workspace, legacy directories merged without ID collisions, drafts/assets/history preserved and global directory selection');
  console.log('PASS: local raster resources, portable ZIP import/export, traversal rejection and background migration with original backup');
  console.log('PASS: ordinary/HTML/TSX/project migration, backup, idempotency, drafts, atomic snapshots, rollback/recovery, bounded history, components, aliases, declarations and filesystem events');
} finally {
  assert.equal(path.dirname(path.resolve(temporary)), path.resolve(os.tmpdir()));
  assert.ok(path.basename(temporary).startsWith('chatter-local-themes-'));
  fs.rmSync(temporary, { recursive: true, force: true });
}
