import { packageFields } from '../../main/local-mcp-spec';
import * as api from './api';
import * as mcp from './mcp-service';
import {
  integrationGuard,
  pickSettings,
  requireSettingsEntity,
  openSettingsUrl,
  type IntegrationContext,
  type IntegrationHandler,
} from './settings-integration-context';
import type {
  SettingsMcpState,
  SettingsLocalMcpPatch,
} from '../../main/settings-integrations-contract';
import type { LocalMcpInput } from '../../main/local-mcp-spec';

/** Uses the same account-scoped services as the native connection editors. */
export function createConnectionSettingsRequests(
  context: IntegrationContext,
): Record<string, IntegrationHandler> {
  let mail: api.MailAccountDto[] = [],
    state: SettingsMcpState | undefined;
  const readMail = async () => {
    const data = await api.getMailAccounts();
    mail = data.accounts;
    return {
      items: mail.map((row) =>
        pickSettings(row, [
          'id',
          'provider',
          'label',
          'email',
          'login',
          'imap_host',
          'imap_port',
          'imap_secure',
          'smtp_host',
          'smtp_port',
          'smtp_secure',
          'is_active',
        ]),
      ),
      activeId: data.active_account_id,
    };
  };
  const readSmart = async () => {
    const [settings, devices] = await Promise.all([
      api.getSmartHomeSettings(),
      api.getSmartHomeDevices(),
    ]);
    return {
      providers: settings.settings.map((row) =>
        pickSettings(row, ['provider', 'has_token', 'synced_at']),
      ),
      items: devices.devices.map((row) =>
        pickSettings(row, [
          'id',
          'name',
          'room_name',
          'provider',
          'is_group',
          'type',
          'capabilities',
        ]),
      ),
    };
  };
  const mcpKey = ['settings', context.base, context.userId, 'mcp'],
    localKey = [...mcpKey, 'local'];
  const readMcp = async () => {
    const data = await mcp.getMcpState();
    let local: Awaited<ReturnType<typeof mcp.getLocalMcp>> = [],
      localError: string | undefined;
    if (typeof window.electronAPI?.localMcpManage === 'function') {
      try {
        local = await mcp.getLocalMcp();
      } catch (error: any) {
        localError =
          typeof error?.message === 'string' && /^mcp_[a-z0-9_]+$/.test(error.message)
            ? error.message
            : 'mcp_local_unavailable';
      }
    }
    state = {
      localError,
      policy: data.policy,
      items: data.connections.map((row) =>
        pickSettings(row, [
          'id',
          'name',
          'url',
          'enabled',
          'mode',
          'timeout_seconds',
          'has_credentials',
          'blocked',
          'tools',
          'selected_tools',
          'tool_mode_exceptions',
          'approval_policy',
          'resources',
          'resource_templates',
          'capabilities',
          'server_info',
          'authorization_method',
          'transport',
          'local_id',
          'server_id',
        ]),
      ),
      local: local.map((row) =>
        pickSettings(row, [
          'id',
          'name',
          'source',
          'enabled',
          'mode',
          'timeout_seconds',
          'tools',
          'resources',
          'selected_tools',
          'tool_mode_exceptions',
          'error',
          'updatable',
          'approval_policy',
          'installed_version',
          'git_commit',
          'source_key',
          'catalog_id',
        ]),
      ),
      servers: data.servers,
      localAvailable: typeof window.electronAPI?.localMcpManage === 'function',
    };
    if (context.current()) {
      context.client.setQueryData(mcpKey, data);
      if (!localError) context.client.setQueryData(localKey, local);
    }
    return state;
  };
  return {
    mail: async (op, p, current) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readMail();
        guard();
        return { result };
      }
      let data: api.MailAccountsResponse;
      if (op === 'save') data = await api.setupMailAccount(p.value as api.MailAccountSetup);
      else {
        requireSettingsEntity(mail, p.id);
        data =
          op === 'activate'
            ? await api.activateMailAccount(Number(p.id))
            : await api.deleteMailAccount(Number(p.id));
      }
      guard();
      mail = data.accounts;
      context.client.invalidateQueries({ queryKey: ['mail'] });
      return {
        result: {
          state: {
            items: data.accounts.map((row) =>
              pickSettings(row, [
                'id',
                'provider',
                'label',
                'email',
                'login',
                'imap_host',
                'imap_port',
                'imap_secure',
                'smtp_host',
                'smtp_port',
                'smtp_secure',
                'is_active',
              ]),
            ),
            activeId: data.active_account_id,
          },
          output: undefined,
        },
      };
    },
    smart_home: async (op, p, current) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readSmart();
        guard();
        return { result };
      }
      let output;
      if (op === 'setToken') await api.setSmartHomeToken(String(p.token));
      else if (op === 'setBroker') await api.setZigbeeBroker(String(p.url));
      else if (op === 'disconnect')
        await (p.provider === 'yandex' ? api.deleteSmartHomeToken() : api.deleteZigbeeBroker());
      else output = await api.syncSmartHomeDevices(String(p.provider));
      guard();
      const result = await readSmart();
      guard();
      context.client.invalidateQueries({ queryKey: ['smart-home'] });
      return { result: { state: result, output } };
    },
    mcp: async (op, p, current, signal, progress) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readMcp();
        guard();
        return { result };
      }
      // Recheck current server policy before every operation; a theme cannot bypass catalogue restrictions.
      const live = await mcp.getMcpState();
      guard();
      const cleanup =
        ['remove', 'cancel', 'removeLocal', 'getLocalSettings'].includes(op) ||
        (op === 'configureLocal' &&
          (p.patch as any)?.enabled === false &&
          Object.keys(p.patch as object).every((key) => key === 'enabled'));
      if (!live.policy.enabled && !cleanup) throw new Error('mcp_disabled');
      if (op === 'catalog') {
        if (!live.policy.show_catalog) throw new Error('mcp_catalog_disabled');
        const result = live.policy.allow_custom
          ? await mcp.getMcpCatalog(String(p.search ?? ''), String(p.cursor ?? ''), signal)
          : {
              items: live.servers.filter((item) =>
                JSON.stringify([item.name, item.description])
                  .toLowerCase()
                  .includes(String(p.search ?? '').toLowerCase()),
              ),
              next_cursor: null,
            };
        guard();
        return { result };
      }
      if (op === 'importGithub') {
        if (!live.policy.allow_custom) throw new Error('mcp_custom_disabled');
        const result = await mcp.importGithubMcp(
          String(p.url),
          live.policy.show_catalog && p.allowRegistry === true,
          signal,
        );
        guard();
        return { result };
      }
      let output: unknown;
      const phase = (phase: string) => {
        guard();
        progress?.({ phase });
      };
      if (op === 'save') {
        const input = pickSettings<Record<string, unknown>>(p.value, [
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
        ]);
        if (p.id !== undefined) {
          const existing = requireSettingsEntity(live.connections, p.id);
          if (existing.transport === 'stdio') throw new Error('mcp_use_local_operation');
          if (!live.policy.allow_custom && input.url !== undefined && input.url !== existing.url)
            throw new Error('mcp_server_changed');
        } else if (!live.policy.allow_custom) {
          const approved = live.servers.find((row) => row.id === input.server_id);
          if (
            !live.policy.show_catalog ||
            !approved ||
            approved.transport === 'stdio' ||
            input.url !== approved.url
          )
            throw new Error('mcp_server_changed');
          input.url = approved.url;
        }
        const saved = await mcp.saveMcpConnection(input, p.id as number | undefined);
        output = { id: saved.connection.id };
      } else if (op === 'installLocal') {
        let input = p.input as LocalMcpInput;
        if (!live.policy.allow_custom) {
          const approved = live.servers.find((row) => row.id === input.catalog_id);
          if (
            !live.policy.show_catalog ||
            !approved ||
            (!approved.source && !(approved as mcp.CatalogItem).package)
          )
            throw new Error('mcp_custom_disabled');
          input = {
            name: approved.name,
            description: approved.description,
            catalog_id: approved.id,
            source: approved.source,
            package: (approved as mcp.CatalogItem).package,
            values: input.values,
            env: input.env,
            reuse_existing: input.reuse_existing,
          };
        }
        await mcp.installLocalMcp(input, phase);
      } else if (
        [
          'updateLocal',
          'configureLocal',
          'removeLocal',
          'refreshLocal',
          'getLocalSettings',
        ].includes(op)
      ) {
        if (!state) throw new Error('settings_read_required');
        requireSettingsEntity(state.local, p.id);
        const id = String(p.id);
        if (op === 'getLocalSettings') {
          const data = await mcp.getLocalMcpSettings(id);
          guard();
          return {
            result: {
              args: data.args,
              argsEditable: data.args !== undefined,
              fields: data.manifest
                ? packageFields(data.manifest.package).map((field) => {
                    const value = data.manifest!.values[field.key] ?? field.default;
                    return {
                      key: field.key,
                      label: field.label,
                      secret: field.secret,
                      required: field.required,
                      hasValue: !!value,
                      ...(field.secret ? {} : { value, default: field.default }),
                    };
                  })
                : [],
              envNames: Object.keys(data.env),
              mode: data.mode,
              timeout_seconds: data.timeout_seconds,
              config_revision: data.config_revision,
            },
          };
        }
        if (op === 'configureLocal') {
          const input = p.patch as SettingsLocalMcpPatch;
          const patch = pickSettings<Record<string, unknown>>(input, [
            'enabled',
            'mode',
            'timeout_seconds',
            'approval_policy',
            'selected_tools',
            'tool_mode_exceptions',
            'args',
            'name',
            'manifest_values',
          ]);
          if (input.config_revision) patch.expected_revision = input.config_revision;
          if (input.env || input.removeEnv?.length) {
            const data = await mcp.getLocalMcpSettings(id);
            guard();
            if (input.config_revision && input.config_revision !== data.config_revision)
              throw new Error('mcp_configuration_changed');
            const env = { ...data.env, ...input.env };
            for (const name of input.removeEnv ?? []) delete env[name];
            patch.env = env;
            patch.expected_revision = data.config_revision;
          }
          await mcp.configureLocalMcp(id, patch);
        } else if (op === 'updateLocal')
          await mcp.updateLocalMcp(id, phase, p.version as string | undefined);
        else if (op === 'removeLocal') await mcp.removeLocalMcp(id);
        else await mcp.refreshLocalMcp(id);
      } else {
        const item = requireSettingsEntity(live.connections, p.id);
        if (item.transport === 'stdio') throw new Error('mcp_use_local_operation');
        if (op === 'authorize') {
          const result = await mcp.authorizeMcp(item.id);
          guard();
          openSettingsUrl(result.authorization_url);
          return { result: { opened: true } };
        }
        if (op === 'remove') await mcp.deleteMcpConnection(item.id);
        else if (op === 'cancel') await mcp.cancelMcp(item.id);
        else if (op === 'refresh') await mcp.refreshMcpTools(item.id);
        else throw new Error('settings_bad_request');
      }
      guard();
      const result = await readMcp();
      guard();
      return { result: { state: result, output } };
    },
  };
}
