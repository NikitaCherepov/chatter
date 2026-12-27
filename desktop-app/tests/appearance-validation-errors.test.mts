import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const { parseAppearanceProject, APPEARANCE_PROJECT_LIMITS } = require('../src/main/appearance-project.ts');
const { newAppearance, parseAppearanceProfile } = require('../src/main/appearance-schema.ts');
const { validateAppearanceCode } = require('../src/renderer/lib/appearance-validation.ts');
const project = { entry: 'App.tsx', files: { 'App.tsx': 'export default function App(){return <main>Theme</main>}', 'styles.css': '/*' + 'x'.repeat(114585) + '*/' } };
assert.equal(APPEARANCE_PROJECT_LIMITS.sourceLength, 1_500_000);
assert.ok(parseAppearanceProject(project));
const tooLarge = { ...project, files: { ...project.files, 'styles.css': 'x'.repeat(APPEARANCE_PROJECT_LIMITS.sourceLength + 1) } };
assert.throws(() => parseAppearanceProject(tooLarge), (error: any) => {
  assert.equal(error.message, 'appearance_project_limit');
  assert.ok(error.diagnostics[0].message.includes(String(APPEARANCE_PROJECT_LIMITS.sourceLength)));
  assert.ok(error.diagnostics[0].message.includes('2 files'));
  return true;
});
assert.throws(() => parseAppearanceProject({ entry: 'Missing.tsx', files: project.files }), (error: any) => error.diagnostics[0].message.includes('Missing.tsx'));

// Run the actual main-process read-draft boundary and renderer workspace tool in one VM.
const main = fs.readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');
const readCase = main.slice(main.indexOf("    case 'read-draft':"), main.indexOf("    case 'write-draft':"));
const service = fs.readFileSync(new URL('../src/renderer/lib/appearance-service.ts', import.meta.url), 'utf8');
const local = service.slice(service.indexOf('export async function localAppearance('), service.indexOf('export async function fetchAppearance('));
const workspace = service.slice(service.indexOf('export async function executeAppearanceWorkspace('), service.indexOf('export function useAppearance('));
let draft: any = { ...newAppearance('test'), shell: { version: 1, language: 'tsx', scope: 'workspace', ...tooLarge } };
const context: any = { appearancePackages: {prepare: async () => undefined}, exports: {}, parseAppearanceProfile, validateAppearanceCode, Object, Error,
  store: { readDraft: () => parseAppearanceProfile(draft) },
  window: { electronAPI: { localAppearance: (payload: any) => context.readFromMain(payload) } } };
vm.createContext(context);
vm.runInContext(ts.transpileModule('async function readFromMain(payload){switch("read-draft"){' + readCase + '}}\n' + local + workspace,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, context);
const rejected = await context.executeAppearanceWorkspace({ action: 'preview', id: 'test', checkOnly: true });
assert.equal(rejected.error, 'appearance_project_limit');
assert.ok(rejected.diagnostics[0].message.includes(String(APPEARANCE_PROJECT_LIMITS.sourceLength)), 'main IPC must retain structured diagnostics instead of serializing an exception');
draft = { ...draft, shell: { ...draft.shell, files: project.files } };
const wrong = await context.executeAppearanceWorkspace({ action: 'preview', kind: 'appearance', id: 'test' });
assert.equal(wrong.error, 'appearance_kind_mismatch');
assert.match(wrong.message, /suggest_shell/);
assert.equal((await context.executeAppearanceWorkspace({ action: 'preview', kind: 'shell', id: 'test', checkOnly: true })).kind, 'shell');
assert.equal((await context.executeAppearanceWorkspace({ action: 'preview', id: 'test', checkOnly: true })).status, 'valid');
draft = { ...draft, shell: { ...draft.shell, files: { 'App.tsx': 'export default function App(){return <main>}' } } };
const syntax = await context.executeAppearanceWorkspace({ action: 'preview', id: 'test', checkOnly: true });
assert.equal(syntax.error, 'appearance_build_failed');
assert.equal(syntax.diagnostics[0].file, 'App.tsx');
draft = { id: 'test', name: 'Shore', revision: 0, wallpaper: true, background: { type: 'image', image: 'assets/shore.webp' } };
for (const checkOnly of [true, false]) {
  let offered = false;
  const result = await context.executeAppearanceWorkspace({ action: 'preview', kind: 'appearance', id: 'test', checkOnly },
    (profile: any) => { offered = profile.wallpaper; });
  assert.equal(result.wallpaper, true);
  assert.equal(offered, !checkOnly);
}
draft = newAppearance('test');
assert.match((await context.executeAppearanceWorkspace({ action: 'preview', kind: 'shell', id: 'test' })).message, /suggest_appearance/);
const native = draft;
for (const [patch, path, received, expected] of [
  [{ effects: [{ type: 'particles', count: 161 }] }, 'effects[0].count', 161, '1 to 160'],
  [{ effects: [{ type: 'particles', size: [10, 4] }] }, 'effects[0].size[1]', 4, '10 to 128'],
  [{ animations: { assistantMessage: { effect: 'ink', duration: 2000 } } }, 'animations.assistantMessage.duration', 2000, '50 to 1600'],
  [{ dark: { ...native.dark, text: 'red' } }, 'dark.text', 'red', '#RRGGBB'],
  [{ geometry: { ...native.geometry, radiuss: 7 } }, 'geometry.radiuss', 'radiuss', 'radius'],
  [{ backgroundDark: { type: 'image', image: 'http://user:secret@host/image.png' } }, 'backgroundDark.image', '<string>', 'HTTPS'],
] as const) {
  draft = { ...native, ...patch };
  for (const checkOnly of [true, false]) {
    const result = await context.executeAppearanceWorkspace({ action: 'preview', kind: 'appearance', id: 'test', checkOnly },
      () => assert.fail('an invalid draft must not produce a proposal'));
    assert.equal(result.error, 'appearance_invalid');
    const [diagnostic] = result.diagnostics;
    assert.equal(diagnostic.file, 'theme.json');
    assert.equal(diagnostic.path, path);
    assert.equal(diagnostic.received, received);
    assert.ok(diagnostic.expected.includes(expected));
    assert.ok(!JSON.stringify(result).includes('secret'));
  }
}
draft = {
  ...native, light: { ...native.light, text: '#fff' }, geometry: { ...native.geometry, radiuss: 12 },
  effects: [{ type: 'particles', count: '100', speed: [-1, 999] }, null],
  styles: '.message-assistant::after { width:999px; height:800px; }',
  animations: { userMessage: { keyframes: 'bloom', duration: 2000 } },
};
for (const checkOnly of [true, false]) {
  const result = await context.executeAppearanceWorkspace({ action: 'preview', id: 'test', checkOnly },
    () => assert.fail('a partially valid draft must not produce a proposal'));
  assert.deepEqual(result.diagnostics.map((item: any) => item.path ?? item.column), [
    29, 42, 'effects[0].count', 'effects[0].speed[0]', 'effects[0].speed[1]', 'effects[1]',
    'animations.userMessage.duration', 'light.text', 'geometry.radiuss',
  ]);
}
draft = { ...native, ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['unknown' + i, true])) };
const limited = await context.executeAppearanceWorkspace({ action: 'preview', id: 'test', checkOnly: true });
assert.equal(limited.diagnostics.length, 20);
assert.equal(limited.diagnostics[19].path, 'unknown19');
draft = native;
assert.equal((await context.executeAppearanceWorkspace({ action: 'preview', id: 'test', checkOnly: true })).status, 'valid');
// A broken manifest used to hide all source diagnostics until a second tool call.
const { LocalAppearanceStore } = require('../src/main/local-appearance.ts');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-validate-shell-'));
try {
  context.store = new LocalAppearanceStore(directory);
  const folder = path.join(directory, '.drafts', 'test');
  fs.mkdirSync(folder, { recursive: true });
  const shell = { version: 2, scope: 'bad', language: 'react', entry: 'Missing.tsx' };
  fs.writeFileSync(path.join(folder, 'theme.json'), JSON.stringify({ ...native, shell }));
  const broken = 'const invalid = ; export default function App() { return null }';
  for (const file of ['App.tsx', 'Panel.tsx']) fs.writeFileSync(path.join(folder, file), broken);
  for (const checkOnly of [true, false]) {
    const result = await context.executeAppearanceWorkspace({ action: 'preview', kind: 'shell', id: 'test', checkOnly },
      () => assert.fail('a rejected shell must not trigger preview'));
    assert.equal(result.error, 'appearance_invalid');
    assert.deepEqual(result.diagnostics.map((item: any) => item.path ?? item.file).sort(),
      ['App.tsx', 'Panel.tsx', 'shell.entry', 'shell.language', 'shell.scope', 'shell.version']);
  }
  fs.writeFileSync(path.join(folder, 'Panel.tsx'), 'const bad = ;\n'.repeat(30));
  const capped = await context.executeAppearanceWorkspace({ action: 'preview', kind: 'shell', id: 'test', checkOnly: true });
  assert.equal(capped.diagnostics.length, 20);
  assert.ok(capped.diagnostics.some((item: any) => item.file === 'Panel.tsx'));
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
console.log('PASS: combined manifest and TSX diagnostics, shared cap, multi-file budget, exact limit/missing-entry diagnostics, actual main-to-renderer error transport and checkOnly validation without proposal');
