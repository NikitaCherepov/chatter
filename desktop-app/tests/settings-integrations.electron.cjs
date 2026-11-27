// Real isolated theme/runtime/IPC with fixture services; no user settings or paid calls.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  vm = require('node:vm'),
  ts = require('typescript');
const { app, BrowserWindow, protocol } = require('electron');
const { InteractivePreviews } = require('../dist/main/interactive-preview.js');
const { INTERACTIVE_SCHEME } = require('../dist/main/interactive-document.js');
const { settingsOperations } = require('../dist/main/settings-request-types.js');
const controllerModule = { exports: {} };
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, '../src/renderer/lib/theme-settings-controller.ts'),
      'utf8',
    ),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
  {
    exports: controllerModule.exports,
    AbortController,
    crypto: require('node:crypto').webcrypto,
    require: (name) => require('../dist/main/' + path.basename(name) + '.js'),
  },
);
const { ThemeSettingsController } = controllerModule.exports;
protocol.registerSchemesAsPrivileged([
  { scheme: INTERACTIVE_SCHEME, privileges: { standard: true, secure: true } },
]);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-settings-sdk-'));
app.setPath('userData', directory);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > 12000) throw Error('Settings integration condition timed out');
    await sleep(25);
  }
}
const states = {
  macros: { items: [], canExecute: false },
  servers: {
    items: [
      {
        id: 1,
        name: 'Host',
        host: 'fixture',
        port: 22,
        username: 'root',
        default_ssh_key_id: null,
        use_ssh_key_for_login: false,
        auto_approve_all: false,
        has_password: true,
        has_sudo_password: false,
      },
    ],
    keys: [],
    commandToolsEnabled: false,
  },
  models: {
    items: [{ id: 'model', name: 'Model', supportedParameters: ['temperature'], settings: {} }],
  },
  pc: {
    settings: { fs_scan_enabled: false, file_read_enabled: true, auto_approve_all: false },
    items: [],
  },
  data: { kinds: ['character'], available: true, pending: [] },
  mcp: {
    policy: { enabled: true, allow_custom: true, show_catalog: true },
    items: [
      {
        id: 1,
        name: 'Remote',
        url: 'https://fixture.invalid',
        server_id: null,
        enabled: 1,
        mode: 'search',
        timeout_seconds: 300,
        tools: [],
        selected_tools: null,
      },
    ],
    local: [
      {
        id: 'local',
        name: 'Local',
        enabled: true,
        mode: 'search',
        timeout_seconds: 300,
        tools: [],
        selected_tools: null,
      },
    ],
    servers: [],
    localAvailable: true,
  },
};
const calls = [];
let finishImport;
const sections = Object.fromEntries(
  Object.keys(states).map((id) => [
    id,
    {
      read: async () => ({}),
      fields: () => [],
      groups: () => [],
      links: () => [],
      write: async () => false,
      requests: () => settingsOperations(id, (key) => key),
      request: async (op, p, current, signal, progress) => {
        calls.push({ id, op, p });
        if (id === 'mcp') {
          if (op === 'getLocalSettings')
            return {
              result: {
                args: [],
                envNames: ['TOKEN'],
                mode: 'search',
                timeout_seconds: 300,
                config_revision: 'rev',
                argsEditable: true,
                fields: [
                  {
                    key: 'env:TOKEN',
                    label: 'Token',
                    secret: true,
                    required: true,
                    hasValue: true,
                  },
                ],
              },
            };
          if (op === 'configureLocal') return { result: { state: structuredClone(states.mcp) } };
        }
        if (op === 'getState') return { result: structuredClone(states[id]) };
        if (id === 'macros') {
          if (op !== 'save') throw Error('fixture_bad_action');
          const next = { ...p.value, id: p.id ?? 12 };
          states.macros.items = states.macros.items
            .filter((item) => item.id !== next.id)
            .concat(next);
          return { result: { state: structuredClone(states.macros), output: { id: next.id } } };
        }
        if (id === 'servers') {
          assert.equal(p.id, 1);
          const { password, sudo_password, ...safe } = p.value;
          states.servers.items = [{ ...safe, id: 1, has_password: true, has_sudo_password: false }];
          return { result: { state: structuredClone(states.servers), output: { id: 1 } } };
        }
        if (id === 'models') {
          states.models.items[0].settings = p.value;
          return { result: { state: structuredClone(states.models) } };
        }
        if (id === 'pc') {
          if (
            p.value.auto_approve_all &&
            !states.pc.settings.auto_approve_all &&
            p.confirmed !== true
          )
            throw Error('settings_confirmation_required');
          states.pc.settings = p.value;
          return { result: { state: structuredClone(states.pc) } };
        }
        if (id === 'data') {
          if (op === 'choose') {
            const ticket = {
              id: 'ticket',
              kind: 'character',
              files: [{ name: 'card.json', size: 2 }],
              preview: { name: 'Character', warnings: [] },
            };
            states.data.pending = [ticket];
            return { result: { ticket, state: structuredClone(states.data) } };
          }
          progress({ phase: 'importing', done: 1, total: 2 });
          await new Promise((resolve) => {
            finishImport = resolve;
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
          signal.throwIfAborted();
          states.data.pending = [];
          return {
            result: {
              state: structuredClone(states.data),
              output: { kind: 'character', promptId: 2 },
            },
          };
        }
      },
    },
  ]),
);
const controller = new ThemeSettingsController({
  catalog: {
    groups: [],
    sections: Object.keys(states).map((id) => ({ id, groupId: '', label: id, mode: 'hybrid' })),
  },
  sections,
  search: () => [],
  error: (key) => key,
});
const source = `import React from 'react';import {useMacroEditor,useServerEditor,useModelSettings,usePcSettings,useDataImport,useLocalMcpEditor,useMcpConnectionEditor} from '@chatter/ui';
function Macro({name}){const editor=useMacroEditor();window['macro'+name]=editor;return <section><input id={'title-'+name} {...editor.bind('title')}/><button id={'save-'+name} onClick={()=>editor.save()}>Save</button></section>}
export default function App(){const server=useServerEditor(1),model=useModelSettings('model'),pc=usePcSettings(),data=useDataImport(),local=useLocalMcpEditor('local'),remote=useMcpConnectionEditor(1);window.sdk={server,model,pc,data,local,remote};return <main><Macro name='a'/><Macro name='b'/><input id='password' {...server.bind('password')}/><button id='server-save' onClick={()=>server.save()}>Save server</button><input id='temperature' {...model.bind('temperature')}/><button id='model-save' onClick={()=>model.save()}>Save model</button><button id='pc-save' onClick={()=>pc.save()}>Save PC</button><button id='pc-confirm' onClick={()=>pc.save({confirmed:true})}>Confirm PC</button><button id='choose' onClick={()=>data.choose('character')}>Choose</button><button id='apply' onClick={()=>data.apply()}>Apply</button><button id='cancel' onClick={()=>data.cancel()}>Cancel</button></main>}`;
let host, manager, id, contents;
app
  .whenReady()
  .then(async () => {
    host = new BrowserWindow({
      show: false,
      width: 1000,
      height: 800,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    await host.loadURL('data:text/html,<body>Fixture</body>');
    manager = new InteractivePreviews();
    const state = {
      view: 'home',
      activeChatId: null,
      messages: [],
      chats: [],
      folders: [],
      sections: [],
      sending: false,
      canSend: true,
      messagesLoading: false,
      hasOlderMessages: false,
      olderMessagesLoading: false,
      attachmentCount: 0,
      query: '',
      loading: false,
      locale: 'en',
      dark: false,
      palette: { background: '#fff', text: '#000', surface: '#eee', accent: '#08f' },
      labels: {},
    };
    const push = () =>
      manager.updateAppearanceState(host.webContents, id, {
        ...state,
        settings: controller.getState(),
      });
    controller.subscribe(push);
    const send = host.webContents.send.bind(host.webContents);
    host.webContents.send = (channel, payload) => {
      if (
        channel === 'interactive-preview:appearance-action' &&
        payload.action.type === 'settingsAction'
      )
        void controller.handle(payload.action).catch(console.error);
      if (channel === 'interactive-preview:appearance-document') {
        const request = payload.request;
        controller.request(request).then(
          (result) => {
            manager.resolveAppearanceDocument(host.webContents, id, request.requestId, result);
            controller.completeRequest(request.requestId);
          },
          (error) =>
            manager.resolveAppearanceDocument(
              host.webContents,
              id,
              request.requestId,
              null,
              error.message,
            ),
        );
      }
      return send(channel, payload);
    };
    id = manager.create(host.webContents, {
      language: 'tsx',
      source: '',
      project: { entry: 'App.tsx', files: { 'App.tsx': source } },
      dark: false,
      errorLabel: 'failed',
      bridge: 'appearance-chat-list-v1',
    });
    contents = host.contentView.children.at(-1).children[0].webContents;
    push();
    const js = (code) => contents.executeJavaScript(code),
      click = (selector) =>
        contents.executeJavaScript(
          'document.querySelector(' + JSON.stringify(selector) + ').click()',
          true,
        );
    const input = (selector, value) =>
      contents.executeJavaScript(
        `(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
        true,
      );
    await until(
      async () =>
        await js(
          '!!window.macroa?.draft&&!!window.macrob?.draft&&!!window.sdk?.server.draft&&!!window.sdk.pc.draft&&!!window.sdk.model.draft',
        ),
    );
    await until(async () => await js('!!window.sdk.local.draft&&!!window.sdk.remote.draft'));
    assert.equal(await js('window.sdk.local.envNames[0]'), 'TOKEN');
    assert.equal(
      await js('window.sdk.remote.draft.server_id'),
      undefined,
      'custom connections omit a null catalog ID',
    );
    assert.equal(
      await js('window.sdk.remote.draft.enabled'),
      true,
      'remote MCP numeric flags become checkbox booleans',
    );
    assert.equal(
      calls.filter((row) => row.id === 'macros' && row.op === 'getState').length,
      1,
      'two editors share one library read',
    );
    await js('window.sdk.local.setManifestValue("env:TOKEN","new secret")');
    assert.equal((await contents.executeJavaScript('window.sdk.local.save()', true)).ok, true);
    await until(async () => await js('!window.sdk.local.busy'));
    await js('window.sdk.local.set("timeout_seconds",320)');
    assert.equal(
      (await contents.executeJavaScript('window.sdk.local.save()', true)).ok,
      true,
      'local settings can be saved repeatedly without leaking metadata into the patch',
    );
    await input('#title-a', 'Created');
    await until(async () => await js('window.macrob.draft.title==="Created"'));
    await js('window.macroa.set("commands",["echo fixture"])');
    await click('#save-a');
    await until(() => states.macros.items.length === 1);
    await until(async () => await js('window.macroa.draft.id===12&&!window.macroa.busy'));
    assert.equal(await js('window.macrob.draft.title'), 'Created');
    await input('#title-b', 'Updated');
    await click('#save-b');
    await until(() => states.macros.items[0].title === 'Updated');
    assert.equal(
      calls.filter((row) => row.id === 'macros' && row.op === 'save' && row.p.id === undefined)
        .length,
      1,
      'a second save updates the created ID',
    );
    await input('#password', 'new secret');
    await click('#server-save');
    await until(() => calls.some((row) => row.id === 'servers' && row.op === 'save'));
    await until(async () => await js('!window.sdk.server.busy'));
    assert.equal(
      await js('window.sdk.server.draft.password'),
      undefined,
      'credentials clear after canonical save',
    );
    assert(!JSON.stringify(states.servers).includes('new secret'));
    await input('#temperature', '0.75');
    await click('#model-save');
    await until(() => states.models.items[0].settings.temperature === 0.75);
    await until(async () => await js('!window.sdk.model.busy'));
    await input('#temperature', '');
    await click('#model-save');
    await until(() => states.models.items[0].settings.temperature === null);
    await js('window.sdk.pc.set("auto_approve_all",true)');
    await click('#pc-save');
    await until(async () => await js('!!window.sdk.pc.error'));
    assert.equal(states.pc.settings.auto_approve_all, false);
    await click('#pc-confirm');
    await until(() => states.pc.settings.auto_approve_all === true);
    await click('#choose');
    await until(async () => await js('window.sdk.data.ticket?.id==="ticket"'));
    await click('#apply');
    await until(async () => await js('window.sdk.data.progress?.done===1'));
    await click('#cancel');
    await until(async () => await js('!window.sdk.data.busy&&window.sdk.data.progress===null'));
    await js('window.staleSave=window.macroa.save;void 0');
    controller.dispose();
    controller.activate();
    controller.subscribe(push);
    push();
    await until(async () => await js('!!window.macroa.draft'));
    const before = calls.filter((row) => row.op === 'save').length;
    const result = await contents.executeJavaScript('window.staleSave()', true);
    assert.equal(result.ok, false);
    assert.equal(
      calls.filter((row) => row.op === 'save').length,
      before,
      'old callbacks cannot submit into a new account/session',
    );
    console.log(
      'PASS: real isolated settings SDK shared reads/drafts, create-to-edit identity, secret clearing, nullable numeric controls, explicit auto-approval confirmation, import preview/progress/cancel and stale-session isolation',
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    controller.dispose();
    manager?.destroy();
    host?.destroy();
    app.exit(process.exitCode ?? 0);
  });
