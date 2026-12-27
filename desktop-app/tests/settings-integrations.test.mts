import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const contract = require('../src/main/settings-integrations-contract.ts');
const {
  parseSettingsRequest,
  settingsOperations,
  SETTINGS_REQUESTS,
} = require('../src/main/settings-request-types.ts');
const { SETTINGS_GROUPS } = require('../src/renderer/lib/settings-navigation.ts');
const { ThemeSettingsController } = require('../src/renderer/lib/theme-settings-controller.ts');
const layout = require('../src/renderer/lib/chat-layout-schema.ts');
const dictionary = require('../src/renderer/i18n/locales/en/translation.json');
const t = (key: string) => key.split('.').reduce((v: any, k: string) => v?.[k], dictionary) ?? key;
const copy = (v: any) => JSON.parse(JSON.stringify(v));
const calls: any[] = [],
  cache: any[] = [],
  opened: any[] = [];
let active = true,
  allowCustom = true,
  backupRunning = false,
  backupResolve: any,
  macroId = 3;
let macros: any[] = [
  {
    id: 1,
    title: 'Test',
    description: 'Fixture',
    commands: ['echo safe'],
    enabled: true,
    pinned: false,
    return_output: true,
    user_id: 77,
  },
];
let servers: any[] = [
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
    password: 'DO_NOT_EXPOSE',
  },
];
let keys: any[] = [
  {
    id: 1,
    name: 'Public',
    public_key: 'ssh-test public',
    has_private_key: true,
    private_key: 'DO_NOT_EXPOSE',
  },
];
let books: any[] = [{ id: 1, title: 'Personal', content: 'Text', commands: ['old command'] }];
let settings = { fs_scan_enabled: false, file_read_enabled: true, auto_approve_all: false };
let modelSettings: any = { model: { temperature: 0.5 } };
let approval: any = {
  revision: 0,
  available: true,
  settings: {
    enabled: true,
    strictness: 'normal',
    customThresholds: { auto: 0.1, know: 0.9 },
    overrides: { '1': false },
    pc: { enabled: false, strictness: 'strict', customThresholds: { auto: 0.05, know: 0.99 } },
  },
  thresholds: {},
  pcThresholds: {},
};
const remote = {
  id: 1,
  name: 'Remote',
  url: 'https://fixture.invalid/mcp',
  enabled: 1,
  mode: 'search',
  timeout_seconds: 300,
  has_credentials: true,
  blocked: false,
  tools: [],
  selected_tools: null,
  token: 'DO_NOT_EXPOSE',
};
let localEnv = { TOKEN: 'DO_NOT_EXPOSE', KEEP: 'kept' };
const fakeWindow = {
  electronAPI: {
    appVersion: 'fixture',
    localMcpManage: () => {},
    executeCommands: async (commands: any) => {
      calls.push(['execute', commands]);
      return 'done';
    },
    readSshKeys: async () => [
      { filename: 'id_fixture', publicKey: 'ssh-test public', privateKey: 'DO_NOT_EXPOSE' },
    ],
    writeClipboardText: async (text: string) => calls.push(['clipboard', text]),
    updateCheck: async () => ({ updateAvailable: false }),
    connectChatGpt: async () => calls.push(['oauth']),
    pickAttachmentFiles: async (kind: string) => {
      calls.push(['picker', kind]);
      return {
        selectionId: 'selection',
        files: [{ index: 0, name: kind === 'import-backup' ? 'backup.zip' : 'card.json', size: 3 }],
      };
    },
    readPickedAttachment: async () => new TextEncoder().encode('{}').buffer,
    releasePickedAttachments: async (id: string) => calls.push(['release', id]),
  },
  open: (url: string) => opened.push(url),
};
const api: any = {
  getModels: async () => ({
    models: [{ id: 'model', name: 'Model', supported_params: ['temperature'] }],
  }),
  getModelSettings: async () => ({ model_settings: copy(modelSettings) }),
  setModelSettings: async (id: string, value: any) => {
    modelSettings[id] = copy(value);
  },
  deleteModelSettings: async (id: string) => {
    delete modelSettings[id];
  },
  getFeatureFlags: async () => ({ flags: { disable_internet: false } }),
  setFeatureFlags: async (value: any) => ({ flags: value }),
  fetchMe: async () => ({ id: 4, name: 'Fixture' }),
  getLinkStatus: async () => ({ linked: true, tg_username: 'fixture', can_unlink: true }),
  generateLinkCodeApi: async () => ({ code: '123', expires_in: 100 }),
  unlinkTelegram: async () => ({ user: { id: 4 } }),
  loadServerConnection: () => ({ key: 'host' }),
  loadTokens: () => ({ access_token: 'DO_NOT_EXPOSE' }),
  getMailAccounts: async () => ({
    accounts: [
      { id: 1, provider: 'google', email: 'x@y.z', is_active: true, app_password: 'DO_NOT_EXPOSE' },
    ],
    active_account_id: 1,
  }),
  setupMailAccount: async (value: any) => {
    calls.push(['mail-save', value]);
    return api.getMailAccounts();
  },
  activateMailAccount: async () => api.getMailAccounts(),
  deleteMailAccount: async () => ({ accounts: [], active_account_id: null }),
  getSmartHomeSettings: async () => ({
    settings: [{ provider: 'yandex', has_token: true, synced_at: null, token: 'DO_NOT_EXPOSE' }],
  }),
  getSmartHomeDevices: async () => ({
    devices: [{ id: 'lamp', name: 'Lamp', provider: 'yandex', capabilities: ['on_off'] }],
  }),
  setSmartHomeToken: async (token: string) => calls.push(['smart-token', token]),
  syncSmartHomeDevices: async () => ({ synced: 1 }),
  previewCharacterCard: async (file: any) => {
    calls.push(['preview-card', file]);
    return { preview: { name: 'Card', warnings: [] } };
  },
  importCharacterCard: async () => ({ ok: true, prompt: { id: 9 } }),
  previewSillyTavernBackup: async () => ({
    import_id: 'backup-fixture',
    preview: { chats: { count: 2 }, warnings: [] },
  }),
  cancelSillyTavernBackup: async (id: string) => {
    calls.push(['cancel-backup', id]);
    backupResolve?.();
  },
  importSillyTavernBackup: async (id: string, progress: any, signal: AbortSignal) => {
    backupRunning = true;
    progress({ stage: 'chats', done: 1, total: 2 });
    await new Promise((resolve) => (backupResolve = resolve));
    signal.throwIfAborted();
    return { result: { chats: { chat_ids: [] } } };
  },
  apiFetch: async (path: string, options: any = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push([path, options.method ?? 'GET', body]);
    if (path === '/api/v1/macros') {
      if (options.method === 'POST') {
        macros.push({ ...body, id: ++macroId });
        return { id: macroId };
      }
      return { macros: copy(macros) };
    }
    if (path.startsWith('/api/v1/macros/')) {
      const id = Number(path.split('/').at(-1));
      if (options.method === 'PUT')
        macros = macros.map((row) => (row.id === id ? { ...row, ...body } : row));
      else macros = macros.filter((row) => row.id !== id);
      return {};
    }
    if (path === '/api/v1/pc-commands/settings') {
      if (body) settings = { ...settings, ...body };
      return copy(settings);
    }
    if (path === '/api/v1/pc-commands/policies')
      return { policies: [{ id: 100, pattern: 'pc', auto_approve: true }] };
    if (path.endsWith('/policies') && path.includes('/servers/'))
      return { policies: [{ id: 200, server_id: 1, pattern: 'server', auto_approve: true }] };
    if (path.includes('/policies/')) return {};
    if (path === '/api/v1/devops/servers') {
      if (body) {
        servers.push({ ...body, id: 2, has_password: !!body.password });
        return { id: 2 };
      }
      return { servers: copy(servers) };
    }
    if (path === '/api/v1/devops/ssh-keys') {
      if (body) {
        keys.push({ ...body, id: 2 });
        return { id: 2 };
      }
      return { keys: copy(keys) };
    }
    if (path === '/api/v1/devops/runbooks') return { runbooks: copy(books) };
    if (path === '/api/v1/devops/runbooks/public')
      return { runbooks: [{ id: 1, title: 'Public', content: 'Public text', commands: [] }] };
    if (path === '/api/v1/devops/runbooks/1') {
      books = books.map((row) => ({ ...row, ...body }));
      return {};
    }
    if (path === '/api/v1/admin/chatgpt/connections')
      return { connections: [{ id: 1, name: 'Admin', email: 'a@b.c', token: 'DO_NOT_EXPOSE' }] };
    if (path === '/api/v1/user/chat-layout')
      return { layout: { revision: 0, activeId: null, profiles: [] } };
    throw new Error('Unexpected endpoint ' + path);
  },
};
const mcp: any = {
  getMcpState: async () => ({
    policy: { enabled: true, allow_custom: allowCustom, show_catalog: true },
    connections: [remote],
    servers: [{ id: 4, name: 'Approved', url: '', transport: 'stdio', source: 'npx approved' }],
  }),
  getLocalMcp: async () => [
    {
      id: 'local',
      name: 'Local',
      source: 'approved',
      enabled: true,
      mode: 'search',
      timeout_seconds: 300,
      tools: [],
      selected_tools: null,
      env: localEnv,
    },
  ],
  getLocalMcpSettings: async () => ({
    args: [],
    env: copy(localEnv),
    mode: 'search',
    timeout_seconds: 300,
    config_revision: 'r1',
    manifest: {
      package: {
        registryType: 'npm',
        identifier: 'fixture',
        environmentVariables: [{ name: 'TOKEN', isSecret: true, isRequired: true }],
      },
      values: { 'env:TOKEN': 'DO_NOT_EXPOSE' },
    },
  }),
  configureLocalMcp: async (id: string, patch: any) => {
    calls.push(['local-configure', id, patch]);
    localEnv = patch.env;
  },
  installLocalMcp: async (input: any, progress: any) => {
    calls.push(['local-install', input]);
    progress('installing');
  },
  getMcpCatalog: async () => ({ items: [], next_cursor: null }),
  saveMcpConnection: async (value: any) => {
    calls.push(['remote-save', value]);
    return { connection: { ...remote, ...value } };
  },
};
const approvalService = {
  getAutoConfirmation: async () => copy(approval),
  saveAutoConfirmation: async (update: any) => {
    assert.equal(update.revision, approval.revision);
    approval.revision++;
    if (update.resetOverrides) approval.settings.overrides = {};
    else if (update.serverId) {
      if (update.enabled === null) delete approval.settings.overrides[update.serverId];
      else approval.settings.overrides[update.serverId] = update.enabled;
    } else {
      const target = update.scope === 'pc' ? approval.settings.pc : approval.settings;
      Object.assign(target, {
        enabled: update.enabled,
        strictness: update.strictness,
        ...(update.customThresholds ? { customThresholds: update.customThresholds } : {}),
      });
    }
    return copy(approval);
  },
};
const context = {
  client: { setQueryData: (...args: any[]) => cache.push(args), invalidateQueries: async () => {} },
  base: 'fixture',
  userId: 4,
  isAdmin: true,
  current: () => active,
  reauthenticate: () => {},
  accountChanged: () => {},
  layoutPreview: () => {},
};
function load(file: string, extra: Record<string, any> = {}) {
  const result: any = { exports: {} };
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(new URL('../src/renderer/lib/' + file + '.ts', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    {
      exports: result.exports,
      crypto: { randomUUID },
      window: fakeWindow,
      AbortController,
      URL,
      Blob,
      Uint8Array,
      TextEncoder,
      btoa,
      console,
      require: (name: string) => {
        if (name === './api') return api;
        if (name === './mcp-service') return mcp;
        if (name === './auto-confirmation-service') return approvalService;
        if (name === './chat-layout-schema') return layout;
        if (name === './runbook-ui') return { RUNBOOK_COMMAND_TOOLS_ENABLED: false };
        if (name.endsWith('local-mcp-spec')) return require('../src/main/local-mcp-spec.ts');
        if (name.endsWith('settings-integrations-contract')) return contract;
        if (extra[name]) return extra[name];
        throw Error(name);
      },
    },
  );
  return result.exports;
}
const common = load('settings-integration-context');
const deps = { './settings-integration-context': common };
const handlers = {
  ...load('settings-core-requests', deps).createCoreSettingsRequests(context),
  ...load('settings-automation-requests', deps).createAutomationSettingsRequests(context),
  ...load('settings-connections-requests', deps).createConnectionSettingsRequests(context),
  ...load('settings-import-requests', deps).createImportSettingsRequests(context),
};
for (const section of SETTINGS_GROUPS.flatMap((g: any) => g.sections))
  assert(
    // Voice and browser have field editors. Storage, history, extensions and learning use native panels.
    section in SETTINGS_REQUESTS || ['voice', 'browser', 'storage', 'agentSessions', 'themes', 'shells', 'widgets', 'wallpapers', 'themePermissions', 'learning'].includes(section),
    'missing SDK section ' + section,
  );
for (const [section, ops] of Object.entries(contract.SETTINGS_INTEGRATIONS) as any)
  for (const [op, meta] of Object.entries(ops) as any) {
    assert.notEqual(t(meta.key), meta.key, section + '.' + op + ' label exists');
    assert.equal(typeof handlers[section], 'function');
  }
const controller = new ThemeSettingsController({
  catalog: {
    groups: [],
    sections: Object.keys(handlers).map((id) => ({ id, groupId: '', label: id, mode: 'hybrid' })),
  },
  sections: Object.fromEntries(
    Object.entries(handlers).map(([id, request]) => [
      id,
      {
        read: async () => ({}),
        fields: () => [],
        groups: () => [],
        links: () => [],
        write: async () => false,
        requests: () => settingsOperations(id, t),
        request,
      },
    ]),
  ),
  search: () => [],
  error: (s: string) => s,
});
let n = 0;
async function request(section: string, operation: string, params: any = {}) {
  await controller.handle({ type: 'settingsAction', action: 'openSession', sectionId: section });
  const editor = controller.getState().editors[section];
  const value = parseSettingsRequest({
    method: 'settings',
    requestId: String(++n),
    editorId: editor.id,
    sectionId: section,
    operation,
    params,
  });
  assert(value, section + '.' + operation + ' valid');
  return copy(await controller.request(value));
}
assert.equal(contract.validateSettingsIntegration('pc', 'toString', { id: 100 }), false);
assert.equal(contract.validateSettingsIntegration('__proto__', 'getState', {}), false);
const models = await request('models', 'getState');
assert.deepEqual(models.items[0].supportedParameters, ['temperature']);
await request('models', 'save', { id: 'model', value: { temperature: 0.7 } });
assert.equal(modelSettings.model.temperature, 0.7);
await assert.rejects(
  request('models', 'save', { id: 'foreign', value: {} }),
  /settings_entity_unavailable/,
);
await request('models', 'reset', { id: 'model', confirmed: true });
assert.equal(modelSettings.model, undefined);
assert.equal(
  contract.validateSettingsIntegration('models', 'save', { id: 'model', value: { max_tokens: 0 } }),
  false,
);
assert.equal(
  contract.validateSettingsIntegration('models', 'save', { id: 'model', value: { top_k: 1.5 } }),
  false,
);
await request('autoConfirmation', 'getState');
await request('autoConfirmation', 'save', {
  revision: 0,
  value: {
    scope: 'pc',
    enabled: true,
    strictness: 'custom',
    customThresholds: { auto: 0.2, know: 0.8 },
  },
});
assert.equal(approval.settings.strictness, 'normal');
assert.equal(approval.settings.pc.strictness, 'custom');
assert.equal(approval.settings.overrides['1'], false);
await request('autoConfirmation', 'reset', { revision: 1, confirmed: true });
assert.deepEqual(approval.settings.overrides, {});
assert.equal(approval.settings.pc.enabled, true);
const macroState = await request('macros', 'getState');
assert.equal(macroState.items[0].user_id, undefined);
await request('macros', 'execute', { id: 1, confirmed: true });
assert.deepEqual(calls.find((row) => row[0] === 'execute')[1], ['echo safe']);
await request('pc', 'getState');
await request('servers', 'getState');
await request('servers', 'listPolicies', { id: 1 });
await assert.rejects(
  request('pc', 'removePolicy', { id: 200, confirmed: true }),
  /settings_entity_unavailable/,
);
await assert.rejects(
  request('servers', 'removePolicy', { id: 100, confirmed: true }),
  /settings_entity_unavailable/,
);
await request('pc', 'removePolicy', { id: 100, confirmed: true });
await request('servers', 'removePolicy', { id: 200, confirmed: true });
await assert.rejects(
  request('pc', 'save', { value: { ...settings, auto_approve_all: true } }),
  /settings_confirmation_required/,
);
await request('pc', 'save', { value: { ...settings, auto_approve_all: true }, confirmed: true });
await request('pc', 'save', { value: { ...settings, file_read_enabled: false } });
assert.equal(
  settings.file_read_enabled,
  false,
  'already-enabled approval does not ask again for unrelated edits',
);
const keyState = await request('sshkeys', 'getState');
assert(!JSON.stringify(keyState).includes('DO_NOT_EXPOSE'));
const scan = await request('sshkeys', 'scanLocal');
assert(!JSON.stringify(scan).includes('DO_NOT_EXPOSE'));
await request('sshkeys', 'importLocal', { id: scan.keys[0].id });
await request('sshkeys', 'scanLocal');
await assert.rejects(
  request('sshkeys', 'importLocal', { id: scan.keys[0].id }),
  /settings_entity_unavailable/,
);
const runbooks = await request('runbooks', 'getState');
assert.equal(runbooks.items.filter((row: any) => row.id === 1).length, 2);
await request('runbooks', 'save', {
  id: 1,
  value: { title: 'Edited', content: 'Text', commands: [] },
});
assert.deepEqual(books[0].commands, ['old command']);
await assert.rejects(
  request('runbooks', 'extractCommands', { content: 'Text' }),
  /settings_feature_disabled/,
);
assert(!JSON.stringify(await request('mail', 'getState')).includes('DO_NOT_EXPOSE'));
await request('mail', 'save', {
  value: { provider: 'google', email: 'x@y.z', app_password: 'new' },
});
assert(!JSON.stringify(await request('smart_home', 'getState')).includes('DO_NOT_EXPOSE'));
await request('smart_home', 'sync', { provider: 'yandex' });
assert(!JSON.stringify(await request('mcp', 'getState')).includes('DO_NOT_EXPOSE'));
const config = await request('mcp', 'getLocalSettings', { id: 'local' });
assert.deepEqual(config.envNames, ['TOKEN', 'KEEP']);
assert.equal(config.fields[0].secret, true);
assert.equal(config.fields[0].hasValue, true);
assert(!JSON.stringify(config).includes('DO_NOT_EXPOSE'));
await request('mcp', 'configureLocal', {
  id: 'local',
  patch: { env: { ADD: 'new' }, removeEnv: ['TOKEN'], config_revision: 'r1' },
});
assert.deepEqual(copy(localEnv), { KEEP: 'kept', ADD: 'new' });
assert.equal(calls.find((row) => row[0] === 'local-configure')[2].expected_revision, 'r1');
const remoteSaved = await request('mcp', 'save', { id: 1, value: { name: 'Edited' } });
assert.equal(remoteSaved.output.id, 1);
allowCustom = false;
await request('mcp', 'installLocal', {
  input: { catalog_id: 4, source: 'evil command' },
  confirmed: true,
});
assert.equal(calls.find((row) => row[0] === 'local-install')[1].source, 'npx approved');
await assert.rejects(
  request('mcp', 'save', { value: { url: 'https://evil.invalid' } }),
  /mcp_server_changed/,
);
const chosen = await request('data', 'choose', { kind: 'character' });
assert.equal(chosen.ticket.kind, 'character');
assert(!JSON.stringify(chosen).includes('base64'));
const imported = await request('data', 'apply', { id: chosen.ticket.id, confirmed: true });
assert.equal(imported.output.promptId, 9);
await assert.rejects(
  request('data', 'apply', { id: chosen.ticket.id, confirmed: true }),
  /settings_import_expired/,
);
const backup = await request('data', 'choose', { kind: 'backup' });
const work = request('data', 'apply', { id: backup.ticket.id, confirmed: true });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(backupRunning, true);
const editor = controller.getState().editors.data;
assert.equal(editor.progress.done, 1);
assert.equal(editor.busy, true);
assert.equal(
  await controller.handle({
    type: 'settingsAction',
    action: 'cancelRequests',
    sectionId: 'data',
    editorId: editor.id,
  }),
  true,
);
assert.equal(controller.getState().editors.data.progress, null);
assert.equal(controller.getState().editors.data.busy, false);
await assert.rejects(work, /settings_scope_changed|settings_request_canceled/);
assert(calls.some((row) => row[0] === 'cancel-backup'));
assert(!JSON.stringify(await request('admin', 'getState')).includes('DO_NOT_EXPOSE'));
await assert.rejects(request('admin', 'authorize', { id: 999 }), /settings_entity_unavailable/);
await request('about', 'openLink', { id: 'github' });
assert.equal(opened[0], 'https://github.com/NikitaCherepov');
await assert.rejects(
  request('about', 'openLink', { id: 'javascript:bad' }),
  /settings_entity_unavailable/,
);
assert.equal((await request('billing', 'getState')).available, false);
active = false;
await assert.rejects(request('mail', 'getState'), /settings_scope_changed/);
controller.dispose();
console.log(
  'PASS: all native sections have SDK contracts, native services, credential redaction, model validation, independent approval/policy scopes, runbook preservation, opaque SSH/import tickets, MCP policy and env revisions, import cancellation/progress, account/admin guards',
);
