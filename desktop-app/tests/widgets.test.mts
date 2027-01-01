import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  { WidgetStore, widgetStorageId } = require('../src/main/widgets.ts');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-widgets-'));
try {
  const root = path.join(directory, 'projects'),
    state = path.join(directory, 'state'),
    store = new WidgetStore(root, state);
  assert.equal(store.load('account-a').instances.length, 0);
  assert.equal(store.load('account-a').projects.length, 2);
  {
    const guide = fs.readFileSync(path.join(root, 'WIDGETS.md'), 'utf8');
    const manifest = JSON.parse(guide.match(/^    (\{"id":"marker".+\})$/m)![1]);
    const folder = path.join(root, '.drafts', manifest.id);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, manifest.shell.entry), 'export function WindowOverlay(){return null}');
    fs.writeFileSync(path.join(folder, 'theme.json'), JSON.stringify(manifest));
    assert.equal(store.preview(manifest.id).profile.id, manifest.id);
    fs.writeFileSync(path.join(folder, 'theme.json'), JSON.stringify({ ...manifest, light: null }));
    assert.throws(() => store.preview(manifest.id), /appearance_invalid/);
    fs.rmSync(folder, { recursive: true });
  }
  const card = "import { defineWidget } from '@chatter/ui'; export default defineWidget({ controller() { return {} }, view() { return null } });";
  const { compileEffect } = require('../src/main/native-effect-frame.ts');
  const { widgetEffectProfile } = require('../src/main/widget-effects.ts');
  async function compileController(profile: any) {
    assert.ok(profile.definedWidget, profile.name + ' must use defineWidget');
    const effect = widgetEffectProfile(profile);
    return compileEffect(effect.effectSource, effect.effectFiles, true);
  }
  {
    const { unzipSync } = require('fflate');
    const docs = store.manage('account-a', { action: 'docs' });
    const example = fs.readFileSync(docs.sdk.examples.counter, 'utf8');
    const skeleton = docs.readme.match(/    import React[^\n]*\n    import \{ defineWidget[\s\S]+?\n    \}\)/)![0];
    const base = store.projects.readDraft('clock');
    store.projects.writeDraft({ ...base, id: 'skeleton', shell: { ...base.shell, files: { 'App.tsx': skeleton } } });
    await compileController(store.preview('skeleton').profile);
    store.manage('account-a', { action: 'delete-project', projectId: 'skeleton' });
    const project = { ...store.projects.readDraft('clock'), id: 'counter', name: 'Counter' };
    const source = "import './card.css'; import Card from './Card';\n" + example.replaceAll('WidgetSurface>', 'Card>');
    project.shell.files = { 'App.tsx': source, 'card.css': 'button { display:flex }',
      'Card.tsx': "import { WidgetSurface } from '@chatter/ui'; document.title = 'card-only'; export default WidgetSurface" };
    store.projects.writeDraft(project);
    const draft = store.preview('counter');
    const built = await compileController(draft.profile);
    assert.deepEqual(built.layers, ['WindowOverlay'], 'one controller without a foreground card');
    assert.ok(built.shared && built.runtime && !built.desktop);
    assert.match(built.code, /SharedRuntime/);
    assert.ok(draft.profile.definedWidget.isolated);
    assert.match(built.code, /card-only/);
    const dom = { ...draft.profile, shell: { ...draft.profile.shell, files: {
      ...draft.profile.shell.files, 'App.tsx': source.replace("render: 'controller',", ''),
    } } };
    const { runtimeWidgetProfile } = require('../src/main/embedded-widgets');
    assert.doesNotMatch((await compileController(runtimeWidgetProfile(dom))).code, /card-only|WidgetSurface|<input/);
    const applied = store.manage('controller', { action: 'apply', projectId: project.id, version: draft.version });
    assert.ok(applied.profiles[0].definedWidget);
    assert.equal(store.preview(project.id, true).version, draft.version);
    const bundle = store.manage('controller', { action: 'export-bundle', projectId: project.id });
    const files = unzipSync(bundle);
    assert.equal(files['effects.tsx'], undefined);
    assert.equal(new TextDecoder().decode(files['App.tsx']), source);
    assert.equal(JSON.parse(new TextDecoder().decode(files['theme.json'])).definedWidget, undefined);
    const imported = store.manage('controller', { action: 'import-bundle', data: bundle });
    assert.ok(store.preview(imported.projectId).profile.definedWidget);
    fs.writeFileSync(path.join(root, '.drafts/counter/effects.tsx'), 'export function SharedRuntime(){}');
    assert.throws(() => store.preview(project.id), /defineWidget already provides a controller/);
    for (const projectId of [project.id, imported.projectId]) store.manage('controller', { action: 'delete-project', projectId });
  }
  {
    // Simulate an existing saved card and a user-edited draft from an earlier installation.
    const project = { ...store.projects.readDraft('clock'), id: 'personal', name: 'Personal' };
    store.projects.writeDraft(project);
    const original = store.manage('repair', { action: 'install', projectId: project.id }).instances[0];
    const file = path.join(root, '.drafts/personal/App.tsx');
    const legacy = 'export default function App() { return null; } // user code';
    fs.writeFileSync(file, legacy);
    store.projects.save(store.projects.readDraft(project.id), false);
    const reopened = new WidgetStore(root, state);
    const inactive = reopened.load('repair');
    assert.equal(inactive.instances.length, 0);
    assert.equal(inactive.profiles.length, 0);
    assert.match(inactive.projects.find((item: any) => item.id === project.id).error, /defineWidget/);
    assert.equal(reopened.manage('repair', { action: 'read-draft', id: project.id }).shell.files['App.tsx'], legacy);
    assert.throws(() => reopened.manage('repair', { action: 'install', projectId: project.id, installedOnly: true }), /defineWidget/);
    fs.writeFileSync(file, card);
    assert.equal(reopened.load('repair').instances.length, 0, 'draft repair requires explicit apply');
    const revised = reopened.preview(project.id);
    const active = reopened.manage('repair', { action: 'apply', projectId: project.id, version: revised.version });
    assert.deepEqual(active.instances, [original], 'manual repair keeps the saved layout and identity');
    reopened.manage('repair', { action: 'delete-project', projectId: project.id });
  }
  {
    const project = { ...store.projects.readDraft('clock'), id: 'portable', name: 'Portable' };
    const source = "throw Error('widget code must only run in a renderer'); " + card;
    project.shell.files['App.tsx'] = source;
    store.projects.writeDraft(project);
    const folder = path.join(root, '.drafts', 'portable');
    const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlS8AAAAASUVORK5CYII=', 'base64');
    fs.mkdirSync(path.join(folder, 'assets'));
    fs.writeFileSync(path.join(folder, 'assets/pixel.png'), pixel);
    const iconFile = path.join(folder, 'widget.json');
    const icon = () => store.projects.libraryState('portable').icon;
    fs.writeFileSync(iconFile, JSON.stringify({ icon: 'https://example.org/icon.png' }));
    assert.equal(icon(), undefined);
    fs.writeFileSync(path.join(folder, 'assets/icon.png'), pixel);
    assert.ok(icon()?.startsWith('chatter-theme://'));
    fs.unlinkSync(path.join(folder, 'assets/icon.png'));
    fs.writeFileSync(iconFile, JSON.stringify({ icon: 'assets/pixel.png', preview: { storage: {} } }));
    fs.writeFileSync(path.join(folder, '.env'), 'private');
    const bundle = store.manage('account-a', { action: 'export-bundle', projectId: 'portable' });
    const { unzipSync, zipSync } = require('fflate');
    const entries = unzipSync(bundle);
    assert(!('.env' in entries));
    const receiver = new WidgetStore(path.join(directory, 'other-library'), path.join(directory, 'other-state'));
    const importWidget = (data: Uint8Array) => receiver.manage('b', { action: 'import-bundle', data });
    const incoming = importWidget(bundle);
    assert.equal(incoming.projectId, 'portable');
    assert.equal(receiver.load('b').instances.length, 0);
    assert.equal(receiver.load('b').profiles.length, 0);
    assert.equal(receiver.preview('portable').profile.shell.files['App.tsx'], source);
    const asset = receiver.preview('portable').profile.shell.assets['assets/pixel.png'];
    assert.deepEqual(Buffer.from(receiver.projects.readAsset(asset).data), pixel);
    assert.equal(receiver.load('b').projects.find(p => p.id === 'portable').icon, asset);
    receiver.manage('b', { action: 'install', projectId: 'portable' });
    fs.writeFileSync(path.join(receiver.directory, '.drafts/portable/widget.json'), '{}');
    assert.equal(receiver.projects.libraryState('portable').icon, asset, 'unpublished edits keep the installed icon');
    const edited = source + ' // unpublished change';
    fs.writeFileSync(path.join(receiver.directory, '.drafts/portable/App.tsx'), edited);
    const saved = receiver.manage('b', { action: 'export-bundle', projectId: 'portable' });
    assert.equal(new TextDecoder().decode(unzipSync(saved)['App.tsx']), source);
    const second = importWidget(saved);
    assert.notEqual(second.projectId, 'portable');
    assert.equal(receiver.preview(second.projectId).profile.name, 'Portable (2)');
    assert.equal(receiver.preview(importWidget(saved).projectId).profile.name, 'Portable (3)');
    assert.equal(receiver.preview('portable').profile.shell.files['App.tsx'], edited);
    assert.equal(receiver.load('b').instances.length, 1);
    const state = receiver.manage('b', { action: 'library-state', projectId: 'portable' });
    const update = { action: 'library-update', projectId: 'portable', revision: state.revision,
      data: zipSync({ ...entries, 'App.tsx': new TextEncoder().encode(source + ' // server') }),
      update: { token: state.token, copyName: 'Local edits' } };
    receiver.manage('b', update);
    assert.equal(receiver.preview('portable').profile.shell.files['App.tsx'], source + ' // server');
    assert.equal(receiver.preview('portable', true).profile.shell.files['App.tsx'], source);
    const copy = receiver.load('b').projects.find(p => p.name === 'Local edits');
    assert.equal(receiver.preview(copy.id).profile.shell.files['App.tsx'], edited);
    assert.throws(() => receiver.manage('b', update), /appearance_conflict/);
    const before = receiver.load('b').projects.length;
    assert.throws(() => importWidget(zipSync({ ...entries, '../bad': new Uint8Array() })), /appearance_invalid_archive/);
    assert.throws(() => importWidget(zipSync({ ...entries, 'App.tsx': new TextEncoder().encode('export default {') })), /widget_build_failed/);
    assert.equal(receiver.load('b').projects.length, before, 'failed imports leave no draft');
    store.manage('account-a', { action: 'delete-project', projectId: 'portable' });
    console.log('PASS widget archive: draft and installed exports, portable assets, explicit apply, collisions, invalid archives');
  }
  let result = store.manage('account-a', { action: 'install', projectId: 'clock' });
  const first = result.instances[0];
  result = store.manage('account-a', { action: 'install', projectId: 'clock' });
  const second = result.instances[1];
  assert.notEqual(first.id, second.id);
  assert.deepEqual(store.load('account-b').instances, result.instances, 'the device shares widget placement');
  assert.notEqual(widgetStorageId('account-a', first.id), widgetStorageId('account-b', first.id));
  assert.equal(store.storageId('account-b', first.id), widgetStorageId('account-b', first.id));
  const loadProjects = store.projects.load;
  store.projects.load = () => assert.fail('dragging must not rescan widget sources');
  const moved = store.manage('account-a', {
    action: 'layout',
    id: first.id,
    patch: { placement: 'top', chrome: 'minimal', x: -100, width: 240 },
  });
  assert.deepEqual(Object.keys(moved), ['instances']);
  const reordered = store.manage('account-a', {
    action: 'layout',
    id: second.id,
    patch: { placement: 'top', beforeId: first.id },
  });
  store.projects.load = loadProjects;
  const { withWidgetLayout } = require('../src/main/widget-effects.ts');
  const updated = withWidgetLayout(result, reordered.instances);
  assert.equal(updated.profiles, result.profiles);
  result = store.load('account-a');
  assert.deepEqual(updated.instances, result.instances);
  assert.equal(result.instances[0].id, second.id);
  assert.equal(result.instances[1].x, 0);
  assert.equal(result.instances[1].chrome, 'minimal');
  assert.throws(
    () => store.manage('account-a', { action: 'layout', id: first.id, patch: { width: NaN } }),
    /widget_invalid_layout/,
  );
  const before = result.profiles.find((p: any) => p.id === 'clock').revision;
  const file = path.join(root, '.drafts', 'clock', 'App.tsx');
  fs.writeFileSync(file, 'export default function App( {');
  assert.throws(
    () => store.manage('account-a', { action: 'install', projectId: 'clock', updateOnly: true }),
    /widget_build_failed/,
  );
  assert.equal(
    store.load('account-a').profiles.find((p: any) => p.id === 'clock').revision,
    before,
    'invalid update keeps the installed version',
  );
  const watch = () => {
    let close: () => void;
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        close();
        reject(Error('Widget change was not delivered'));
      }, 5_000);
      close = store.watch(() => {
        clearTimeout(timeout);
        close();
        resolve();
      });
    });
  };
  const layouts = result.instances;
  const beforeFix = watch();
  fs.writeFileSync(file, card + ' // valid update');
  await beforeFix;
  assert.equal(store.load('account-a').profiles[0].revision, before, 'valid edits remain a draft');
  assert.equal(store.load('account-a').projects.find((item: any) => item.id === 'clock').pending, true);
  const preview = store.manage('account-a', { action: 'preview', projectId: 'clock' });
  assert.match(preview.profile.shell.files['App.tsx'], /valid update/);
  assert.equal(store.load('account-a').profiles[0].revision, before, 'preview never publishes');
  assert.throws(() => store.manage('account-a', { action: 'apply', projectId: 'clock', version: 'old' }), /widget_draft_changed/);
  const revised = store.manage('account-a', { action: 'apply', projectId: 'clock', version: preview.version });
  assert.equal(revised.profiles[0].revision, before + 1);
  assert.equal(revised.projects.find((item: any) => item.id === 'clock').pending, false);
  assert.match(revised.profiles[0].shell.files['App.tsx'], /valid update/);
  assert.deepEqual(revised.instances, layouts, 'updates keep each instance and its layout');
  assert.equal(store.storageId('account-a', first.id), widgetStorageId('account-a', first.id));
  const unchanged = watch();
  fs.writeFileSync(file, revised.profiles[0].shell.files['App.tsx']);
  await unchanged;
  assert.equal(store.load('account-a').profiles[0].revision, before + 1, 'same content does not republish');
  const invalid = watch();
  fs.writeFileSync(file, 'export default function App( {');
  await invalid;
  assert.equal(store.load('account-a').profiles[0].revision, before + 1);
  assert.match(store.load('account-a').projects.find((item: any) => item.id === 'clock').error, /widget_build_failed/);
  fs.writeFileSync(file, card + ' // closed app');
  const clockDir = path.dirname(file);
  fs.writeFileSync(path.join(clockDir, 'ai-sdk.d.ts'), '// obsolete generated declarations');
  fs.writeFileSync(path.join(clockDir, 'author.d.ts'), 'export type Local = number;');
  const restored = new WidgetStore(root, state);
  assert.equal(fs.readFileSync(path.join(clockDir, 'ai-sdk.d.ts'), 'utf8'), fs.readFileSync(path.join(root, 'ai-sdk.d.ts'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(clockDir, 'author.d.ts'), 'utf8'), 'export type Local = number;');
  assert.equal(restored.load('account-a').profiles[0].revision, before + 1, 'startup keeps last applied version');
  assert.match(restored.load('account-a').profiles[0].shell.files['App.tsx'], /valid update/);
  const stale = restored.preview('clock');
  fs.writeFileSync(file, card + ' // newer than preview');
  assert.throws(() => restored.manage('account-a', { action: 'apply', projectId: 'clock', version: stale.version }), /widget_draft_changed/);
  assert.equal(restored.load('account-a').profiles[0].revision, before + 1, 'stale apply keeps active snapshot');
  const latest = restored.preview('clock');
  const applied = restored.manage('account-a', { action: 'apply', projectId: 'clock', version: latest.version });
  assert.equal(applied.profiles[0].revision, before + 2);
  assert.equal(applied.instances.length, layouts.length, 'applying an update does not add an instance');
  assert.deepEqual(applied.instances, layouts, 'apply preserves instance geometry and identity');
  assert.equal(restored.load('account-a').profiles.length, 1, 'watching leaves new draft projects uninstalled');
  assert.equal(restored.load('account-a').instances[0].id, second.id, 'layout survives restart');
  restored.manage('account-a', { action: 'remove', id: first.id });
  assert.equal(restored.load('account-a').instances.length, 1);
  assert.equal(restored.load('account-a').profiles.length, 1, 'remove instance keeps project');
  const docs = restored.manage('account-a', { action: 'docs' });
  assert(!('profiles' in docs.workspace), 'discovery returns metadata, not entire source files');
  assert.equal(docs.sdk.draftsDirectory, path.join(root, '.drafts'));
  assert.equal(docs.sdk.nativeEffects, docs.nativeEffects);
  const effects = fs.readFileSync(docs.nativeEffects, 'utf8').split('\n');
  for (const [api, range] of Object.entries(docs.sdk.sections) as [string, { offset: number; limit: number }][]) {
    const example = effects.slice(range.offset - 1, range.offset - 1 + range.limit).join('\n');
    assert.ok(example.startsWith('##') && example.includes(api), 'read_file example for ' + api);
  }
  for (const key of ['useFrame','SpatialObject','useBehavior','useSpace','travelBetween','createCrowd','world','transitions','createPhysics','createNetwork'])
    assert.ok(docs.sdk.sections[key], 'discoverable section for ' + key);
  assert.match(docs.readme, /docs\/runtime-tools.md/);
  assert.match(docs.readme, /depth="auto"/);
  const lamp = fs.readFileSync(docs.nativeEffects, 'utf8')
    .match(/^    import React[^\n]*\n    import \{ AttachedWindow, useInteraction \}[\s\S]*?^    export function DesktopOverlay[\s\S]*?^    }$/m)![0];
  assert.match(lamp, /AttachedWindow windowId="desktop"/);
  assert.deepEqual((await compileEffect(lamp, undefined, true)).layers, ['WindowOverlay', 'DesktopOverlay']);
  const starter = JSON.parse(fs.readFileSync(docs.sdk.template, 'utf8'));
  const source = fs.readFileSync(docs.sdk.examples.clock, 'utf8');
  assert.ok(docs.readme.includes('sdk.examples.clock') && !docs.readme.includes(source.trim()));
  restored.projects.writeDraft({
    ...starter,
    shell: { ...starter.shell, files: { 'App.tsx': source } },
  });
  const initial = restored.preview(starter.id);
  assert.match((await compileController(initial.profile)).code, /useClock/);
  const fromGuide = restored.manage('starter', { action: 'apply', projectId: starter.id, version: initial.version });
  const projectInstances = (snapshot: any, id: string) => snapshot.instances.filter((item: any) => item.projectId === id);
  const guideCards = projectInstances(fromGuide, starter.id);
  assert.equal(guideCards.length, 1, 'applying a new project creates its first instance');
  assert.equal(guideCards[0].sizing, 'fixed');
  assert.equal(guideCards[0].width, 320);
  restored.projects.writeDraft({ ...starter, id:'preview-mini', shell:{ ...starter.shell, files:{'App.tsx':source} } });
  const miniDraft = restored.preview('preview-mini');
  const miniInstance = restored.manage('mini-preview',{action:'apply',projectId:'preview-mini',version:miniDraft.version,
    initialLayout:{shape:'mini',width:96,height:72}}).instances.at(-1);
  assert.deepEqual([miniInstance.width,miniInstance.height,miniInstance.shape,miniInstance.sizing],[96,72,'mini','fixed']);
  const sameMini = restored.manage('mini-preview',{action:'apply',projectId:'preview-mini',version:miniDraft.version,
    initialLayout:{shape:'auto',width:900,height:600}}).instances.at(-1);
  assert.deepEqual(sameMini,miniInstance,'preview testing does not change geometry of installed instances');
  for (const [key, file] of Object.entries(docs.sdk.examples) as [string, string][]) {
    const content = fs.readFileSync(file, 'utf8').trim();
    assert.ok(content && !docs.readme.includes(content), key + ' is read on demand');
  }
  for (const [key, file] of Object.entries(docs.sdk.guides) as [string, string][]) {
    assert.ok(docs.readme.includes('sdk.guides.' + key) && fs.existsSync(file));
  }
  const aiExample = fs.readFileSync(docs.sdk.examples.agent, 'utf8');
  restored.projects.writeDraft({
    ...starter,
    id: 'example-agent',
    name: 'Writing exercise',
    shell: { ...starter.shell, files: { 'App.tsx': aiExample } },
  });
  const agentStarter = restored.manage('agent-starter', { action: 'install', projectId: 'example-agent' });
  assert.equal(projectInstances(agentStarter, 'example-agent').length, 1);
  assert.match((await compileController(restored.preview('example-agent').profile)).code, /useAgent/, 'the active agent belongs to the controller');
  const taskResultExample = fs.readFileSync(docs.sdk.examples.task, 'utf8');
  restored.projects.writeDraft({
    ...starter,
    id: 'example-task-result',
    shell: { ...starter.shell, files: { 'App.tsx': taskResultExample } },
  });
  const taskStarter = restored.manage('task-result-starter', { action: 'install', projectId: 'example-task-result' });
  assert.equal(projectInstances(taskStarter, 'example-task-result').length, 1);
  assert.match((await compileController(restored.preview('example-task-result').profile)).code, /get_task_result/);
  assert.match(docs.readme, /schedule_task/);
  assert.match(docs.readme, /suggest_widget/);
  assert.doesNotMatch(docs.readme, /There is currently no built-in widget visual-test/);


  assert.match(fs.readFileSync(path.join(root,'docs/runtime-tools.md'),'utf8'), /useToolResource/);
  assert.throws(() => restored.manage('account-a', { action: 'read-draft', id: '../escape' }));
  const home = restored.manage('account-b', { action: 'install', projectId: 'smart-home' });
  assert.equal(projectInstances(home, 'smart-home').length, 1, 'smart-home example compiles and installs');
  const homeController = (await compileController(restored.preview('smart-home').profile)).code;
  assert.match(homeController, /get_smart_devices/);
  assert.doesNotMatch(homeController, /useWidget|WidgetSurface|useRuntimeResource|useRuntimeAction/);
  const homeSource = home.profiles.find((item: any) => item.id === 'smart-home').shell.files['App.tsx'];
  assert.match(homeSource, /controls=\{<Select\b/);
  assert.doesNotMatch(homeSource, /<select\b/);
  for(const placement of ['composer-left','composer-right','top','desktop','tray','taskbar']){
    restored.manage('account-a',{action:'layout',id:second.id,patch:{placement}});
    assert.equal(new WidgetStore(root,state).load('account-a').instances[0].placement,placement,'embedded placements survive restart');
  }
  restored.manage('account-a',{action:'layout',id:second.id,patch:{dockPosition:.73}});
  assert.equal(new WidgetStore(root,state).load('account-a').instances[0].dockPosition,.73,'relative header position survives restart');
  const {ThemeStorage}=require('../src/main/theme-storage.ts');
  const storage = new ThemeStorage(state);
  const legacyLayout = widgetStorageId('legacy', 'layout');
  const legacyData = widgetStorageId('legacy', first.id);
  const saved = [{ ...first, placement: 'bottom' }, second];
  storage.request(legacyLayout, { operation: 'set', key: 'instances', value: saved });
  storage.request(legacyData, { operation: 'set', key: 'city', value: 'Tallinn' });
  const beforeRecovery = restored.load('account-a').instances;
  assert.ok(!beforeRecovery.some((item: any) => item.id === first.id));
  assert.equal(restored.recoverLayout('legacy', 'account-a', storage), 2, 'one missing card and one private setting');
  const recovered = new WidgetStore(root,state);
  assert.equal(recovered.recoverLayout('legacy', 'account-a', storage), 0);
  const shared = recovered.load('account-b').instances;
  assert.deepEqual(shared.slice(0, -1), beforeRecovery, 'existing geometry stays intact');
  assert.deepEqual(shared.at(-1), { ...first, placement: 'composer-left' }, 'legacy lower strips migrate to a composer gutter');
  assert.equal(storage.read(recovered.storageId('account-a', first.id)).values.city, 'Tallinn');
  assert.equal(storage.read(recovered.storageId('account-b', first.id)).values.city, undefined);
  assert.deepEqual(storage.read(legacyLayout).values.instances, saved);
  assert.equal(storage.read(legacyData).values.city, 'Tallinn');
  const fit = restored.manage('sizing-test', {action:'install',projectId:'smart-home'}).instances.at(-1);
  assert.equal(fit.sizing,'fixed');
  assert.equal(fit.shape ?? 'auto', 'auto');
  restored.manage('sizing-test',{action:'layout',id:fit.id,patch:{shape:'vertical'}});
  const loadFit = () => new WidgetStore(root,state).load('sizing-test').instances.find((item: any) => item.id === fit.id);
  const shaped = loadFit();
  assert.deepEqual(shaped, {...fit, shape:'vertical', width:180, height:120});
  assert.throws(()=>restored.manage('sizing-test',{action:'layout',id:fit.id,patch:{shape:'round'}}), /widget_invalid_layout/);
  restored.manage('sizing-test',{action:'layout',id:fit.id,patch:{shape:'auto'}});
  assert.equal(loadFit().shape, 'auto');
  restored.manage('sizing-test',{action:'layout',id:fit.id,patch:{height:48,sizing:'fixed'}});
  const fixed = loadFit();
  assert.equal(fixed.sizing,'fixed');assert.equal(fixed.height,48);
  restored.manage('sizing-test',{action:'layout',id:fit.id,patch:{sizing:'content'}});
  assert.equal(loadFit().sizing,'fixed','legacy content sizing no longer controls geometry');
  assert.throws(()=>restored.manage('sizing-test',{action:'layout',id:fit.id,patch:{sizing:'invalid'}}));
  const { WIDGET_PRESETS, resolveWidgetShapeSize } = require('../src/main/widget-shape.ts');
  assert.equal(WIDGET_PRESETS.length, 4);
  for (const preset of WIDGET_PRESETS) {
    const snapshot = restored.manage('sizing-test', {action:'layout',id:fit.id,patch:{shape:preset.shape}});
    const instance = snapshot.instances.find((item:any)=>item.id===fit.id);
    assert.deepEqual([instance.width,instance.height],[preset.width,preset.height]);
    assert.deepEqual(resolveWidgetShapeSize(instance,preset.shape),{width:preset.width,height:preset.height});
  }
  assert.deepEqual(resolveWidgetShapeSize({width:1400,height:1000},'auto'),{width:1400,height:1000},'full has no artificial maximum');
  const custom = restored.manage('sizing-test',{action:'layout',id:fit.id,patch:{shape:'auto',width:740,height:540}}).instances.at(-1);
  assert.deepEqual([custom.width,custom.height],[740,540]);
  assert.match(docs.readme,/BEM/);
  assert.match(docs.readme,/Chatter owns the rectangle/);
  assert.ok(fs.existsSync(path.join(root,'ui-components.d.ts')));
  assert.ok(fs.existsSync(path.join(root,'docs/ui-components.md')));
  const deletionRoot = path.join(directory, 'deletion-projects');
  const deletionState = path.join(directory, 'deletion-state');
  const deletions = new WidgetStore(deletionRoot, deletionState);
  const keptDraft = { ...deletions.projects.readDraft('clock'), id: 'kept', name: 'Keep me' };
  deletions.projects.writeDraft(keptDraft);
  const kept = deletions.manage('account-a', { action: 'install', projectId: 'kept' }).instances[0];
  deletions.manage('account-a', { action: 'install', projectId: 'clock' });
  const otherAccount = deletions.manage('account-b', { action: 'install', projectId: 'clock' }).instances.at(-1);
  const deleted = deletions.manage('account-a', { action: 'delete-project', projectId: 'clock' });
  assert(!deleted.projects.some((item:any) => item.id === 'clock'));
  assert(!deleted.profiles.some((item:any) => item.id === 'clock'));
  assert.deepEqual(deleted.instances, [kept], 'deleting a project preserves other widgets');
  assert.deepEqual(deletions.load('account-b').instances, [kept], 'both accounts see the remaining device layout');
  assert.throws(() => deletions.storageId('account-b', otherAccount.id), /widget_not_found/);
  assert(!fs.existsSync(path.join(deletionRoot, '.drafts/clock')));
  assert(fs.readdirSync(path.join(deletionRoot, '.trash')).some(file => file.startsWith('clock-')), 'source uses the existing theme trash');
  const restarted = new WidgetStore(deletionRoot, deletionState);
  assert(!restarted.load('account-a').projects.some((item:any) => item.id === 'clock'), 'deleted builtins do not reappear after restart');
  assert.deepEqual(restarted.load('account-a').instances, [kept]);
  // Draft-only and broken projects must be deletable without compiling or publishing them.
  restarted.projects.writeDraft({ ...keptDraft, id: 'broken' });
  fs.writeFileSync(path.join(deletionRoot, '.drafts/broken/theme.json'), '{');
  restarted.manage('account-a', { action: 'delete-project', projectId: 'broken' });
  restarted.manage('account-a', { action: 'delete-project', projectId: 'smart-home' });
  const examples = restarted.manage('account-a', { action: 'docs' }).sdk.examples;
  assert.equal(fs.readFileSync(examples.clock, 'utf8'), source);
  assert.match(fs.readFileSync(examples['smart-home'], 'utf8'), /get_smart_devices/);
  assert.deepEqual(restarted.load('account-a').projects.map((item:any) => item.id), ['kept']);
  assert.throws(() => restarted.manage('account-a', { action: 'delete-project', projectId: '../kept' }), /widget_not_found/);
  assert.throws(() => restarted.manage('account-a', { action: 'delete-project', projectId: 'missing' }), /appearance_not_found/);
  // An author can intentionally create a new project with the same id later.
  restarted.projects.writeDraft({ ...keptDraft, id: 'clock' });
  const recreated = restarted.manage('account-b', { action: 'install', projectId: 'clock' });
  assert.equal(projectInstances(recreated, 'clock').length, 1);
  assert.notEqual(recreated.instances.at(-1).id, otherAccount.id, 'old removed instances never resurrect');
  console.log('PASS library deletion: installed, draft-only, broken, device layout, restart, path guards and recreation');
  console.log(
    'PASS widgets: shared device layout, account-scoped data, idempotent recovery, layout/reorder persistence, invalid-update retention, metadata-only docs and path guards',
  );
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
