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
  let result = store.manage('account-a', { action: 'install', projectId: 'clock' });
  const first = result.instances[0];
  result = store.manage('account-a', { action: 'install', projectId: 'clock' });
  const second = result.instances[1];
  assert.notEqual(first.id, second.id);
  assert.equal(store.load('account-b').instances.length, 0);
  assert.notEqual(widgetStorageId('account-a', first.id), widgetStorageId('account-b', first.id));
  assert.throws(() => store.storageId('account-b', first.id), /widget_not_found/);
  store.manage('account-a', {
    action: 'layout',
    id: first.id,
    patch: { placement: 'top', chrome: 'minimal', x: -100, width: 240 },
  });
  store.manage('account-a', {
    action: 'layout',
    id: second.id,
    patch: { placement: 'top', beforeId: first.id },
  });
  result = store.load('account-a');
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
  const restored = new WidgetStore(root, state);
  assert.equal(restored.load('account-a').instances[0].id, second.id, 'layout survives restart');
  restored.manage('account-a', { action: 'remove', id: first.id });
  assert.equal(restored.load('account-a').instances.length, 1);
  assert.equal(restored.load('account-a').profiles.length, 1, 'remove instance keeps project');
  const docs = restored.manage('account-a', { action: 'docs' });
  assert(!('profiles' in docs.workspace), 'discovery returns metadata, not entire source files');
  assert.match(docs.readme, /docs\/runtime-tools.md/);
  assert.match(fs.readFileSync(path.join(root,'docs/runtime-tools.md'),'utf8'), /useToolResource/);
  assert.throws(() => restored.manage('account-a', { action: 'read-draft', id: '../escape' }));
  const home = restored.manage('account-b', { action: 'install', projectId: 'smart-home' });
  assert.equal(home.instances.length, 1, 'smart-home example compiles and installs');
  for(const placement of ['composer-left','composer-right','top']){
    restored.manage('account-a',{action:'layout',id:second.id,patch:{placement}});
    assert.equal(new WidgetStore(root,state).load('account-a').instances[0].placement,placement,'embedded placements survive restart');
  }
  restored.manage('account-a',{action:'layout',id:second.id,patch:{dockPosition:.73}});
  assert.equal(new WidgetStore(root,state).load('account-a').instances[0].dockPosition,.73,'relative header position survives restart');
  const {ThemeStorage}=require('../src/main/theme-storage.ts');
  new ThemeStorage(state).request(widgetStorageId('legacy','layout'),{operation:'set',key:'instances',value:[{...second,placement:'bottom'}]});
  assert.equal(restored.load('legacy').instances[0].placement,'composer-left','legacy lower strips migrate to an existing composer gutter');
  console.log(
    'PASS widgets: shared projects, independent/account-scoped instances, layout/reorder persistence, invalid-update retention, metadata-only docs and path guards',
  );
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
