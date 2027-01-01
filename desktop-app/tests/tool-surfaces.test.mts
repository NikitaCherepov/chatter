import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const types = require('../src/main/tool-surfaces-types.ts');
const en = require('../src/renderer/i18n/locales/en/translation.json');
const t = (key: string) => key.split('.').reduce((v: any, k: string) => v?.[k], en) ?? key;
const storage = new Map<string, string>(),
  calls: any[] = [];
let finishDock: (() => void) | undefined;
const storageListeners: ((event: {key: string; newValue: string}) => void)[] = [];
const fakeWindow = {
  addEventListener: (name: string, fn: typeof storageListeners[number]) => {
    if (name === 'storage') storageListeners.push(fn);
  },
  electronAPI: {
    openToolWindow: async (p: any) => {
      calls.push(['open', p]);
    },
    dockToolWindow: async (id: string) => {
      calls.push(['dock', id]);
      if (id === 'browser') await new Promise<void>((resolve) => (finishDock = resolve));
    },
  },
};
function load(file: string, deps: any = {}) {
  const result: any = { exports: {} };
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(new URL('../src/renderer/lib/' + file + '.ts', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    {
      exports: result.exports,
      window: fakeWindow,
      console,
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
      require: (key: string) => {
        if (deps[key]) return deps[key];
        throw Error(key);
      },
    },
  );
  return result.exports;
}
let instance = 'fixture';
const accountScope = () => JSON.stringify([instance, JSON.parse(storage.get('chatter_user') || 'null')?.id]);
const tools = load('tools', {'./storage-identity': {accountScope}});
const version = tools.toolInstancesVersion();
tools.toggleToolsPanel();
assert.equal(tools.getToolsPanelState().isOpen, true);
tools.closeToolsPanel();
assert.equal(tools.toolInstancesVersion(), version, 'toggling the panel must not invalidate tool instances');
let refs: any[] = [],
  refIndex = 0;
const hooks = load('theme-tool-surfaces', {
  './tools': tools,
  '../../main/tool-surfaces-types': types,
  react: {
    useEffect: (f: any) => f(),
    useMemo: (f: any) => f(),
    useSyncExternalStore: (_s: any, get: any) => get(),
    useRef: (value: any) => {
      const i = refIndex++;
      return refs[i] ?? (refs[i] = { current: value });
    },
  },
});
const render = (scope = 'one', chat: number | null = 10, enabled = true) => {
  refIndex = 0;
  return hooks.useThemeToolSurfaces(scope, chat, enabled, t);
};
for (const item of types.TOOL_CATALOG) {
  assert.notEqual(t(item.title), item.title);
  assert.notEqual(t(item.description), item.description);
}
let view = render();
assert.equal(view.state.catalog.length, types.TOOL_CATALOG.length);
assert(view.state.catalog.some((tool: any) => tool.id === 'transcription' && tool.available));
assert(view.state.catalog.every((item: any) => item.multiple === false));
await view.handle({ type: 'toolAction', action: 'open', toolId: 'notebook' });
view = render();
await view.handle({ type: 'toolAction', action: 'open', toolId: 'browser' });
view = render();
assert.equal(view.state.instances.length, 2);
assert.ok(tools.toolInstancesVersion() > version);
assert(view.state.instances.every((item: any) => item.presentation === 'theme'));
await view.handle({ type: 'toolAction', action: 'open', toolId: 'notebook' });
view = render();
assert.equal(view.state.instances.length, 2, 'singleton reopen does not clone contents');
assert.equal(view.state.instances[0].id, 'notebook');
await view.handle({ type: 'toolAction', action: 'minimize', id: 'notebook' });
view = render();
assert.equal(view.state.instances[0].minimized, true);
await view.handle({ type: 'toolAction', action: 'restore', id: 'notebook' });
view = render();
assert.equal(view.state.instances[0].minimized, false);
await view.handle({ type: 'toolAction', action: 'open', toolId: 'gallery' });
view = render('one', 20);
assert.equal(
  view.state.instances.find((item: any) => item.id === 'gallery').chatId,
  10,
  'media instances retain their original chat binding',
);
await view.handle({ type: 'toolAction', action: 'close', id: 'gallery' });
view = render('one', 20);
assert(!view.state.instances.some((item: any) => item.id === 'gallery'));
await view.handle({ type: 'toolAction', action: 'open', toolId: 'gallery' });
view = render('one', 20);
assert.equal(
  view.state.instances.find((item: any) => item.id === 'gallery').chatId,
  20,
  'closing releases the old chat binding before reopening',
);
assert.equal(
  types.canUseToolAction(render('one', null).state, {
    type: 'toolAction',
    action: 'open',
    toolId: 'documents',
  }),
  false,
);
assert.equal(types.parseToolAction({ action: 'open', toolId: 'invented' }), null);
assert.equal(
  types.canUseToolAction(view.state, {
    type: 'toolAction',
    action: 'open',
    toolId: 'youtube-music',
    presentation: 'theme',
  }),
  true,
);
await view.handle({ type: 'toolAction', action: 'open', toolId: 'youtube-music' });
view = render();
assert.equal(view.state.instances[0].presentation, 'theme', 'music embeds by default');
assert.equal(calls.length, 0, 'opening music does not create an OS window');
await view.handle({ type: 'toolAction', action: 'minimize', id: 'youtube-music' });
view = render();
assert.equal(view.state.instances[0].minimized, true);
await view.handle({
  type: 'toolAction',
  action: 'open',
  toolId: 'youtube-music',
  presentation: 'external',
});
view = render();
assert.equal(calls.at(-1)[1].toolId, 'youtube-music');
assert.equal(view.state.instances[0].presentation, 'external');
assert.equal(
  types.canUseToolAction(view.state, {
    type: 'toolAction',
    action: 'minimize',
    id: 'youtube-music',
  }),
  false,
);
await view.handle({ type: 'toolAction', action: 'open', toolId: 'youtube-music' });
view = render();
assert.deepEqual(calls.at(-1), ['dock', 'youtube-music']);
assert.equal(
  view.state.instances[0].presentation,
  'theme',
  'an external music window docks into the theme',
);

tools.setToolLayout('browser', { mode: 'external' });
view = render();
const pending = view.handle({ type: 'toolAction', action: 'open', toolId: 'browser' });
render('two');
finishDock?.();
assert.equal(await pending, false, 'late docking cannot reopen a tool for another account');
const disabled = render('two', 10, false);
assert.equal(
  await disabled.handle({ type: 'toolAction', action: 'open', toolId: 'browser' }),
  false,
);
const valid = {
  scopeId: 'one',
  id: 'notebook',
  visible: true,
  bounds: { x: 10, y: 10, width: 300, height: 400 },
  clip: { x: 10, y: 10, width: 300, height: 400 },
};
assert(types.parseToolPlacement(valid));
assert.equal(
  types.parseToolPlacement({ ...valid, bounds: { ...valid.bounds, width: Infinity } }),
  null,
);
assert.equal(
  types.parseToolPlacement({ ...valid, bounds: { ...valid.bounds, width: 100000 } }),
  null,
);
storage.set('chatter_user', JSON.stringify({ id: 1 }));
storage.set('chatter_server_connection', JSON.stringify({ apiBase: 'fixture' }));
storage.set('chatter_tool_notebook_draft', JSON.stringify({ title: 'Unknown', content: 'Old' }));
storage.set('chatter_tool_map_data', JSON.stringify({ action: 'show_place', label: 'Old' }));
assert.equal(tools.getNotebookDraftState().content, '');
assert.equal(tools.getMapData(), null);
tools.dispatchMapData({action: 'show_place', label: 'Home'});
tools.dispatchWidgetData('notebook', {type: 'open_note', noteId: 7});
const firstScope = accountScope();
tools.setNotebookDraftState({
  title: 'Draft',
  content: 'Private',
  isOpen: true,
  editId: 7,
  originalContent: 'Saved',
});
assert.equal(tools.getNotebookDraftState().editId, 7);
storage.set('chatter_user', JSON.stringify({ id: 2 }));
const notes: number[] = [];
const unsubscribe = tools.subscribeWidgetData('notebook', (cmd: any) => notes.push(cmd.noteId));
storageListeners.forEach(fn => fn({key: 'chatter_widget_command:' + firstScope + ':notebook', newValue: '{"cmd":{"type":"open_note","noteId":8}}'}));
assert.deepEqual(notes, []);
unsubscribe();
assert.equal(tools.getMapData(), null);
assert.equal(
  tools.getNotebookDraftState().content,
  '',
  'notebook draft scope cannot leak between accounts',
);
storage.set('chatter_user', JSON.stringify({ id: 1 }));
instance = 'other';
assert.equal(tools.getNotebookDraftState().content, '');
assert.equal(tools.getMapData(), null);
instance = 'fixture';
tools.subscribeWidgetData('notebook', (cmd: any) => notes.push(cmd.noteId))();
assert.deepEqual(notes, [7]);
assert.equal(tools.getMapData().label, 'Home');
assert.equal(tools.getNotebookDraftState().content, 'Private');
console.log(
  'PASS: shared tool catalog, localized capabilities, singleton lifecycle, simultaneous tools, minimize/restore, pinned chat scope, external fallback, stale docking, geometry validation and scoped notebook identity',
);
