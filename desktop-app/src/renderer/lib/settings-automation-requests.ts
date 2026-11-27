import * as api from './api';
import { RUNBOOK_COMMAND_TOOLS_ENABLED } from './runbook-ui';
import {
  integrationGuard,
  pickSettings,
  requireSettingsEntity,
  type IntegrationContext,
  type IntegrationHandler,
} from './settings-integration-context';
import type {
  SettingsMacro,
  SettingsServer,
  SettingsSshKey,
  SettingsPolicy,
  SettingsRunbook,
} from '../../main/settings-integrations-contract';

export function createAutomationSettingsRequests(
  context: IntegrationContext,
): Record<string, IntegrationHandler> {
  let macros: SettingsMacro[] = [],
    servers: SettingsServer[] = [],
    keys: SettingsSshKey[] = [],
    pcPolicies: SettingsPolicy[] = [],
    serverPolicies: SettingsPolicy[] = [],
    books: SettingsRunbook[] = [];
  const detected = new Map<string, { filename: string; publicKey?: string; privateKey?: string }>();
  const macroFields = [
    'id',
    'title',
    'description',
    'commands',
    'enabled',
    'pinned',
    'return_output',
  ];
  const serverFields = [
    'id',
    'name',
    'host',
    'port',
    'username',
    'default_ssh_key_id',
    'use_ssh_key_for_login',
    'auto_approve_all',
    'has_password',
    'has_sudo_password',
    'created_at',
    'updated_at',
  ];
  const keyFields = ['id', 'name', 'public_key', 'has_private_key', 'created_at', 'updated_at'];
  const bookFields = [
    'id',
    'title',
    'content',
    'commands',
    'created_at',
    'updated_at',
    'author_name',
  ];
  const rest = <T>(path: string, signal: AbortSignal, method?: string, body?: unknown) =>
    api.apiFetch<T>(path, {
      signal,
      ...(method ? { method } : {}),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const readKeys = async (signal: AbortSignal) => {
    const data = await rest<{ keys: unknown[] }>('/api/v1/devops/ssh-keys', signal);
    keys = data.keys.map((key) => pickSettings<SettingsSshKey>(key, keyFields));
    return { items: keys, canScanLocal: typeof window.electronAPI?.readSshKeys === 'function' };
  };
  const readServers = async (signal: AbortSignal) => {
    const [data] = await Promise.all([
      rest<{ servers: unknown[] }>('/api/v1/devops/servers', signal),
      readKeys(signal),
    ]);
    servers = data.servers.map((row) => pickSettings<SettingsServer>(row, serverFields));
    return { items: servers, keys, commandToolsEnabled: RUNBOOK_COMMAND_TOOLS_ENABLED };
  };
  const readMacros = async (signal: AbortSignal) => {
    const data = await rest<{ macros: unknown[] }>('/api/v1/macros', signal);
    macros = data.macros.map((row) => pickSettings<SettingsMacro>(row, macroFields));
    return { items: macros, canExecute: typeof window.electronAPI?.executeCommands === 'function' };
  };
  const readBooks = async (signal: AbortSignal) => {
    const [personal, publicBooks] = await Promise.all([
      rest<{ runbooks: unknown[] }>('/api/v1/devops/runbooks', signal),
      rest<{ runbooks: unknown[] }>('/api/v1/devops/runbooks/public', signal),
    ]);
    books = [
      ...personal.runbooks.map((row) => ({
        ...pickSettings<Omit<SettingsRunbook, 'scope' | 'canEdit'>>(row, bookFields),
        scope: 'personal' as const,
        canEdit: true,
      })),
      ...publicBooks.runbooks.map((row) => ({
        ...pickSettings<Omit<SettingsRunbook, 'scope' | 'canEdit'>>(row, bookFields),
        scope: 'public' as const,
        canEdit: !!context.isAdmin,
      })),
    ];
    return {
      items: books,
      commandToolsEnabled: RUNBOOK_COMMAND_TOOLS_ENABLED,
      canPublish: !!context.isAdmin,
    };
  };
  const knownBook = (id: unknown, publicBook = false) => {
    const item = books.find(
      (item) => item.id === id && item.scope === (publicBook ? 'public' : 'personal'),
    );
    if (!item) throw new Error('settings_entity_unavailable');
    return item;
  };
  let pcSettings = { fs_scan_enabled: false, file_read_enabled: true, auto_approve_all: false };
  const readPc = async (signal: AbortSignal) => {
    const [settings, data] = await Promise.all([
      rest<typeof pcSettings>('/api/v1/pc-commands/settings', signal),
      rest<{ policies: unknown[] }>('/api/v1/pc-commands/policies', signal),
    ]);
    pcSettings = pickSettings(settings, [
      'fs_scan_enabled',
      'file_read_enabled',
      'auto_approve_all',
    ]);
    pcPolicies = data.policies.map((row) =>
      pickSettings<SettingsPolicy>(row, ['id', 'pattern', 'auto_approve', 'created_at']),
    );
    return { settings: pcSettings, items: pcPolicies };
  };
  return {
    macros: async (op, p, current, signal) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readMacros(signal);
        guard();
        return { result };
      }
      if (op === 'describe')
        return {
          result: await rest('/api/v1/macro/describe', signal, 'POST', {
            commands: p.commands,
            current_title: p.title ?? '',
            current_description: p.description ?? '',
          }),
        };
      if (op === 'save') {
        if (p.id !== undefined) requireSettingsEntity(macros, p.id);
        const value = pickSettings(
          p.value,
          macroFields.filter((k) => k !== 'id'),
        );
        const saved = await rest<{ id?: number }>(
          '/api/v1/macros' + (p.id ? '/' + p.id : ''),
          signal,
          p.id ? 'PUT' : 'POST',
          value,
        );
        guard();
        const id = saved.id ?? Number(p.id);
        const state = await readMacros(signal);
        guard();
        return { result: { state, output: { id } } };
      }
      const macro = requireSettingsEntity(macros, p.id);
      if (op === 'explain')
        return {
          result: await rest('/api/v1/macro/explain', signal, 'POST', { commands: macro.commands }),
        };
      if (op === 'execute') {
        if (!window.electronAPI?.executeCommands) throw new Error('settings_desktop_required');
        const output = await window.electronAPI.executeCommands(macro.commands);
        guard();
        return { result: { output, success: true } };
      }
      if (op !== 'remove') throw new Error('settings_bad_request');
      await rest('/api/v1/macros/' + macro.id, signal, 'DELETE');
      guard();
      const state = await readMacros(signal);
      guard();
      return { result: { state, output: undefined } };
    },
    pc: async (op, p, current, signal) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readPc(signal);
        guard();
        return { result };
      }
      let output: unknown;
      if (
        op === 'save' &&
        (p.value as any).auto_approve_all &&
        !pcSettings.auto_approve_all &&
        p.confirmed !== true
      )
        throw new Error('settings_confirmation_required');
      if (op === 'save')
        await rest(
          '/api/v1/pc-commands/settings',
          signal,
          'PUT',
          pickSettings(p.value, ['fs_scan_enabled', 'file_read_enabled', 'auto_approve_all']),
        );
      else if (op === 'createPolicy') {
        if (pcSettings.auto_approve_all) throw new Error('settings_policy_unavailable');
        let pattern = String(p.pattern).trim();
        if (p.exact) pattern = '^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
        new RegExp(pattern);
        output = await rest('/api/v1/pc-commands/policies', signal, 'POST', { pattern });
      } else {
        requireSettingsEntity(pcPolicies, p.id);
        await rest('/api/v1/pc-commands/policies/' + p.id, signal, 'DELETE');
      }
      guard();
      const state = await readPc(signal);
      guard();
      return { result: { state, output } };
    },
    servers: async (op, p, current, signal) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readServers(signal);
        guard();
        return { result };
      }
      let output: unknown;
      if (op === 'save') {
        const previous = p.id === undefined ? undefined : requireSettingsEntity(servers, p.id);
        if (
          (p.value as any).auto_approve_all &&
          !previous?.auto_approve_all &&
          p.confirmed !== true
        )
          throw new Error('settings_confirmation_required');
        const keyId = (p.value as any).default_ssh_key_id;
        if (keyId !== null) requireSettingsEntity(keys, keyId);
        if ((p.value as any).use_ssh_key_for_login && keyId === null)
          throw new Error('settings_ssh_key_required');
        const body = pickSettings(p.value, [
          'name',
          'host',
          'port',
          'username',
          'default_ssh_key_id',
          'use_ssh_key_for_login',
          'auto_approve_all',
          'password',
          'sudo_password',
        ]);
        const saved = await rest<{ id?: number }>(
          '/api/v1/devops/servers' + (p.id ? '/' + p.id : ''),
          signal,
          p.id ? 'PUT' : 'POST',
          body,
        );
        output = { id: saved.id ?? Number(p.id) };
      } else if (op === 'removePolicy') {
        requireSettingsEntity(serverPolicies, p.id);
        await rest('/api/v1/devops/policies/' + p.id, signal, 'DELETE');
      } else {
        requireSettingsEntity(servers, p.id);
        const url = '/api/v1/devops/servers/' + p.id;
        if (op === 'test') {
          const result = await rest(url + '/test', signal, 'POST');
          guard();
          return { result };
        }
        if (op === 'listPolicies') {
          const data = await rest<{ policies: unknown[] }>(url + '/policies', signal);
          guard();
          serverPolicies = data.policies.map((row) =>
            pickSettings<SettingsPolicy>(row, [
              'id',
              'server_id',
              'pattern',
              'auto_approve',
              'created_at',
            ]),
          );
          return { result: { policies: serverPolicies } };
        }
        if (op === 'attachRunbook') {
          if (!RUNBOOK_COMMAND_TOOLS_ENABLED) throw new Error('settings_feature_disabled');
          await readBooks(signal);
          guard();
          knownBook(p.runbookId);
          await rest(url + '/attach-runbook', signal, 'POST', { runbook_id: p.runbookId });
        } else if (op === 'remove') await rest(url, signal, 'DELETE');
        else throw new Error('settings_bad_request');
      }
      guard();
      const state = await readServers(signal);
      guard();
      return { result: { state, output } };
    },
    sshkeys: async (op, p, current, signal) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readKeys(signal);
        guard();
        return { result };
      }
      if (op === 'scanLocal') {
        if (!window.electronAPI?.readSshKeys) throw new Error('settings_desktop_required');
        const scanned = await window.electronAPI.readSshKeys();
        guard();
        detected.clear();
        return {
          result: {
            keys: scanned.map((key) => {
              const id = crypto.randomUUID();
              detected.set(id, key);
              return {
                id,
                name: key.filename,
                publicKey: key.publicKey ?? '',
                hasPrivateKey: !!key.privateKey,
              };
            }),
          },
        };
      }
      if (op === 'copyPublicKey') {
        const key = requireSettingsEntity(keys, p.id);
        await window.electronAPI.writeClipboardText(key.public_key);
        guard();
        return { result: { copied: true } };
      }
      let output: unknown;
      if (op === 'remove') {
        requireSettingsEntity(keys, p.id);
        await rest('/api/v1/devops/ssh-keys/' + p.id, signal, 'DELETE');
      } else {
        let value: unknown;
        if (op === 'importLocal') {
          const found = detected.get(String(p.id));
          if (!found) throw new Error('settings_entity_unavailable');
          value = {
            name: found.filename,
            public_key: found.publicKey ?? '',
            private_key: found.privateKey,
          };
        } else if (op === 'save')
          value = pickSettings(p.value, ['name', 'public_key', 'private_key']);
        else throw new Error('settings_bad_request');
        output = await rest('/api/v1/devops/ssh-keys', signal, 'POST', value);
      }
      guard();
      const state = await readKeys(signal);
      guard();
      return { result: { state, output } };
    },
    runbooks: async (op, p, current, signal) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readBooks(signal);
        guard();
        return { result };
      }
      if (op === 'extractCommands') {
        if (!RUNBOOK_COMMAND_TOOLS_ENABLED) throw new Error('settings_feature_disabled');
        const result = await rest('/api/v1/devops/runbooks/extract-commands', signal, 'POST', {
          content: p.content,
        });
        guard();
        return { result };
      }
      const url = '/api/v1/devops/runbooks' + (p.public ? '/public' : '');
      let output: unknown;
      if (op === 'save') {
        if (p.id !== undefined && !knownBook(p.id, p.public === true).canEdit)
          throw new Error('settings_admin_required');
        if (p.public && !context.isAdmin) throw new Error('settings_admin_required');
        output = await rest(
          url + (p.id ? '/' + p.id : ''),
          signal,
          p.id ? 'PUT' : 'POST',
          pickSettings(
            p.value,
            RUNBOOK_COMMAND_TOOLS_ENABLED ? ['title', 'content', 'commands'] : ['title', 'content'],
          ),
        );
        if (p.id) output = { id: p.id };
      } else if (op === 'publish') {
        if (!context.isAdmin) throw new Error('settings_admin_required');
        const book = knownBook(p.id);
        output = await rest(
          '/api/v1/devops/runbooks/public',
          signal,
          'POST',
          pickSettings(book, ['title', 'content', 'commands']),
        );
      } else if (op === 'copy') {
        knownBook(p.id, true);
        output = await rest('/api/v1/devops/runbooks/public/' + p.id + '/save', signal, 'POST');
      } else if (op === 'reviewCommands') {
        if (!RUNBOOK_COMMAND_TOOLS_ENABLED) throw new Error('settings_feature_disabled');
        const book = knownBook(p.id, p.public === true);
        const result = await rest('/api/v1/devops/runbooks/review-commands', signal, 'POST', {
          commands: book.commands,
        });
        guard();
        return { result };
      } else {
        if (!knownBook(p.id, p.public === true).canEdit) throw new Error('settings_admin_required');
        await rest(url + '/' + p.id, signal, 'DELETE');
      }
      guard();
      const state = await readBooks(signal);
      guard();
      return { result: { state, output } };
    },
  };
}
