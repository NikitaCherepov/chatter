import * as React from 'react';
import { SETTINGS_MODEL_RANGES } from '../main/settings-integrations-contract';
import {
  useSettingsSection,
  useSettingsResource,
  useSettingsApi,
  useSettingsTask,
  useSettingsForm,
  useSettingsQuery,
  type SettingsResult,
  type SettingsForm,
} from './settings-sdk';
import type {
  SettingsIntegrationsContract,
  SettingsDone,
  SettingsModelValues,
  SettingsApprovalProfile,
  SettingsMacroInput,
  SettingsServerInput,
  SettingsSshInput,
  SettingsRunbookInput,
  SettingsMailInput,
  SettingsPcValues,
  SettingsRestrictionKey,
  SettingsLayoutProfile,
  SettingsImportKind,
  SettingsMcpInput,
  SettingsLocalMcpPatch,
  SettingsImportTicket,
} from '../main/settings-integrations-contract';

type Section = keyof SettingsIntegrationsContract;
type Contract<S extends Section> = SettingsIntegrationsContract[S];
type Result<S extends Section, O extends keyof Contract<S>> = Contract<S>[O] extends {
  result: infer R;
}
  ? R
  : never;
type Parameters<S extends Section, O extends keyof Contract<S>> = Contract<S>[O] extends {
  params: infer P;
}
  ? keyof P extends never
    ? [params?: P]
    : [params: P]
  : never;
export type SettingsPanel<S extends Section> = {
  data: Result<S, 'getState'> | undefined;
  loading: boolean;
  busy: boolean;
  error: string | null;
  progress: ReturnType<typeof useSettingsSection>['progress'];
  actions: {
    [O in Exclude<keyof Contract<S>, 'getState'>]: (
      ...params: Parameters<S, O>
    ) => Promise<SettingsResult<Result<S, O>>>;
  };
  refresh: () => Promise<SettingsResult<Result<S, 'getState'>>>;
  clearError: () => void;
  cancel: () => boolean;
};
/** One shared collection and action task per editor. Themes own all markup and confirmation dialogs. */
export function useSettingsPanel<S extends Section>(section: S): SettingsPanel<S> {
  const session = useSettingsSection(section),
    api = useSettingsApi(section),
    resource = useSettingsQuery<Result<S, 'getState'>>(section, 'getState', () =>
      (api.getState as () => Promise<Result<S, 'getState'>>)(),
    ),
    task = useSettingsTask<unknown>(section, 'integration-actions');
  const actions = new Proxy({} as SettingsPanel<S>['actions'], {
    get: (_target, op) =>
      op === 'then'
        ? undefined
        : (params?: object) =>
            task.run(String(op), async () => {
              const result = await (api as any)[op](params);
              if (result && typeof result === 'object' && 'state' in result)
                resource.receive(result.state);
              return result;
            }),
  });
  return {
    data: resource.data as Result<S, 'getState'> | undefined,
    loading: resource.loading,
    busy: resource.busy || task.busy,
    error: task.error ?? resource.error,
    progress: session.progress,
    actions,
    refresh: resource.reload as SettingsPanel<S>['refresh'],
    clearError: () => {
      task.clearError();
      resource.clearError();
    },
    cancel: () => !!(window as any).chatter.cancelSettingsRequests(section),
  };
}
export type SettingsSaveOptions = { confirmed?: true };
export type SettingsEntityForm<T extends object> = Omit<SettingsForm<T>, 'save'> & {
  save: (options?: SettingsSaveOptions) => Promise<SettingsResult<T>>;
};
function useIntegrationForm<S extends Section, T extends object>(
  section: S,
  key: string,
  value: T | undefined,
  write: (draft: T, options: SettingsSaveOptions) => Promise<T>,
  validate?: (draft: T) => Partial<Record<keyof T, string>>,
): SettingsEntityForm<T> {
  const options = React.useRef<SettingsSaveOptions>({});
  const form = useSettingsForm(
    section,
    key,
    value,
    (draft) => write(draft, options.current),
    validate,
  );
  return {
    ...form,
    save: async (next) => {
      options.current = next ?? {};
      try {
        return await form.save();
      } finally {
        options.current = {};
      }
    },
  };
}
const unbox = <T>(result: SettingsResult<T>): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const fields = <T extends object>(value: object, keys: readonly string[]): T =>
  Object.fromEntries(
    keys
      .filter((key) => (value as any)[key] !== undefined)
      .map((key) => [key, (value as any)[key]]),
  ) as T;
const nonempty = (value: unknown) => typeof value === 'string' && !!value.trim();
type EntityValue<T> = T & { id?: number };
type CollectionSection = 'macros' | 'servers' | 'sshkeys' | 'runbooks' | 'mail' | 'mcp';
function useEntity<S extends CollectionSection, T extends object>(
  section: S,
  id: number | undefined,
  key: string,
  defaults: T,
  keys: readonly string[],
  validate?: (value: EntityValue<T>) => Partial<Record<keyof EntityValue<T>, string>>,
  publicBook = false,
) {
  const identity = useSettingsTask<number>(section, 'created:' + key),
    resolvedId = id ?? identity.data;
  const panel = useSettingsPanel(section),
    state = panel.data as { items: ({ id: number; scope?: string } & T)[] } | undefined;
  const item = state?.items.find(
    (row) =>
      row.id === resolvedId &&
      (section !== 'runbooks' || row.scope === (publicBook ? 'public' : 'personal')),
  );
  const canonical = (value: object) => {
    const picked = fields<EntityValue<T>>(value, ['id', ...keys]);
    if (section === 'mcp') {
      (picked as any).enabled = Boolean((value as any).enabled);
      (picked as any).server_id = (value as any).server_id ?? undefined;
    }
    return picked;
  };
  const initial = state
    ? resolvedId === undefined
      ? defaults
      : item
        ? canonical(item)
        : undefined
    : undefined;
  const form = useIntegrationForm<S, EntityValue<T>>(
    section,
    key,
    initial,
    async (draft, options) => {
      const value = fields<T>(draft, keys);
      const result = unbox(
        await (panel.actions as any).save({
          ...(draft.id === undefined ? {} : { id: draft.id }),
          value,
          ...options,
          ...(section === 'runbooks' ? { public: publicBook } : {}),
        }),
      ) as SettingsDone<
        { items: ({ id: number; scope?: string } & T)[] },
        { id?: number } | undefined
      >;
      const savedId = draft.id ?? result.output?.id;
      const saved = result.state.items.find(
        (row) =>
          row.id === savedId &&
          (section !== 'runbooks' || row.scope === (publicBook ? 'public' : 'personal')),
      );
      if (section === 'mail' || section === 'sshkeys') return { ...defaults } as EntityValue<T>; // Saved passwords are never echoed back into a form.
      if (!saved) throw new Error('settings_saved_entity_unavailable');
      unbox(await identity.run('created', async () => saved.id));
      return canonical(saved);
    },
    validate,
  );
  const notFound = !panel.loading && !!state && resolvedId !== undefined && !item;
  return {
    ...form,
    library: panel,
    item,
    notFound,
    loading: panel.loading || (!panel.error && !form.draft && !notFound),
    error: form.error ?? panel.error,
    busy: form.busy || panel.busy,
    bind: (key: keyof EntityValue<T>) => {
      const binding = form.bind(key);
      if (!['default_ssh_key_id', 'server_id'].includes(String(key))) return binding;
      return {
        ...binding,
        value: form.draft?.[key] ?? '',
        onChange: (event: any) =>
          form.set(
            key,
            (event.target.value === ''
              ? key === 'server_id'
                ? undefined
                : null
              : Number(event.target.value)) as EntityValue<T>[typeof key],
          ),
      };
    },
  };
}
const macroKeys = [
  'title',
  'description',
  'commands',
  'enabled',
  'pinned',
  'return_output',
] as const;
export function useMacroEditor(id?: number, key = id === undefined ? 'new' : 'macro:' + id) {
  return useEntity(
    'macros',
    id,
    key,
    {
      title: '',
      description: '',
      commands: [],
      enabled: true,
      pinned: false,
      return_output: false,
    } as SettingsMacroInput,
    macroKeys,
    (draft) => ({
      ...(!nonempty(draft.title) ? { title: 'required' } : {}),
      ...(!draft.commands.some(nonempty) ? { commands: 'required' } : {}),
    }),
  );
}
export function useServerEditor(id?: number, key = id === undefined ? 'new' : 'server:' + id) {
  return useEntity(
    'servers',
    id,
    key,
    {
      name: '',
      host: '',
      port: 22,
      username: '',
      default_ssh_key_id: null,
      use_ssh_key_for_login: false,
      auto_approve_all: false,
    } as SettingsServerInput,
    [
      'name',
      'host',
      'port',
      'username',
      'default_ssh_key_id',
      'use_ssh_key_for_login',
      'auto_approve_all',
      'password',
      'sudo_password',
    ],
    (draft) => ({
      ...(!nonempty(draft.name) ? { name: 'required' } : {}),
      ...(!nonempty(draft.host) ? { host: 'required' } : {}),
      ...(!nonempty(draft.username) ? { username: 'required' } : {}),
      ...(!Number.isInteger(draft.port) || draft.port < 1 || draft.port > 65535
        ? { port: 'invalid' }
        : {}),
    }),
  );
}
export function useSshKeyEditor(key = 'new') {
  return useEntity(
    'sshkeys',
    undefined,
    key,
    { name: '', public_key: '', private_key: '' } as SettingsSshInput,
    ['name', 'public_key', 'private_key'],
    (draft) => ({
      ...(!nonempty(draft.name) ? { name: 'required' } : {}),
      ...(!nonempty(draft.public_key) && !nonempty(draft.private_key)
        ? { public_key: 'required' }
        : {}),
    }),
  );
}
export function useRunbookEditor(id?: number, options: { key?: string; public?: boolean } = {}) {
  return useEntity(
    'runbooks',
    id,
    options.key ?? (options.public ? 'public:' : 'personal:') + (id ?? 'new'),
    { title: '', content: '', commands: [] } as SettingsRunbookInput,
    ['title', 'content', 'commands'],
    (draft) => (!nonempty(draft.title) ? { title: 'required' } : {}),
    options.public === true,
  );
}
export function useMailAccountEditor(key = 'new') {
  return useEntity(
    'mail',
    undefined,
    key,
    {
      provider: 'google',
      email: '',
      app_password: '',
      label: '',
      login: '',
      imap_host: '',
      imap_port: 993,
      imap_secure: true,
      smtp_host: '',
      smtp_port: 465,
      smtp_secure: true,
    } as SettingsMailInput,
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
    ],
    (draft) => ({
      ...(!nonempty(draft.email) ? { email: 'required' } : {}),
      ...(!nonempty(draft.app_password) ? { app_password: 'required' } : {}),
    }),
  );
}
export function useModelSettings(id: string) {
  const panel = useSettingsPanel('models'),
    item = panel.data?.items.find((item) => item.id === id);
  const form = useSettingsForm<SettingsModelValues>(
    'models',
    'model:' + id,
    item?.settings,
    async (value) => {
      const result = unbox(await panel.actions.save({ id, value }));
      return result.state.items.find((item) => item.id === id)!.settings;
    },
    (value) => {
      const ranges: Record<string, readonly [number, number]> = SETTINGS_MODEL_RANGES;
      return Object.fromEntries(
        Object.entries(value)
          .filter(
            ([key, v]) =>
              v != null &&
              (!ranges[key] ||
                !Number.isFinite(v) ||
                v < ranges[key][0] ||
                v > ranges[key][1] ||
                (['top_k', 'max_tokens'].includes(key) && !Number.isInteger(v))),
          )
          .map(([key]) => [key, 'invalid']),
      );
    },
  );
  return {
    ...form,
    library: panel,
    item,
    loading: panel.loading || (!panel.error && !panel.data),
    error: form.error ?? panel.error,
    bind: (key: keyof SettingsModelValues) => ({
      value: form.draft?.[key] ?? '',
      disabled: form.busy || !form.draft,
      min: SETTINGS_MODEL_RANGES[key][0],
      max: SETTINGS_MODEL_RANGES[key][1],
      step: ['top_k', 'max_tokens'].includes(key) ? 1 : 0.01,
      'aria-invalid': !!form.errors[key],
      onChange: (event: any) =>
        form.set(key, event.target.value === '' ? null : Number(event.target.value)),
    }),
    notFound: !panel.loading && !!panel.data && !item,
    reset: () => panel.actions.reset({ id, confirmed: true }),
  };
}
export function useRestrictions() {
  const panel = useSettingsPanel('restrictions');
  const form = useSettingsForm<Partial<Record<SettingsRestrictionKey, boolean>>>(
    'restrictions',
    'flags',
    panel.data?.flags,
    async (value) => unbox(await panel.actions.save({ value })).state.flags,
  );
  return {
    ...form,
    library: panel,
    loading: panel.loading || (!panel.error && !form.draft),
    error: form.error ?? panel.error,
  };
}
export function usePcSettings() {
  const panel = useSettingsPanel('pc');
  const form = useIntegrationForm<'pc', SettingsPcValues>(
    'pc',
    'settings',
    panel.data?.settings,
    async (value, options) => unbox(await panel.actions.save({ value, ...options })).state.settings,
  );
  return {
    ...form,
    library: panel,
    loading: panel.loading || (!panel.error && !form.draft),
    error: form.error ?? panel.error,
  };
}
export function useAutoConfirmation(scope: 'pc' | 'servers' = 'servers') {
  const panel = useSettingsPanel('autoConfirmation'),
    data = panel.data;
  type Value = SettingsApprovalProfile & { revision: number };
  const canonical = data
    ? {
        revision: data.revision,
        ...(scope === 'pc'
          ? data.settings.pc
          : {
              enabled: data.settings.enabled,
              strictness: data.settings.strictness,
              customThresholds: data.settings.customThresholds,
            }),
      }
    : undefined;
  const form = useSettingsForm<Value>(
    'autoConfirmation',
    'scope:' + scope,
    canonical,
    async (draft) => {
      const result = unbox(
        await panel.actions.save({
          revision: draft.revision,
          value: {
            scope,
            enabled: draft.enabled,
            strictness: draft.strictness,
            customThresholds: draft.customThresholds,
          },
        }),
      );
      const saved = result.state;
      return {
        revision: saved.revision,
        ...(scope === 'pc'
          ? saved.settings.pc
          : {
              enabled: saved.settings.enabled,
              strictness: saved.settings.strictness,
              customThresholds: saved.settings.customThresholds,
            }),
      };
    },
    (draft) =>
      ['auto', 'know'].every(
        (key) =>
          Number.isFinite((draft.customThresholds as any)[key]) &&
          (draft.customThresholds as any)[key] >= 0 &&
          (draft.customThresholds as any)[key] <= 1,
      )
        ? {}
        : { customThresholds: 'invalid' },
  );
  return {
    ...form,
    library: panel,
    loading: panel.loading || (!panel.error && !form.draft),
    error: form.error ?? panel.error,
    available: data?.available ?? false,
    thresholds: scope === 'pc' ? data?.pcThresholds : data?.thresholds,
    overrides: data?.settings.overrides ?? {},
    setServerOverride: (serverId: number, enabled: boolean | null) =>
      data
        ? panel.actions.save({ revision: data.revision, value: { serverId, enabled } })
        : Promise.resolve({ ok: false as const, error: 'settings_read_required' }),
    resetOverrides: () =>
      data
        ? panel.actions.reset({ revision: data.revision, confirmed: true })
        : Promise.resolve({ ok: false as const, error: 'settings_read_required' }),
  };
}
export function useChatLayoutEditor(id?: string, key = id ?? 'new') {
  const panel = useSettingsPanel('chatLayout'),
    session = useSettingsSection('chatLayout');
  const newId = ('layout-' + session.editorId + '-' + key)
    .replace(/[^a-z0-9_-]/gi, '-')
    .slice(0, 64);
  const initial = panel.data
    ? id
      ? panel.data.profiles.find((profile) => profile.id === id)
      : ({
          id: newId,
          name: '',
          revision: 0,
          chatSide: 'left',
          tools: 'rail',
          composer: 'floating',
          column: 'fluid',
          chatList: 'comfortable',
          messages: 'classic',
          headerDetails: 'full',
          sidebarWidth: 260,
        } as SettingsLayoutProfile)
    : undefined;
  const apply = React.useRef(false);
  const form = useSettingsForm<SettingsLayoutProfile>(
    'chatLayout',
    key,
    initial,
    async (profile) => {
      const result = unbox(await panel.actions.save({ profile, apply: apply.current }));
      return result.state.profiles.find((row) => row.id === profile.id)!;
    },
    (draft) => (!nonempty(draft.name) ? { name: 'required' } : {}),
  );
  return {
    ...form,
    library: panel,
    loading: panel.loading || (!panel.error && !form.draft),
    error: form.error ?? panel.error,
    save: async (options: { apply?: boolean } = {}) => {
      apply.current = options.apply === true;
      try {
        return await form.save();
      } finally {
        apply.current = false;
      }
    },
    preview: () =>
      form.draft
        ? panel.actions.preview({ profile: form.draft })
        : Promise.resolve({ ok: false as const, error: 'settings_read_required' }),
    cancelPreview: () => panel.actions.cancelPreview(),
  };
}
export function useDataImport() {
  const panel = useSettingsPanel('data');
  const ticket = panel.data?.pending[0];
  return {
    ...panel,
    ticket,
    choose: (kind: SettingsImportKind) => panel.actions.choose({ kind }),
    apply: (id = ticket?.id) =>
      id
        ? panel.actions.apply({ id, confirmed: true })
        : Promise.resolve({ ok: false as const, error: 'settings_import_expired' }),
    discard: (id = ticket?.id) =>
      id
        ? panel.actions.cancel({ id })
        : Promise.resolve({ ok: false as const, error: 'settings_import_expired' }),
  };
}
export function useMcpCatalogSettings(search = '', cursor = '', enabled = true) {
  const api = useSettingsApi('mcp');
  return useSettingsQuery(
    'mcp',
    JSON.stringify(['catalog', search, cursor]),
    () => api.catalog({ search, cursor }),
    enabled,
  );
}
export function useModelsSettings() {
  return useSettingsPanel('models');
}
export function useMacros() {
  return useSettingsPanel('macros');
}
export function useServers() {
  return useSettingsPanel('servers');
}
export function useSshKeys() {
  return useSettingsPanel('sshkeys');
}
export function useRunbooks() {
  return useSettingsPanel('runbooks');
}
export function useMailSettings() {
  return useSettingsPanel('mail');
}
export function useSmartHomeSettings() {
  return useSettingsPanel('smart_home');
}
export function useMcpSettings() {
  return useSettingsPanel('mcp');
}
export function useConnections() {
  return useSettingsPanel('connections');
}
export function useChatLayoutsSettings() {
  return useSettingsPanel('chatLayout');
}
export function useAdminSettings() {
  return useSettingsPanel('admin');
}
export function useAboutSettings() {
  return useSettingsPanel('about');
}

export function useMcpConnectionEditor(
  id?: number,
  key = id === undefined ? 'new' : 'connection:' + id,
) {
  return useEntity(
    'mcp',
    id,
    key,
    {
      name: '',
      url: '',
      enabled: true,
      mode: 'search',
      timeout_seconds: 300,
      selected_tools: null,
      approval_policy: { allow_all: false, tools: [], resources: [] },
    } as SettingsMcpInput,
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
    ],
    (draft) => (!nonempty(draft.url) && !draft.server_id ? { url: 'required' } : {}),
  );
}
export function useLocalMcpEditor(id: string) {
  const panel = useSettingsPanel('mcp'),
    api = useSettingsApi('mcp'),
    item = panel.data?.local.find((row) => row.id === id);
  const config = useSettingsQuery(
    'mcp',
    'local-config:' + id,
    () => api.getLocalSettings({ id }),
    !!item,
  );
  type Draft = SettingsLocalMcpPatch & { env: Record<string, string>; removeEnv: string[] };
  const initial =
    item && config.data
      ? ({
          name: item.name,
          enabled: item.enabled,
          mode: config.data.mode,
          timeout_seconds: config.data.timeout_seconds,
          args: config.data.args,
          selected_tools: item.selected_tools,
          approval_policy: item.approval_policy,
          config_revision: config.data.config_revision,
          env: {},
          removeEnv: [],
          manifest_values: {},
        } as Draft)
      : undefined;
  const form = useSettingsForm<Draft>('mcp', 'local:' + id, initial, async (patch) => {
    unbox(await panel.actions.configureLocal({ id, patch }));
    const canonical = await api.getLocalSettings({ id });
    config.receive(canonical);
    return {
      ...patch,
      args: canonical.args,
      mode: canonical.mode,
      timeout_seconds: canonical.timeout_seconds,
      config_revision: canonical.config_revision,
      env: {},
      removeEnv: [],
      manifest_values: {},
    };
  });
  return {
    ...form,
    library: panel,
    item,
    envNames: config.data?.envNames ?? [],
    fields: config.data?.fields ?? [],
    argsEditable: config.data?.argsEditable ?? false,
    setManifestValue: (key: string, value: string) =>
      form.set('manifest_values', { ...form.draft?.manifest_values, [key]: value }),
    bindManifest: (key: string) => {
      const field = config.data?.fields.find((field) => field.key === key);
      return {
        value: form.draft?.manifest_values?.[key] ?? field?.value ?? '',
        disabled: form.busy || !form.draft,
        type: field?.secret ? 'password' : 'text',
        required: field?.required && !field.hasValue,
        onChange: (event: any) =>
          form.set('manifest_values', {
            ...form.draft?.manifest_values,
            [key]: event.target.value,
          }),
      };
    },
    notFound: !panel.loading && !!panel.data && !item,
    loading: panel.loading || (!!item && config.loading),
    error: form.error ?? config.error ?? panel.error ?? panel.data?.localError ?? null,
  };
}
