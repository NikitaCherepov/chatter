import * as api from './api';
import { getAutoConfirmation, saveAutoConfirmation } from './auto-confirmation-service';
import { parseChatLayoutProfile, parseChatLayoutSettings } from './chat-layout-schema';
import { SETTINGS_RESTRICTION_KEYS } from '../../main/settings-integrations-contract';
import type {
  SettingsModelsState,
  SettingsRestrictionsState,
  SettingsApprovalChange,
} from '../../main/settings-integrations-contract';
import {
  integrationGuard,
  openSettingsUrl,
  type IntegrationContext,
  type IntegrationHandler,
} from './settings-integration-context';

export function createCoreSettingsRequests(
  context: IntegrationContext,
): Record<string, IntegrationHandler> {
  const cache = (key: unknown[], value: unknown) => {
    if (context.current()) context.client.setQueryData(key, value);
  };
  const refreshAccount = async () => {
    if (!context.current()) return;
    const user = await api.fetchMe();
    if (context.current() && user.id === context.userId) context.accountChanged?.(user);
  };
  let models: SettingsModelsState = { items: [] };
  const readModels = async (signal?: AbortSignal) => {
    const [catalog, settings] = await Promise.all([api.getModels(), api.getModelSettings()]);
    signal?.throwIfAborted();
    models = {
      items: catalog.models.map((m) => ({
        id: m.id,
        name: m.name,
        settings: settings.model_settings[m.id] ?? {},
        supportedParameters: m.supported_params ?? [],
      })),
    };
    cache(['settings', context.base, context.userId, 'modelSettings'], settings);
    return models;
  };
  const about = () => ({
    version: window.electronAPI?.appVersion ?? '',
    canCheckUpdates: typeof window.electronAPI?.updateCheck === 'function',
    links: [
      { id: 'github', title: 'GitHub', url: 'https://github.com/NikitaCherepov' },
      {
        id: 'license',
        title: 'License',
        url: 'https://github.com/NikitaCherepov/chatter/blob/main/LICENSE',
      },
      { id: 'website', title: 'Website', url: 'https://ncherepov.ru' },
      { id: 'support', title: 'Support', url: 'https://boosty.to/hoursen' },
    ],
  });
  const layoutKey = ['chat-layout', context.base, context.userId ?? null];
  return {
    models: async (op, p, current, signal) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') {
        const result = await readModels(signal);
        guard();
        return { result };
      }
      if (!models.items.some((item) => item.id === p.id))
        throw new Error('settings_entity_unavailable');
      if (op === 'save') await api.setModelSettings(String(p.id), p.value as api.ModelSettings);
      else if (op === 'reset') await api.deleteModelSettings(String(p.id));
      else throw new Error('settings_bad_request');
      guard();
      return { result: { state: await readModels(signal), output: undefined } };
    },
    restrictions: async (op, p, current, signal) => {
      const guard = integrationGuard(context, current);
      guard();
      const response =
        op === 'getState'
          ? await api.getFeatureFlags()
          : await api.setFeatureFlags(p.value as Partial<api.FeatureFlags>);
      guard();
      const flags = Object.fromEntries(
        SETTINGS_RESTRICTION_KEYS.map((key) => [key, response.flags[key] === true]),
      ) as SettingsRestrictionsState['flags'];
      cache(['feature-flags', context.base, context.userId], { flags });
      const state = { flags };
      return { result: op === 'getState' ? state : { state, output: undefined } };
    },
    autoConfirmation: async (op, p, current) => {
      const guard = integrationGuard(context, current);
      guard();
      let state;
      if (op === 'getState') state = await getAutoConfirmation();
      else if (op === 'reset')
        state = await saveAutoConfirmation({ revision: Number(p.revision), resetOverrides: true });
      else {
        const value = p.value as SettingsApprovalChange;
        state = await saveAutoConfirmation({ revision: Number(p.revision), ...value });
      }
      guard();
      cache(['auto-confirmation', context.base, context.userId], state);
      return { result: op === 'getState' ? state : { state, output: undefined } };
    },
    connections: async (op, p, current) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'unlink') {
        const response = await api.unlinkTelegram(p.dataOwner as api.UnlinkDataOwner);
        const user = response.user;
        return {
          result: { unlinked: true, reauthenticationRequired: !context.accountChanged },
          afterReply: () => {
            if (context.current())
              context.accountChanged ? context.accountChanged(user) : context.reauthenticate();
          },
        };
      }
      let code: Awaited<ReturnType<typeof api.generateLinkCodeApi>> | undefined;
      if (op === 'generateCode') {
        code = await api.generateLinkCodeApi();
        guard();
      }
      const link = await api.getLinkStatus();
      guard();
      const state = {
        linked: link.linked,
        tgUsername: link.tg_username ?? null,
        canUnlink: link.can_unlink !== false,
        ...(code
          ? { code: code.code, expiresIn: code.expires_in }
          : link.pending_code
            ? { code: link.pending_code, expiresIn: link.expires_in }
            : {}),
      };
      return { result: op === 'getState' ? state : { state, output: undefined } };
    },
    chatLayout: async (op, p, current, signal) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'preview' || op === 'cancelPreview') {
        if (!context.layoutPreview) throw new Error('settings_preview_unavailable');
        const profile = op === 'preview' ? parseChatLayoutProfile(p.profile) : undefined;
        context.layoutPreview(profile);
        return { result: { previewing: op === 'preview' } };
      }
      const command =
        op === 'save'
          ? { action: 'save', profile: parseChatLayoutProfile(p.profile), apply: p.apply }
          : op === 'activate'
            ? { action: 'activate', id: p.id, revision: p.revision }
            : op === 'remove'
              ? { action: 'delete', id: p.id, revision: p.revision }
              : undefined;
      const response = await api.apiFetch<{ layout: unknown }>(
        '/api/v1/user/chat-layout',
        command ? { method: 'POST', body: JSON.stringify(command), signal } : { signal },
      );
      guard();
      const state = parseChatLayoutSettings(response.layout);
      cache(layoutKey, state);
      if (command) {
        await refreshAccount();
        guard();
        if ((op === 'save' && p.apply) || op === 'activate') context.layoutPreview?.();
      }
      return { result: op === 'getState' ? state : { state, output: undefined } };
    },
    about: async (op, p, current) => {
      integrationGuard(context, current)();
      if (op === 'getState') return { result: about() };
      if (op === 'checkUpdates') {
        if (!window.electronAPI?.updateCheck) return { result: { disabled: true } };
        const result = await window.electronAPI.updateCheck();
        integrationGuard(context, current)();
        return { result };
      }
      const link = about().links.find((link) => link.id === p.id);
      if (!link) throw new Error('settings_entity_unavailable');
      openSettingsUrl(link.url);
      return { result: { opened: true } };
    },
    billing: async (_op, _p, current) => {
      integrationGuard(context, current)();
      return { result: { available: false, messageKey: 'common.inDevelopment' } };
    },
    admin: async (op, p, current) => {
      const guard = integrationGuard(context, current);
      guard();
      if (!context.isAdmin) throw new Error('settings_admin_required');
      if (op === 'getState') {
        const data = await api.apiFetch<{
          connections: { id: number; name: string; email: string }[];
        }>('/api/v1/admin/chatgpt/connections');
        guard();
        return {
          result: {
            items: data.connections.map(({ id, name, email }) => ({ id, name, email })),
            canAuthorize: typeof window.electronAPI?.connectChatGpt === 'function',
          },
        };
      }
      if (!window.electronAPI?.connectChatGpt) throw new Error('settings_desktop_required');
      const connection = api.loadServerConnection(),
        tokens = api.loadTokens();
      if (!connection || !tokens) throw new Error('settings_auth_required');
      if (p.id !== undefined) {
        const data = await api.apiFetch<{ connections: { id: number }[] }>(
          '/api/v1/admin/chatgpt/connections',
        );
        guard();
        if (!data.connections.some((item) => item.id === p.id))
          throw new Error('settings_entity_unavailable');
      }
      await window.electronAPI.connectChatGpt({
        apiBase: context.base,
        accessToken: tokens.access_token,
        serverKey: connection.key,
        connectionId: p.id as number | undefined,
      });
      guard();
      return { result: { connected: true } };
    },
  };
}
