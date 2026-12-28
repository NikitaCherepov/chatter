import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url),
  { EmbeddedWidgets, runtimeWidgetProfile, widgetCardError } = require("../src/main/embedded-widgets.ts"),
  { widgetEffectProfile, overlayOnly } = require("../src/main/widget-effects.ts"),
  { ThemeStorage } = require("../src/main/theme-storage.ts");
class Owner extends EventEmitter {
  isDestroyed = () => false;
  messages: any[] = [];
  send = (...args: any[]) => this.messages.push(args);
}
const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "chatter-embedded-unit-"),
);
const manager = new EmbeddedWidgets(new ThemeStorage(directory), () => ({
  data: new Uint8Array([1, 2]),
  mimeType: "image/png",
}));
const a = new Owner(),
  b = new Owner();
const identity = { scope: 'account', instanceId: 'counter-1', projectId: 'counter', name: 'Counter' };
const prepareCard = (source: string) => manager.prepare(a, { entry: 'App.tsx', files: { 'App.tsx': source } }, 'counter', identity);
const card = prepareCard("import {defineWidget as widget} from '@chatter/ui'; export default widget({controller(){return {}}, view(){return null}})");
assert.equal(manager.openView(a, card.token), JSON.stringify([identity.scope, identity.instanceId]));
manager.release(a, card.token);
const project = {
  entry: "App.tsx",
  files: {
    "App.tsx": `import React from 'react'; import { defineWidget } from '@chatter/ui'; import './styles.css';
      export default defineWidget({
        controller() { return { title: 'Widget' } },
        view({ title }) { return <b>{title}</b> }
      })`,
    "styles.css": "body{color:red}",
  },
};
const first = manager.prepare(a, project, "test-a"),
  second = manager.prepare(a, project, "test-b");
assert.notEqual(first.token, second.token);
assert.equal(
  first.url,
  second.url,
  "same code reuses one compiled ES module, state stays per factory call",
);
assert.equal(manager.response(first.url).status, 200);
const source = await manager.response(first.url).text();
assert(!source.includes("new Function("));
assert(!source.includes("eval("));
const mount = (
  await import(
    "data:text/javascript;base64," + Buffer.from(source).toString("base64")
  )
).default;
const styles: string[] = [];
const rendered = mount(
  {},
  {},
  {
    module: (name: string) => name === '@chatter/ui'
      ? { defineWidget: (definition: any) => definition.view }
      : { __esModule: true, default: { createElement: () => null } },
    style: (s: string) => styles.push(s),
  },
);
assert.equal(typeof rendered.Component, "function");
assert.equal(styles[0], "body{color:red}");
manager.storageRequest(a, first.token, {
  operation: "set",
  key: "count",
  value: 3,
});
assert.equal(
  manager.storageRequest(a, second.token, { operation: "read" }).values.count,
  undefined,
);
assert.throws(() =>
  manager.storageRequest(b, first.token, { operation: "read" }),
);
assert.equal(a.messages.at(-1)[1].token, first.token);
manager.setVisibility(a, false);
assert.equal(a.messages.at(-1)[1].visible, false);
manager.release(b, first.token);
assert.equal(manager.response(first.url).status, 200);
a.emit("did-start-navigation", {}, "file:///app", true, true);
assert.equal(
  manager.response(first.url).status,
  200,
  "hash navigation retains the instance",
);
a.emit("did-start-navigation", {}, "file:///app", false, true);
assert.equal(
  manager.response(first.url).status,
  404,
  "reload releases old instances",
);
assert.throws(() => prepareCard("import fs from 'node:fs';" + project.files['App.tsx']), /Unsupported module/);
for (const source of [
  "// export default defineWidget({})\nexport default function App(){ return null }",
  "function defineWidget(x){return x}; export default defineWidget({controller(){},view(){}})",
  "import {defineWidget} from '@chatter/ui'; const x=defineWidget({controller(){},view(){}}); export default x",
  "import {defineWidget} from '@chatter/ui'; export default defineWidget({controller(){}})",
  "import {defineWidget} from '@chatter/ui'; export default defineWidget({controller: false, view(){}})",
]) {
  assert.throws(() => prepareCard(source), /export default defineWidget/);
}
const html = { entry: 'index.html', files: { 'index.html': '<p>HTML</p>' } };
assert.throws(() => manager.prepare(a, html), /export default defineWidget/);
const packaged = new EmbeddedWidgets(new ThemeStorage(directory), () => {}, undefined, () => assert.fail('requested incompatible widget packages'));
await assert.rejects(packaged.prepareAsync(a, { ...html, files: { ...html.files, 'package.json': '{}' } }), /export default defineWidget/);
const mixed = { ...project, files: { ...project.files, 'effects.tsx': 'export function WindowOverlay(){return null}' } };
assert.throws(() => manager.prepare(a, mixed), /Remove effects.tsx/);
for (const old of [html, mixed, { entry: 'App.tsx', files: { 'App.tsx': "throw Error('must never run'); export default () => null" } }]) {
  const saved = runtimeWidgetProfile({ id: 'old', shell: { ...old, language: old === html ? 'html' : 'tsx' } });
  assert.match(widgetCardError(saved), /defineWidget/);
  assert.equal(widgetEffectProfile(saved), undefined, 'an incompatible project cannot start a controller');
}
const overlay = runtimeWidgetProfile({ id: 'overlay', shell: { ...mixed, entry: 'effects.tsx', language: 'tsx' } });
assert.ok(overlayOnly(overlay));
assert.equal(widgetCardError(overlay), undefined);
assert.equal(widgetEffectProfile(overlay).effectSource, mixed.files['effects.tsx']);

const layered = runtimeWidgetProfile({ id: 'layered', shell: { ...project, language: 'tsx',
  files: { ...project.files, 'App.tsx': project.files['App.tsx'] + `
    export function WindowOverlay() { return null }
    export { WindowOverlay as DesktopOverlay }
    export function ContentOverlay() { return null }
  ` } } });
const effect = widgetEffectProfile(layered);
const { compileEffect } = require('../src/main/native-effect-frame.ts');
const program = await compileEffect(effect.effectSource, effect.effectFiles, true);
assert.deepEqual(program.layers, ['ContentOverlay', 'WindowOverlay', 'DesktopOverlay']);
assert.ok(program.shared && program.desktop);

// The card's view and imports stay in the same isolated frame as its controller.
const remote = { ...project, language: 'tsx', files: { ...project.files,
  'App.tsx': project.files['App.tsx'].replace('defineWidget({', "defineWidget({render: 'controller',"),
} };
const prepared = manager.prepare(a, remote, 'counter', identity);
assert.equal(prepared.isolated, true);
assert.equal(prepared.url, '');
const isolatedProfile = widgetEffectProfile(runtimeWidgetProfile({ id: 'remote', shell: remote }));
assert.match(isolatedProfile.effectFiles['App.tsx'], /<b>/);
assert.ok((await compileEffect(isolatedProfile.effectSource, isolatedProfile.effectFiles, true)).shared);
manager.release(a, prepared.token);

const projection = widgetEffectProfile(runtimeWidgetProfile({ id: 'glow', shell: {
  entry: 'effects.tsx', language: 'tsx', files: {
    'effects.tsx': "export { WindowOverlay, DesktopOverlay } from './layers/Glow'",
    'layers/Glow.tsx': "import './glow.css'; export function WindowOverlay(){} export { WindowOverlay as DesktopOverlay }",
    'layers/glow.css': '.glow { fill: orange }',
    'unused.css': 'body { background: black }',
  },
} }));
const glow = await compileEffect(projection.effectSource, projection.effectFiles, true);
assert.match(glow.css, /\.glow\s*\{\s*fill:\s*orange/);
assert.doesNotMatch(glow.css, /background/);
await assert.rejects(compileEffect(projection.effectSource, { 'layers/Glow.tsx': projection.effectFiles['layers/Glow.tsx'] }, true),
  /layers\/Glow\.tsx:1:.*File not found: \.\/glow\.css/);

// The packaged checker sees nested sources and the same SDK as the editor.
if (require('../src/main/local-appearance.ts').LocalAppearanceStore.libraryTypesDirectory()) {
  const { checkEffects } = require('../src/main/widget-typecheck-worker.ts');
  const diagnostics = checkEffects({
    'effects.tsx': "export {WindowOverlay} from './layers/Glow'",
    'layers/Glow.tsx': `import React from 'react'; import { SpatialObject, useAnchors } from '@chatter/ui';
      export function WindowOverlay(){return <SpatialObject anchor={useAnchors().at(-1)} width="oops" height={36}/>}`,
  });
  assert.deepEqual(diagnostics.map(({file, line}: any) => [file, line]), [['layers/Glow.tsx', 2]]);
  assert.match(diagnostics[0].message, /number/);
}

// Previews use the same storage engine, with a separate backing namespace.
const previewStorage = new ThemeStorage(path.join(directory, 'preview'));
const isolated = manager.prepare(a, project, 'test-a', undefined, previewStorage);
manager.storageRequest(a, isolated.token, { operation: 'set', key: 'previewOnly', value: true });
assert.equal(manager.storageRequest(a, isolated.token, { operation: 'read' }).values.previewOnly, true);
assert.equal(new ThemeStorage(directory).read('test-a').values.previewOnly, undefined);
manager.release(a, isolated.token);
manager.releaseOwner(a);
console.log(
  "PASS widget cards: defineWidget API, CSS imports, incompatible drafts, standalone effects, instance isolation and cleanup",
);
