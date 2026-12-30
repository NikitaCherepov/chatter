import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LocalAppearanceStore } = require('../src/main/local-appearance.ts');
const { WidgetStore } = require('../src/main/widgets.ts');
const { newAppearance } = require('../src/main/appearance-schema.ts');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-starters-'));
const packages = path.resolve(import.meta.dirname, '../starters');
const themes = () => {
  const store = new LocalAppearanceStore(path.join(root, 'themes'));
  store.installStarters(path.join(packages, 'themes'));
  return store;
};
const widgets = () => new WidgetStore(path.join(root, 'widgets'), path.join(root, 'state'), path.join(packages, 'widgets'));
try {
  const store = themes();
  const { appearance, workspace } = store.load();
  assert.equal(appearance.activeId, null);
  assert.deepEqual(workspace.profiles.filter(p => p.builtin).map(p => p.id).sort(), ['mint-garden', 'rain-live', 'roof-post-spatial']);
  const existing = newAppearance('legacy');
  const migrated = store.migrate({ activeId: existing.id, profiles: [existing] }, {}, []);
  assert.equal(migrated.appearance.activeId, existing.id);
  store.change({ action: 'delete', id: 'rain-live', revision: migrated.appearance.revision });
  const edited = store.readDraft('mint-garden');
  store.writeDraft({ ...edited, name: 'Local garden' });
  const reopened = themes();
  assert.equal(reopened.readDraft('mint-garden').name, 'Local garden');
  assert.equal(reopened.load().appearance.activeId, existing.id);
  assert.ok(!reopened.load().appearance.profiles.some(p => p.id === 'rain-live'));

  const first = widgets();
  const clean = first.load('a');
  assert.deepEqual(clean.instances, []);
  assert.deepEqual(clean.projects.filter(p => p.builtin && p.installed && !p.pending && !p.error).map(p => p.id).sort(),
    ['andrey-fairy', 'clock', 'pocket-reef', 'pond-hop', 'postcat-bed', 'postcat-bowl', 'postcat-spatial', 'silk-rover', 'sky-garden', 'smart-home', 'workshop-trail']);
  first.manage('a', { action: 'delete-project', projectId: 'clock' });
  assert.equal(first.manage('b', { action: 'install', projectId: 'smart-home', installedOnly: true }).instances.length, 1);
  const added = first.manage('a', { action: 'install', projectId: 'pond-hop', installedOnly: true });
  first.manage('a', { action: 'delete-project', projectId: 'postcat-bed' });
  const again = widgets();
  assert.deepEqual(again.load('a').instances, added.instances);
  assert.deepEqual(again.load('b').instances.map(i => i.projectId), ['smart-home']);
  assert.ok(!again.load('a').projects.some(p => p.id === 'clock'));

  const legacyDir = path.join(root, 'legacy');
  const legacy = new WidgetStore(legacyDir, path.join(root, 'state2'));
  legacy.projects.writeDraft({ ...legacy.projects.readDraft('clock'), name: 'My clock' });
  const upgraded = new WidgetStore(legacyDir, path.join(root, 'state2'), path.join(packages, 'widgets')).load('a');
  assert.ok(upgraded.projects.some(p => p.id === 'clock' && p.name === 'My clock' && !p.installed && !p.builtin));
  assert.ok(upgraded.projects.some(p => p.id === 'smart-home' && p.installed && p.builtin && !p.pending));
  assert.ok(!again.load('a').projects.some(p => p.id === 'postcat-bed'));
  console.log('PASS starter themes and widgets: migration, opt-in, drafts, deletion, restart, account layouts');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
