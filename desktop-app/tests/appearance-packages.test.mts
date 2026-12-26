import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { AppearancePackages } = require('../src/main/appearance-packages.ts');
const { appearanceDependencies, compileAppearanceProject } = require('../src/main/appearance-project.ts');
const { buildEmbeddedWidget } = require('../src/main/embedded-widgets.ts');
const { LocalAppearanceStore } = require('../src/main/local-appearance.ts');
const { newAppearance } = require('../src/main/appearance-schema.ts');
const ts = require('typescript');
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'chatter-packages-test-'));
const project = {
  entry: 'App.tsx', files: {
    'App.tsx': `import React from 'react'; import {clsx} from 'clsx'; import {useSyncExternalStore} from 'use-sync-external-store/shim'; export default function App(){return <b className={clsx('ready', {shared: useSyncExternalStore === React.useSyncExternalStore})}>Packages work</b>}`,
    'package.json': JSON.stringify({ dependencies: { clsx: '2.1.1', 'use-sync-external-store': '1.2.0' }, scripts: { preinstall: 'node -e "process.exit(17)"' } }),
  } as Record<string, string>,
};
const runtime = async () => ({ node: process.execPath, npm: process.env.npm_execpath || path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js') });
try {
  const cache = path.join(temporary, 'cache');
  const manager = new AppearancePackages(cache, '', runtime);
  assert.equal((await manager.settings()).downloadsAllowed, false);
  assert.deepEqual(compileAppearanceProject(project, ts).diagnostics, []);
  await assert.rejects(manager.prepare(project), /downloads are disabled/);
  for (const dependencies of [{ clsx: '^2.1.1' }, { clsx: 'https://example.com/a.tgz' }, { clsx: 'file:../secret' }, { react: '18.3.1' }])
    assert.throws(() => appearanceDependencies({ ...project, files: { ...project.files, 'package.json': JSON.stringify({ dependencies }) } }));
  await manager.setDownloadsAllowed(true);
  // This uses real npm registry downloads and the actual browser bundler, not a fixture bundle.
  const [a, b] = await Promise.all([manager.prepare(project), manager.prepare(project)]);
  assert.deepEqual(a, b);
  const lock = JSON.parse(a.lock);
  assert.equal(lock.packages['node_modules/clsx'].version, '2.1.1');
  assert.equal(lock.packages['node_modules/react'], undefined, 'peer React is supplied by the host');
  const React = { useSyncExternalStore: () => 'host', createElement: (tag: string, props: any, text: string) => ({ tag, ...props, text }) };
  const packages = { exports: {} as any };
  new Function('require', 'module', 'exports', a.code)((name: string) => {
    assert.equal(name, 'react'); return React;
  }, packages, packages.exports);
  assert.equal(packages.exports['clsx'].clsx('a', { b: true }), 'a b');
  assert.equal(packages.exports['use-sync-external-store/shim'].useSyncExternalStore, React.useSyncExternalStore);
  const locked = { ...project, files: { ...project.files, 'package-lock.json': a.lock } };
  await manager.setDownloadsAllowed(false);
  const restarted = new AppearancePackages(cache, '', async () => { throw Error('Must not initialize Node or npm on cache hit'); });
  assert.deepEqual(await restarted.prepare(locked), a, 'locked project starts offline after the setting is disabled');
  assert.deepEqual(await restarted.prepare(project), a, 'original draft also uses the prepared cache');
  await assert.rejects(restarted.prepare({ ...project, files: { ...project.files, 'App.tsx': "import x from 'clsx/lite'; export default function App(){return x('ok')}" } }), /downloads are disabled/);
  const tampered = JSON.parse(a.lock); tampered.packages['node_modules/clsx'].resolved = 'file:../secret';
  await assert.rejects(restarted.prepare({ ...locked, files: { ...locked.files, 'package-lock.json': JSON.stringify(tampered) } }), /integrity-checked/);

  // The shell and the widget view share the same React component and package lock.
  const widget = { ...locked, entry: 'Widget.tsx', files: { ...locked.files,
    'Widget.tsx': `import { defineWidget } from '@chatter/ui';
      import View from './App';
      export default defineWidget({ controller() { return {} }, view: View });`,
  } };
  const built = buildEmbeddedWidget(widget, a);
  assert.ok(!built.imports.includes('clsx'));
  const mount = vm.runInNewContext('(' + built.code.replace('export default ', '') + ')');
  const surface = mount({ location: {}, navigator: {} }, {}, { module(name: string) {
    if (name === '@chatter/ui') return { defineWidget: ({ view }: { view: () => unknown }) => view };
    assert.equal(name, 'react');
    return React;
  }, style() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(surface.Component())), { tag: 'b', className: 'ready shared', text: 'Packages work' });

  // Lock/source portability through the existing draft -> publish -> ZIP -> import path.
  const store = new LocalAppearanceStore(path.join(temporary, 'themes'));
  const profile = { ...newAppearance('packages'), shell: { version: 1, language: 'tsx', scope: 'workspace', ...project } };
  store.writeDraft(profile);
  store.writeDependencyLock('packages', project, a.lock);
  const saved = store.readDraft('packages');
  store.change({ action: 'save', profile: saved, apply: false });
  const target = new LocalAppearanceStore(path.join(temporary, 'imported'));
  const imported = target.importBundle(store.exportBundle('packages'));
  assert.equal(imported.shell.files['package-lock.json'], a.lock);
  assert.equal(imported.shell.files['package.json'], project.files['package.json']);
  if (process.env.CHATTER_PACKAGES_ELECTRON === '1') {
    const fixture = path.join(temporary, 'fixture.json');
    await fs.writeFile(fixture, JSON.stringify({ project: locked, bundle: a, directory: temporary, runtime: await runtime() }));
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const result = await promisify(execFile)(require('electron'), [fileURLToPath(new URL('./appearance-packages.electron.cjs', import.meta.url)), fixture], { env, windowsHide: true, timeout: 45_000 });
    console.log(result.stdout.trim());
  }
  console.log('PASS real npm + browser bundle, exact versions, shared React, scripts ignored, concurrent preparation, persisted offline cache, lock validation, embedded rendering, snapshot and ZIP portability');
} finally { await fs.rm(temporary, { recursive: true, force: true }); }
