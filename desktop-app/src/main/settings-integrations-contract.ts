/** Public headless settings contracts. Endpoints, authentication and credentials stay in the host. */
export type SettingsDone<S, O = undefined> = { state: S; output: O };
type Op<P, R> = { params: P; result: R };
type Id = { id: number };
type Confirmed = { confirmed: true };
export type SettingsModelValues = {
  temperature?: number | null;
  top_p?: number | null;
  top_k?: number | null;
  frequency_penalty?: number | null;
  presence_penalty?: number | null;
  repetition_penalty?: number | null;
  max_tokens?: number | null;
};
export const SETTINGS_MODEL_RANGES = {
  temperature: [0, 2],
  top_p: [0, 1],
  top_k: [1, 100],
  frequency_penalty: [-2, 2],
  presence_penalty: [-2, 2],
  repetition_penalty: [1, 2],
  max_tokens: [1, 65536],
} as const;
export type SettingsModelsState = {
  items: {
    id: string;
    name: string;
    settings: SettingsModelValues;
    supportedParameters: string[];
  }[];
};
export type SettingsRestrictionKey =
  | 'disable_prompt_injection_protection'
  | 'disable_memory_write'
  | 'disable_pc_control_lite'
  | 'disable_pc_control_full'
  | 'disable_pc_commands'
  | 'disable_internet'
  | 'disable_personal'
  | 'disable_specialized_subagents'
  | 'disable_adhoc_subagents'
  | 'disable_avatar_control'
  | 'hide_pixel_avatar';
export type SettingsRestrictionsState = { flags: Record<SettingsRestrictionKey, boolean> };
export type SettingsApprovalThresholds = { auto: number; know: number };
export type SettingsApprovalProfile = {
  enabled: boolean;
  strictness: 'strict' | 'normal' | 'relaxed' | 'custom';
  customThresholds: SettingsApprovalThresholds;
};
export type SettingsApprovalState = {
  revision: number;
  available: boolean;
  settings: SettingsApprovalProfile & {
    overrides: Record<string, boolean>;
    pc: SettingsApprovalProfile;
  };
  thresholds: Record<SettingsApprovalProfile['strictness'], SettingsApprovalThresholds>;
  pcThresholds: Record<SettingsApprovalProfile['strictness'], SettingsApprovalThresholds>;
};
export type SettingsApprovalChange =
  | {
      scope: 'pc' | 'servers';
      enabled: boolean;
      strictness: SettingsApprovalProfile['strictness'];
      customThresholds?: SettingsApprovalThresholds;
    }
  | { serverId: number; enabled: boolean | null };
export type SettingsPcValues = {
  fs_scan_enabled: boolean;
  auto_approve_all: boolean;
  file_read_enabled: boolean;
};
export type SettingsPolicy = {
  id: number;
  pattern: string;
  auto_approve: boolean;
  created_at: number;
  server_id?: number;
};
export type SettingsPcState = { settings: SettingsPcValues; items: SettingsPolicy[] };
export type SettingsMacroInput = {
  title: string;
  description: string;
  commands: string[];
  enabled: boolean;
  pinned: boolean;
  return_output: boolean;
};
export type SettingsMacro = SettingsMacroInput & { id: number };
export type SettingsMacrosState = { items: SettingsMacro[]; canExecute: boolean };
export type SettingsServerInput = {
  name: string;
  host: string;
  port: number;
  username: string;
  default_ssh_key_id: number | null;
  use_ssh_key_for_login: boolean;
  auto_approve_all: boolean;
  password?: string;
  sudo_password?: string;
};
export type SettingsServer = Omit<SettingsServerInput, 'password' | 'sudo_password'> & {
  id: number;
  has_password: boolean;
  has_sudo_password: boolean;
  created_at: number;
  updated_at: number;
};
export type SettingsSshInput = { name: string; public_key: string; private_key?: string };
export type SettingsSshKey = {
  id: number;
  name: string;
  public_key: string;
  has_private_key: boolean;
  created_at: number;
  updated_at: number;
};
export type SettingsSshState = { items: SettingsSshKey[]; canScanLocal: boolean };
export type SettingsServersState = {
  items: SettingsServer[];
  keys: SettingsSshKey[];
  commandToolsEnabled: boolean;
};
export type SettingsRunbookInput = { title: string; content: string; commands: string[] };
export type SettingsRunbook = SettingsRunbookInput & {
  id: number;
  scope: 'personal' | 'public';
  canEdit: boolean;
  author_name?: string;
  created_at: number;
  updated_at: number;
};
export type SettingsRunbooksState = {
  items: SettingsRunbook[];
  commandToolsEnabled: boolean;
  canPublish: boolean;
};
export type SettingsMailInput = {
  provider: 'google' | 'yandex' | 'custom';
  email: string;
  app_password: string;
  label?: string;
  login?: string;
  imap_host?: string;
  imap_port?: number;
  imap_secure?: boolean;
  smtp_host?: string;
  smtp_port?: number;
  smtp_secure?: boolean;
};
export type SettingsMailAccount = Omit<SettingsMailInput, 'app_password' | 'label'> & {
  label: string | null;
  id: number;
  is_active: boolean;
};
export type SettingsMailState = { items: SettingsMailAccount[]; activeId: number | null };
export type SettingsSmartState = {
  providers: { provider: string; has_token: boolean; synced_at: number | null }[];
  items: {
    id: string;
    name: string;
    room_name: string | null;
    provider: string;
    is_group: boolean;
    type: string | null;
    capabilities: string[];
  }[];
};
export type SettingsConnectionState = {
  linked: boolean;
  tgUsername: string | null;
  canUnlink: boolean;
  code?: string;
  expiresIn?: number;
};
export type SettingsMcpItem = {
  id: number;
  name: string;
  url: string;
  enabled: number;
  mode: 'search' | 'eager';
  timeout_seconds: number;
  has_credentials: boolean;
  blocked: boolean;
  tools: { name: string; description?: string }[];
  selected_tools: string[] | null;
  tool_mode_exceptions?: string[];
  approval_policy?: import('./local-mcp-spec').McpApprovalPolicy;
  resources?: { name: string; uri?: string }[];
  resource_templates?: { name: string; uri?: string; uriTemplate?: string }[];
  capabilities?: { tools: boolean; resources: boolean; prompts: boolean } | null;
  server_info?: { name: string; title?: string; version?: string; description?: string } | null;
  authorization_method?: 'oauth' | 'token' | null;
  transport?: 'stdio';
  local_id?: string;
  server_id?: number | null;
};
export type SettingsLocalMcpItem = {
  installed_version?: string;
  git_commit?: string;
  source_key?: string;
  catalog_id?: number;
  resources?: { name: string; uri?: string }[];
  tool_mode_exceptions?: string[];
  id: string;
  name: string;
  source: string;
  enabled: boolean;
  mode: 'search' | 'eager';
  timeout_seconds: number;
  tools: { name: string; description?: string }[];
  selected_tools: string[] | null;
  error?: string;
  updatable?: boolean;
  approval_policy?: import('./local-mcp-spec').McpApprovalPolicy;
};
export type SettingsMcpCatalogItem = {
  id?: number;
  name: string;
  description: string;
  url: string;
  transport?: string;
  recommended?: number;
  source?: string;
  package?: import('./local-mcp-spec').NpmMcpPackage;
  repository_url?: string;
  setup_url?: string;
  website_url?: string;
};
export type SettingsMcpState = {
  localError?: string;
  policy: { enabled: boolean; allow_custom: boolean; show_catalog: boolean };
  items: SettingsMcpItem[];
  local: SettingsLocalMcpItem[];
  servers: SettingsMcpCatalogItem[];
  localAvailable: boolean;
};
export type SettingsMcpInput = {
  reuse_existing?: boolean;
  name?: string;
  url?: string;
  server_id?: number;
  token?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
  mode?: 'search' | 'eager';
  timeout_seconds?: number;
  selected_tools?: string[] | null;
  tool_mode_exceptions?: string[];
  approval_policy?: import('./local-mcp-spec').McpApprovalPolicy;
};
export type SettingsMcpSetupField = {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  hasValue: boolean;
  value?: string;
  default?: string;
};
export type SettingsLocalMcpPatch = {
  manifest_values?: Record<string, string>;
  name?: string;
  enabled?: boolean;
  mode?: 'search' | 'eager';
  timeout_seconds?: number;
  approval_policy?: import('./local-mcp-spec').McpApprovalPolicy;
  selected_tools?: string[] | null;
  tool_mode_exceptions?: string[];
  args?: string[];
  env?: Record<string, string>;
  config_revision?: string;
  removeEnv?: string[];
};
export type SettingsImportKind = 'character' | 'personas' | 'chats' | 'backup';
export type SettingsImportTicket = { id: string; files: { name: string; size: number }[] } & (
  | { kind: 'character'; preview: import('./settings-import-types').CharacterCardPreview }
  | { kind: 'personas'; preview: import('./settings-import-types').PersonaImportPreview }
  | { kind: 'chats'; preview: import('./settings-import-types').SillyTavernChatPreview[] }
  | { kind: 'backup'; preview: import('./settings-import-types').SillyTavernBackupPreview }
);
export type SettingsImportOutput =
  | { kind: 'character'; promptId: number }
  | { kind: 'personas'; created: number; updated: number; activePersonaId: number | null }
  | {
      kind: 'chats';
      chats: { id: number; status: 'created' | 'existing'; messageCount: number; name: string }[];
    }
  | { kind: 'backup'; result: import('./settings-import-types').SillyTavernBackupImportResult };
export type SettingsImportState = {
  kinds: SettingsImportKind[];
  available: boolean;
  pending: SettingsImportTicket[];
};
export type SettingsAboutState = {
  version: string;
  canCheckUpdates: boolean;
  links: { id: string; title: string; url: string }[];
};
export type SettingsAdminState = {
  items: { id: number; name: string; email: string }[];
  canAuthorize: boolean;
};
export type SettingsLayoutValues = {
  chatSide: 'left' | 'right' | 'top';
  tools: 'rail' | 'header' | 'toolbar';
  composer: 'floating' | 'docked';
  column: 'fluid' | 'reading' | 'wide';
  chatList: 'comfortable' | 'compact';
  messages: 'classic' | 'bubbles';
  headerDetails: 'full' | 'minimal';
};
export type SettingsLayoutProfile = SettingsLayoutValues & {
  id: string;
  name: string;
  revision: number;
  sidebarWidth?: number;
};
export type SettingsLayoutsState = {
  revision: number;
  activeId: string | null;
  profiles: SettingsLayoutProfile[];
};

export type SettingsIntegrationsContract = {
  models: {
    getState: Op<{}, SettingsModelsState>;
    save: Op<{ id: string; value: SettingsModelValues }, SettingsDone<SettingsModelsState>>;
    reset: Op<{ id: string } & Confirmed, SettingsDone<SettingsModelsState>>;
  };
  restrictions: {
    getState: Op<{}, SettingsRestrictionsState>;
    save: Op<
      { value: Partial<SettingsRestrictionsState['flags']> },
      SettingsDone<SettingsRestrictionsState>
    >;
  };
  autoConfirmation: {
    getState: Op<{}, SettingsApprovalState>;
    save: Op<
      { revision: number; value: SettingsApprovalChange },
      SettingsDone<SettingsApprovalState>
    >;
    reset: Op<{ revision: number } & Confirmed, SettingsDone<SettingsApprovalState>>;
  };
  pc: {
    getState: Op<{}, SettingsPcState>;
    save: Op<{ value: SettingsPcValues; confirmed?: true }, SettingsDone<SettingsPcState>>;
    createPolicy: Op<
      { pattern: string; exact?: boolean },
      SettingsDone<SettingsPcState, { id: number }>
    >;
    removePolicy: Op<Id & Confirmed, SettingsDone<SettingsPcState>>;
  };
  macros: {
    getState: Op<{}, SettingsMacrosState>;
    save: Op<
      { id?: number; value: SettingsMacroInput },
      SettingsDone<SettingsMacrosState, { id: number }>
    >;
    remove: Op<Id & Confirmed, SettingsDone<SettingsMacrosState>>;
    explain: Op<Id, { explanation: string }>;
    describe: Op<
      { commands: string[]; title?: string; description?: string },
      { title: string; description: string }
    >;
    execute: Op<Id & Confirmed, { output: string; success: boolean }>;
  };
  servers: {
    getState: Op<{}, SettingsServersState>;
    save: Op<
      { id?: number; value: SettingsServerInput; confirmed?: true },
      SettingsDone<SettingsServersState, { id: number }>
    >;
    remove: Op<Id & Confirmed, SettingsDone<SettingsServersState>>;
    test: Op<Id, { ok: boolean; error?: string }>;
    listPolicies: Op<Id, { policies: SettingsPolicy[] }>;
    removePolicy: Op<Id & Confirmed, SettingsDone<SettingsServersState>>;
    attachRunbook: Op<Id & { runbookId: number }, SettingsDone<SettingsServersState>>;
  };
  sshkeys: {
    getState: Op<{}, SettingsSshState>;
    save: Op<{ value: SettingsSshInput }, SettingsDone<SettingsSshState, { id: number }>>;
    remove: Op<Id & Confirmed, SettingsDone<SettingsSshState>>;
    scanLocal: Op<
      {},
      { keys: { id: string; name: string; publicKey: string; hasPrivateKey: boolean }[] }
    >;
    importLocal: Op<{ id: string }, SettingsDone<SettingsSshState, { id: number }>>;
    copyPublicKey: Op<Id, { copied: true }>;
  };
  runbooks: {
    getState: Op<{}, SettingsRunbooksState>;
    save: Op<
      { id?: number; public?: boolean; value: SettingsRunbookInput },
      SettingsDone<SettingsRunbooksState, { id: number }>
    >;
    remove: Op<Id & { public?: boolean } & Confirmed, SettingsDone<SettingsRunbooksState>>;
    publish: Op<Id & Confirmed, SettingsDone<SettingsRunbooksState, { id: number }>>;
    copy: Op<Id, SettingsDone<SettingsRunbooksState, { id: number }>>;
    extractCommands: Op<{ content: string }, { commands: string[] }>;
    reviewCommands: Op<Id & { public?: boolean }, { verdict: string }>;
  };
  mail: {
    getState: Op<{}, SettingsMailState>;
    save: Op<{ value: SettingsMailInput }, SettingsDone<SettingsMailState>>;
    activate: Op<Id, SettingsDone<SettingsMailState>>;
    remove: Op<Id & Confirmed, SettingsDone<SettingsMailState>>;
  };
  smart_home: {
    getState: Op<{}, SettingsSmartState>;
    setToken: Op<{ token: string }, SettingsDone<SettingsSmartState>>;
    setBroker: Op<{ url: string }, SettingsDone<SettingsSmartState>>;
    disconnect: Op<{ provider: 'yandex' | 'zigbee' } & Confirmed, SettingsDone<SettingsSmartState>>;
    sync: Op<
      { provider: 'yandex' | 'zigbee' },
      SettingsDone<SettingsSmartState, { synced: number }>
    >;
  };
  connections: {
    getState: Op<{}, SettingsConnectionState>;
    generateCode: Op<{}, SettingsDone<SettingsConnectionState>>;
    unlink: Op<
      { dataOwner: 'desktop' | 'telegram' } & Confirmed,
      { unlinked: true; reauthenticationRequired: boolean }
    >;
  };
  mcp: {
    getState: Op<{}, SettingsMcpState>;
    catalog: Op<
      { search?: string; cursor?: string },
      { items: SettingsMcpCatalogItem[]; next_cursor: string | null }
    >;
    importGithub: Op<{ url: string; allowRegistry?: boolean }, { items: SettingsMcpCatalogItem[] }>;
    save: Op<
      { id?: number; value: SettingsMcpInput },
      SettingsDone<SettingsMcpState, { id: number }>
    >;
    remove: Op<Id & Confirmed, SettingsDone<SettingsMcpState>>;
    refresh: Op<Id, SettingsDone<SettingsMcpState>>;
    authorize: Op<Id, { opened: true }>;
    cancel: Op<Id, SettingsDone<SettingsMcpState>>;
    installLocal: Op<
      { input: import('./local-mcp-spec').LocalMcpInput } & Confirmed,
      SettingsDone<SettingsMcpState>
    >;
    updateLocal: Op<{ id: string; version?: string } & Confirmed, SettingsDone<SettingsMcpState>>;
    configureLocal: Op<
      { id: string; patch: SettingsLocalMcpPatch },
      SettingsDone<SettingsMcpState>
    >;
    removeLocal: Op<{ id: string } & Confirmed, SettingsDone<SettingsMcpState>>;
    refreshLocal: Op<{ id: string }, SettingsDone<SettingsMcpState>>;
    getLocalSettings: Op<
      { id: string },
      {
        args?: string[];
        argsEditable: boolean;
        fields: SettingsMcpSetupField[];
        envNames: string[];
        mode: 'search' | 'eager';
        timeout_seconds: number;
        config_revision?: string;
      }
    >;
  };
  data: {
    getState: Op<{}, SettingsImportState>;
    choose: Op<
      { kind: SettingsImportKind },
      { ticket: SettingsImportTicket | null; state: SettingsImportState }
    >;
    apply: Op<{ id: string } & Confirmed, SettingsDone<SettingsImportState, SettingsImportOutput>>;
    cancel: Op<{ id: string }, SettingsDone<SettingsImportState>>;
  };
  chatLayout: {
    getState: Op<{}, SettingsLayoutsState>;
    save: Op<
      { profile: SettingsLayoutProfile; apply: boolean },
      SettingsDone<SettingsLayoutsState>
    >;
    activate: Op<{ id: string | null; revision: number }, SettingsDone<SettingsLayoutsState>>;
    remove: Op<{ id: string; revision: number } & Confirmed, SettingsDone<SettingsLayoutsState>>;
    preview: Op<{ profile: SettingsLayoutProfile }, { previewing: true }>;
    cancelPreview: Op<{}, { previewing: false }>;
  };
  admin: {
    getState: Op<{}, SettingsAdminState>;
    authorize: Op<{ id?: number }, { connected: true }>;
  };
  about: {
    getState: Op<{}, SettingsAboutState>;
    checkUpdates: Op<{}, { updateAvailable?: boolean; disabled?: boolean; error?: string }>;
    openLink: Op<{ id: string }, { opened: true }>;
  };
  billing: { getState: Op<{}, { available: false; messageKey: 'common.inDevelopment' }> };
};

type Meta = {
  key: string;
  mutation?: boolean;
  gesture?: boolean;
  confirm?: boolean;
  refresh?: boolean;
};
const read = (key = 'common.loading'): Meta => ({ key });
const action = (key = 'common.save', confirm = false): Meta => ({
  key,
  mutation: true,
  ...(confirm ? { confirm: true } : {}),
});
export const SETTINGS_INTEGRATIONS: Record<
  keyof SettingsIntegrationsContract,
  Record<string, Meta>
> = {
  models: {
    getState: read('settings.sections.models'),
    save: action(),
    reset: action('settings.models.reset', true),
  },
  restrictions: { getState: read('settings.sections.restrictions'), save: action() },
  autoConfirmation: {
    getState: read('autoConfirmation.title'),
    save: action(),
    reset: action('autoConfirmation.reset', true),
  },
  pc: {
    getState: read('settings.sections.pc'),
    save: action(),
    createPolicy: action(),
    removePolicy: action('common.delete', true),
  },
  macros: {
    getState: read('settings.sections.macros'),
    save: action(),
    remove: action('common.delete', true),
    explain: { ...action('advanced.macros.askAi'), mutation: false, gesture: true },
    describe: { ...action('advanced.macros.improveDescription'), mutation: false, gesture: true },
    execute: action('advanced.macros.runNow', true),
  },
  servers: {
    getState: read('settings.sections.servers'),
    save: action(),
    remove: action('common.delete', true),
    test: action('advanced.server.testConnection'),
    listPolicies: read(),
    removePolicy: action('common.delete', true),
    attachRunbook: action(),
  },
  sshkeys: {
    getState: read('settings.sections.sshkeys'),
    save: action(),
    remove: action('common.delete', true),
    scanLocal: { ...read(), gesture: true },
    importLocal: action(),
    copyPublicKey: { ...read('common.copy'), gesture: true },
  },
  runbooks: {
    getState: read('settings.sections.runbooks'),
    save: action(),
    remove: action('common.delete', true),
    publish: action('common.save', true),
    copy: action(),
    extractCommands: { ...read(), gesture: true },
    reviewCommands: { ...read(), gesture: true },
  },
  mail: {
    getState: read('settings.sections.mail'),
    save: action(),
    activate: action(),
    remove: action('common.delete', true),
  },
  smart_home: {
    getState: read('settings.sections.smartHome'),
    setToken: action(),
    setBroker: action(),
    disconnect: action('common.delete', true),
    sync: action(),
  },
  connections: {
    getState: read('settings.sections.connections'),
    generateCode: action(),
    unlink: action('common.delete', true),
  },
  mcp: {
    getState: read('settings.sections.mcp'),
    catalog: read(),
    importGithub: { ...read(), gesture: true },
    save: action(),
    remove: action('common.delete', true),
    refresh: action(),
    authorize: action(),
    cancel: action(),
    installLocal: action('common.save', true),
    updateLocal: action('common.save', true),
    configureLocal: action(),
    removeLocal: action('common.delete', true),
    refreshLocal: action(),
    getLocalSettings: read(),
  },
  data: {
    getState: read('settings.sections.data'),
    choose: action(),
    apply: action('common.save', true),
    cancel: action(),
  },
  chatLayout: {
    getState: read('chatLayout.title'),
    save: action(),
    activate: action(),
    remove: action('common.delete', true),
    preview: action(),
    cancelPreview: action(),
  },
  admin: { getState: read('settings.sections.admin'), authorize: action() },
  about: {
    getState: read('settings.sections.about'),
    checkUpdates: action(),
    openLink: { ...read(), gesture: true },
  },
  billing: { getState: read('settings.sections.billing') },
};
const obj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 2000, blank = false) =>
  typeof v === 'string' && v.length <= max && (blank || !!v.trim());
const id = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;
const strings = (v: unknown, max = 1000) =>
  Array.isArray(v) && v.length <= max && v.every((x) => text(x, 100000, true));
const bools = (v: unknown) => obj(v) && Object.values(v).every((x) => typeof x === 'boolean');
export const SETTINGS_RESTRICTION_KEYS: SettingsRestrictionKey[] = [
  'disable_prompt_injection_protection',
  'disable_memory_write',
  'disable_pc_control_lite',
  'disable_pc_control_full',
  'disable_pc_commands',
  'disable_internet',
  'disable_personal',
  'disable_specialized_subagents',
  'disable_adhoc_subagents',
  'disable_avatar_control',
  'hide_pixel_avatar',
];
function validMcpOptions(value: Record<string, unknown>): boolean {
  const stringMap = (v: unknown) =>
    obj(v) &&
    Object.keys(v).length <= 256 &&
    Object.entries(v).every(([k, v]) => text(k, 500) && typeof v === 'string' && v.length <= 65536);
  const policy = value.approval_policy;
  return (
    (value.name === undefined || text(value.name, 200)) &&
    (value.url === undefined || text(value.url, 8192)) &&
    (value.enabled === undefined || typeof value.enabled === 'boolean') &&
    (value.mode === undefined || ['search', 'eager'].includes(String(value.mode))) &&
    (value.timeout_seconds === undefined ||
      (typeof value.timeout_seconds === 'number' &&
        Number.isFinite(value.timeout_seconds) &&
        value.timeout_seconds >= 1 &&
        value.timeout_seconds <= 3600)) &&
    (value.selected_tools === undefined ||
      value.selected_tools === null ||
      strings(value.selected_tools, 10000)) &&
    (value.tool_mode_exceptions === undefined || strings(value.tool_mode_exceptions, 10000)) &&
    (policy === undefined ||
      (obj(policy) &&
        typeof policy.allow_all === 'boolean' &&
        strings(policy.tools, 10000) &&
        strings(policy.resources, 10000))) &&
    (value.env === undefined || stringMap(value.env)) &&
    (value.manifest_values === undefined || stringMap(value.manifest_values)) &&
    (value.headers === undefined || stringMap(value.headers)) &&
    (value.removeEnv === undefined || strings(value.removeEnv, 256)) &&
    (value.args === undefined || strings(value.args, 1000)) &&
    (value.token === undefined || text(value.token, 65536, true)) &&
    (value.config_revision === undefined || text(value.config_revision, 100)) &&
    (value.server_id === undefined || id(value.server_id)) &&
    (value.reuse_existing === undefined || typeof value.reuse_existing === 'boolean')
  );
}
export function validateSettingsIntegration(
  section: string,
  op: string,
  p: Record<string, unknown>,
): boolean {
  if (
    !Object.prototype.hasOwnProperty.call(SETTINGS_INTEGRATIONS, section) ||
    !Object.prototype.hasOwnProperty.call(
      SETTINGS_INTEGRATIONS[section as keyof typeof SETTINGS_INTEGRATIONS],
      op,
    )
  )
    return false;
  if (op === 'getState') return Object.keys(p).length === 0;
  if (
    SETTINGS_INTEGRATIONS[section as keyof typeof SETTINGS_INTEGRATIONS][op].confirm &&
    p.confirmed !== true
  )
    return false;
  const value = p.value;
  if (section === 'models') {
    const ranges: Record<string, readonly [number, number]> = SETTINGS_MODEL_RANGES;
    return (
      text(p.id, 200) &&
      (op !== 'save' ||
        (obj(value) &&
          Object.entries(value).every(
            ([k, v]) =>
              !!ranges[k] &&
              (v === null ||
                (typeof v === 'number' &&
                  Number.isFinite(v) &&
                  v >= ranges[k][0] &&
                  v <= ranges[k][1] &&
                  (!['max_tokens', 'top_k'].includes(k) || Number.isInteger(v)))),
          )))
    );
  }
  if (section === 'restrictions')
    return (
      bools(value) &&
      Object.keys(value as object).every((k) => SETTINGS_RESTRICTION_KEYS.includes(k as any))
    );
  if (section === 'autoConfirmation')
    return (
      Number.isSafeInteger(p.revision) &&
      Number(p.revision) >= 0 &&
      (op === 'reset' ||
        (obj(value) &&
          (id(value.serverId)
            ? value.enabled === null || typeof value.enabled === 'boolean'
            : ['pc', 'servers'].includes(String(value.scope)) &&
              typeof value.enabled === 'boolean' &&
              ['strict', 'normal', 'relaxed', 'custom'].includes(String(value.strictness)) &&
              (!value.customThresholds ||
                (obj(value.customThresholds) &&
                  ['auto', 'know'].every(
                    (k) =>
                      typeof (value.customThresholds as any)[k] === 'number' &&
                      Number((value.customThresholds as any)[k]) >= 0 &&
                      Number((value.customThresholds as any)[k]) <= 1,
                  ))))))
    );
  if (section === 'pc')
    return op === 'save'
      ? bools(value) &&
          ['fs_scan_enabled', 'file_read_enabled', 'auto_approve_all'].every(
            (k) => typeof (value as any)[k] === 'boolean',
          ) &&
          (p.confirmed === undefined || p.confirmed === true)
      : op === 'createPolicy'
        ? text(p.pattern, 10000) && (p.exact === undefined || typeof p.exact === 'boolean')
        : id(p.id);
  if (section === 'macros')
    return op === 'save'
      ? (p.id === undefined || id(p.id)) &&
          obj(value) &&
          text(value.title, 200) &&
          text(value.description, 10000, true) &&
          strings(value.commands) &&
          ['enabled', 'pinned', 'return_output'].every((k) => typeof value[k] === 'boolean')
      : op === 'describe'
        ? strings(p.commands)
        : id(p.id);
  if (section === 'servers')
    return op === 'save'
      ? (p.id === undefined || id(p.id)) &&
          obj(value) &&
          text(value.name, 200) &&
          text(value.host, 1000) &&
          text(value.username, 200) &&
          Number.isInteger(value.port) &&
          Number(value.port) > 0 &&
          Number(value.port) <= 65535 &&
          (value.default_ssh_key_id === null || id(value.default_ssh_key_id)) &&
          typeof value.use_ssh_key_for_login === 'boolean' &&
          typeof value.auto_approve_all === 'boolean' &&
          (p.confirmed === undefined || p.confirmed === true) &&
          ['password', 'sudo_password'].every(
            (k) => value[k] === undefined || text(value[k], 65536, true),
          )
      : id(p.id) && (op !== 'attachRunbook' || id(p.runbookId));
  if (section === 'sshkeys')
    return op === 'save'
      ? obj(value) &&
          text(value.name, 200) &&
          text(value.public_key, 100000, true) &&
          (value.private_key === undefined || text(value.private_key, 100000, true)) &&
          !!(String(value.public_key).trim() || String(value.private_key ?? '').trim())
      : op === 'scanLocal'
        ? Object.keys(p).length === 0
        : op === 'importLocal'
          ? text(p.id, 100)
          : id(p.id);
  if (section === 'runbooks')
    return op === 'save'
      ? (p.id === undefined || id(p.id)) &&
          obj(value) &&
          text(value.title, 200) &&
          text(value.content, 1000000, true) &&
          strings(value.commands)
      : op === 'extractCommands'
        ? text(p.content, 1000000)
        : id(p.id) && (p.public === undefined || typeof p.public === 'boolean');
  if (section === 'mail')
    return op === 'save'
      ? obj(value) &&
          ['google', 'yandex', 'custom'].includes(String(value.provider)) &&
          text(value.email, 320) &&
          text(value.app_password, 65536) &&
          Object.entries(value).every(
            ([k, v]) =>
              [
                'provider',
                'email',
                'app_password',
                'label',
                'login',
                'imap_host',
                'imap_port',
                'imap_secure',
                'smtp_host',
                'smtp_port',
                'smtp_secure',
              ].includes(k) &&
              (typeof v === 'string' ||
                (typeof v === 'number' && Number.isFinite(v)) ||
                typeof v === 'boolean'),
          )
      : id(p.id);
  if (section === 'smart_home')
    return op === 'setToken'
      ? text(p.token, 65536)
      : op === 'setBroker'
        ? text(p.url, 16384)
        : ['yandex', 'zigbee'].includes(String(p.provider));
  if (section === 'connections')
    return op === 'generateCode'
      ? Object.keys(p).length === 0
      : ['desktop', 'telegram'].includes(String(p.dataOwner));
  if (section === 'mcp') {
    if (op === 'catalog')
      return (
        (p.search === undefined || text(p.search, 200, true)) &&
        (p.cursor === undefined || text(p.cursor, 2000, true))
      );
    if (op === 'importGithub')
      return (
        text(p.url, 2000) && (p.allowRegistry === undefined || typeof p.allowRegistry === 'boolean')
      );
    if (op === 'installLocal')
      return (
        obj(p.input) &&
        validMcpOptions(p.input) &&
        (p.input.source === undefined || text(p.input.source, 10000)) &&
        (p.input.package === undefined || obj(p.input.package)) &&
        (p.input.catalog_id === undefined || id(p.input.catalog_id)) &&
        JSON.stringify(p.input).length <= 1000000
      );
    if (
      ['updateLocal', 'removeLocal', 'refreshLocal', 'getLocalSettings', 'configureLocal'].includes(
        op,
      )
    )
      return (
        text(p.id, 100) &&
        (op !== 'configureLocal' ||
          (obj(p.patch) &&
            validMcpOptions(p.patch) &&
            Object.keys(p.patch).every((k) =>
              [
                'enabled',
                'mode',
                'timeout_seconds',
                'approval_policy',
                'selected_tools',
                'tool_mode_exceptions',
                'args',
                'env',
                'config_revision',
                'removeEnv',
                'name',
                'manifest_values',
              ].includes(k),
            ))) &&
        (p.version === undefined || text(p.version, 200))
      );
    return op === 'save'
      ? (p.id === undefined || id(p.id)) &&
          obj(value) &&
          validMcpOptions(value) &&
          Object.keys(value).every((k) =>
            [
              'name',
              'url',
              'server_id',
              'token',
              'headers',
              'enabled',
              'mode',
              'timeout_seconds',
              'selected_tools',
              'tool_mode_exceptions',
              'approval_policy',
              'reuse_existing',
            ].includes(k),
          )
      : id(p.id);
  }
  if (section === 'data')
    return op === 'choose'
      ? ['character', 'personas', 'chats', 'backup'].includes(String(p.kind))
      : text(p.id, 100);
  if (section === 'chatLayout')
    return op === 'save'
      ? obj(p.profile) && typeof p.apply === 'boolean'
      : op === 'preview'
        ? obj(p.profile)
        : op === 'cancelPreview'
          ? Object.keys(p).length === 0
          : ((p.id === null && op === 'activate') || text(p.id, 80)) &&
            Number.isSafeInteger(p.revision);
  if (section === 'admin') return p.id === undefined || id(p.id);
  if (section === 'about') return op === 'openLink' ? text(p.id, 100) : Object.keys(p).length === 0;
  return false;
}
