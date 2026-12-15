import * as React from 'react';
import { useSettingsTask, useSettingsSection } from './settings-sdk';
import type {
  SettingsChatRoom,
  SettingsRoomPatch,
  SettingsRoomAgentPatch,
  SettingsRoomInvite,
  SettingsRoomInviteInfo,
} from './settings-contract';
import { useChatterState } from './chatter-state';
import { useSettingsApi, useSettingsQuery, useSettingsForm } from './settings-sdk';
import { CHAT_PREFERENCE_KEYS, validChatPreferences } from '../main/settings-request-types';
import type { SettingsChatPreferences } from './settings-contract';
export type {
  SettingsChatPreferences,
  SettingsChatConfiguration,
  SettingsChatMemory,
  SettingsChatRoom,
  SettingsRoomAgent,
  SettingsRoomPatch,
  SettingsRoomAgentPatch,
  SettingsRoomInvite,
  SettingsRoomInviteInfo,
} from './settings-contract';

/** Shared per-chat drafts; no modal, automatic save or global prompt/persona changes. */
export function useChatSettings(chatId?: number | null) {
  const state = useChatterState({ select: s => ({ conversation: s.conversation }) }),
    id = chatId === undefined ? (state?.conversation?.chatId ?? null) : chatId;
  const api = useSettingsApi('memory');
  const resource = useSettingsQuery(
    'memory',
    'chat-settings:' + id,
    () => api.getChatSettings({ chatId: id! }),
    id !== null,
  );
  const config = resource.data?.chatId === id ? resource.data : undefined;
  const memory = useSettingsForm<SettingsChatPreferences>(
    'memory',
    'chat-preferences:' + id,
    config
      ? (Object.fromEntries(
          CHAT_PREFERENCE_KEYS.map((key) => [key, config.settings[key]]),
        ) as SettingsChatPreferences)
      : undefined,
    async (settings) => {
      const result = await api.saveChatSettings({ chatId: id!, settings });
      resource.receive({ ...resource.data!, settings: result.settings });
      return Object.fromEntries(
        CHAT_PREFERENCE_KEYS.map((key) => [key, result.settings[key]]),
      ) as SettingsChatPreferences;
    },
    (settings) => (validChatPreferences(settings) ? {} : { memory_mode: 'settings_invalid' }),
  );
  const prompt = useSettingsForm(
    'memory',
    'chat-prompt:' + id,
    config ? { promptId: config.prompt.prompt_id } : undefined,
    async (draft) => {
      if (config?.prompt.room_enabled) throw new Error('room_prompt_managed_by_agents');
      const result = await api.saveChatPrompt({ chatId: id!, promptId: draft.promptId });
      resource.receive({ ...resource.data!, prompt: result.settings });
      return { promptId: result.settings.prompt_id };
    },
    (draft) =>
      draft.promptId === null || (Number.isSafeInteger(draft.promptId) && draft.promptId !== 0)
        ? {}
        : { promptId: 'bad_prompt_id' },
  );
  return {
    chatId: id,
    ready: !!config,
    loading: id !== null && resource.loading,
    error: resource.error ?? memory.error ?? prompt.error,
    config,
    prompts: config?.prompts ?? [],
    personas: config?.personas ?? [],
    memory: {
      ...memory,
      bind: (key: keyof SettingsChatPreferences) => {
        const binding = memory.bind(key);
        if (key !== 'memory_result_limit' && key !== 'persona_override_id') return binding;
        return {
          ...binding,
          value: memory.draft?.[key] ?? '',
          onChange: (event: { currentTarget: { value: string } }) =>
            memory.set(
              key,
              event.currentTarget.value === '' ? null : Number(event.currentTarget.value),
            ),
        };
      },
    },
    prompt: {
      ...prompt,
      readOnly: config?.prompt.room_enabled ?? true,
      canSave: prompt.canSave && !config?.prompt.room_enabled,
      bind: (_key: 'promptId') => ({
        value: prompt.draft?.promptId ?? '',
        disabled: prompt.busy || !config || config.prompt.room_enabled,
        onChange: (event: { currentTarget: { value: string } }) =>
          prompt.set(
            'promptId',
            event.currentTarget.value === '' ? null : Number(event.currentTarget.value),
          ),
      }),
    },
    reload: resource.reload,
  };
}

/** Native shared rooms, participants and turns; theme-authored markup only. */
export function useChatRoom(chatId?: number | null) {
  const state = useChatterState({ select: s => ({ conversation: s.conversation, room: s.room, scopeId: s.scopeId }) }),
    id = chatId === undefined ? (state?.conversation?.chatId ?? null) : chatId;
  const api = useSettingsApi('memory');
  const resource = useSettingsQuery(
    'memory',
    'chat-room:' + id,
    () => api.getChatRoom({ chatId: id! }),
    id !== null,
  );
  const task = useSettingsTask<{ chatId: number; room: SettingsChatRoom }>(
    'memory',
    'chat-room-write:' + id,
  );
  const runTask = useSettingsTask<{ ok: boolean; chatId?: number }>(
    'memory',
    'chat-room-run:' + id,
  );
  const live = React.useRef({ id, scope: state?.scopeId });
  live.current = { id, scope: state?.scopeId };
  const scope = state?.scopeId;
  const current = () => id !== null && live.current.id === id && live.current.scope === scope;
  const native = state?.conversation?.chatId === id ? state.room : undefined;
  const nativeKey = JSON.stringify(native);
  React.useEffect(() => {
    if (native && native.chatId === id) resource.receive({ chatId: id!, room: native });
  }, [id, nativeKey]);
  const room = resource.data?.chatId === id ? resource.data.room : undefined;
  const mutate = (
    operation: string,
    request: () => Promise<{ chatId: number; room: SettingsChatRoom }>,
    requiresReady = false,
  ) =>
    task.run(operation, async () => {
      if (!current()) throw Error('settings_scope_changed');
      if (requiresReady && !room) throw Error('settings_read_required');
      if (!room) await api.getChatRoom({ chatId: id! });
      if (!current()) throw Error('settings_scope_changed');
      const result = await request();
      if (!current()) throw Error('settings_scope_changed');
      resource.receive(result);
      return result;
    });
  return {
    chatId: id,
    ready: !!room,
    loading: id !== null && resource.loading,
    busy: task.busy || runTask.busy,
    error: task.error ?? runTask.error ?? resource.error,
    room,
    agents: room?.agents ?? [],
    members: room?.members ?? [],
    reload: resource.reload,
    clearError: () => {
      task.clearError();
      runTask.clearError();
      resource.clearError();
    },
    create: () => mutate('create', () => api.createChatRoom({ chatId: id! })),
    add: (promptId: number, name?: string) =>
      mutate('add', () => api.addRoomAgent({ chatId: id!, promptId, ...(name ? { name } : {}) })),
    update: (agentId: number, fields: SettingsRoomAgentPatch) =>
      mutate('update', () => api.updateRoomAgent({ chatId: id!, agentId, fields })),
    remove: (agentId: number, confirmed: true) =>
      mutate('remove', () => api.removeRoomAgent({ chatId: id!, agentId, confirmed }), true),
    canManage: room?.canManage ?? false,
    canLeave: room?.canLeave ?? false,
    canDestroy: !!room?.enabled && room.canManage && room.agents.length === 0,
    removeMember: (userId: number, confirmed: true) =>
      mutate('remove-member', () => api.removeRoomMember({ chatId: id!, userId, confirmed }), true),
    reorderAgents: (ids: number[]) =>
      mutate('order-agents', () => api.orderRoomAgents({ chatId: id!, ids }), true),
    reorderMembers: (ids: number[]) =>
      mutate('order-members', () => api.orderRoomMembers({ chatId: id!, ids }), true),
    destroy: (confirmed: true) =>
      mutate('delete', () => api.deleteChatRoom({ chatId: id!, confirmed }), true),
    leave: (confirmed: true) =>
      runTask.run('leave', async () => {
        if (!current()) throw Error('settings_scope_changed');
        if (!room) throw Error('settings_read_required');
        const result = await api.leaveChatRoom({ chatId: id!, confirmed });
        if (current()) resource.clear();
        return result;
      }),
    configure: (settings: SettingsRoomPatch) =>
      mutate('configure', () => api.configureChatRoom({ chatId: id!, settings })),
    run: (agentIds: number[]) =>
      runTask.run('run', async () => {
        if (!current() || !room) throw Error('settings_read_required');
        const result = await api.runRoomAgents({ chatId: id!, agentIds });
        if (!current()) throw Error('settings_scope_changed');
        return result;
      }),
  };
}

/** Invitation tokens are private administrator data, loaded only by consumers of this hook. */
export function useRoomInvites(chatId?: number | null) {
  const room = useChatRoom(chatId),
    api = useSettingsApi('memory');
  const id = room.chatId;
  const resource = useSettingsQuery(
    'memory',
    'room-invites:' + id,
    () => api.listRoomInvites({ chatId: id! }),
    id !== null && room.canManage,
  );
  const task = useSettingsTask<{
    chatId: number;
    invites: SettingsRoomInvite[];
    invite?: SettingsRoomInvite;
  }>('memory', 'room-invites-write:' + id);
  const state = useChatterState({ select: s => ({ scopeId: s.scopeId }) }),
    scope = state?.scopeId;
  const live = React.useRef({ id, scope });
  live.current = { id, scope };
  const current = () => live.current.id === id && live.current.scope === scope;
  const write = (
    operation: string,
    request: () => Promise<{
      chatId: number;
      invites: SettingsRoomInvite[];
      invite?: SettingsRoomInvite;
    }>,
  ) =>
    task.run(operation, async () => {
      if (!current()) throw Error('settings_scope_changed');
      if (id === null || !room.ready || !room.canManage) throw Error('settings_entity_unavailable');
      const result = await request();
      if (!current()) throw Error('settings_scope_changed');
      resource.receive(result);
      return result;
    });
  return {
    chatId: id,
    ready: room.canManage && !!resource.data,
    canManage: room.canManage,
    items: room.canManage && resource.data?.chatId === id ? resource.data.invites : [],
    loading: room.loading || resource.loading,
    busy: task.busy,
    error: task.error ?? resource.error ?? room.error,
    reload: () =>
      room.canManage
        ? resource.reload()
        : Promise.resolve({ ok: false as const, error: 'settings_entity_unavailable' }),
    create: () => write('create', () => api.createRoomInvite({ chatId: id! })),
    revoke: (token: string, confirmed: true) =>
      write('revoke', () => api.revokeRoomInvite({ chatId: id!, token, confirmed })),
    clearError: () => {
      task.clearError();
      resource.clearError();
      room.clearError();
    },
  };
}
/** Inspect an invite first, then join with a fresh explicit action; no server switching. */
export function useRoomInvitation() {
  const session = useSettingsSection('memory');
  const api = useSettingsApi('memory'),
    state = useChatterState({ select: s => ({ scopeId: s.scopeId }) }),
    scope = state?.scopeId;
  const live = React.useRef(scope);
  live.current = scope;
  const inspect = useSettingsTask<SettingsRoomInviteInfo>('memory', 'room-invitation-info');
  const join = useSettingsTask<{ chatId: number; room: SettingsChatRoom }>(
    'memory',
    'room-invitation-join',
  );
  const guard = () => {
    if (!scope || live.current !== scope) throw Error('settings_scope_changed');
  };
  return {
    ready: session.ready && !session.loading,
    loading: session.loading,
    info: inspect.data,
    busy: inspect.busy || join.busy,
    error: join.error ?? inspect.error,
    inspect: (invite: string) =>
      inspect.run('inspect', () => {
        guard();
        return api.getRoomInviteInfo({ invite });
      }),
    join: (invite: string, confirmed: true, open = true) =>
      join.run('join', () => {
        guard();
        return api.joinRoomInvite({ invite, confirmed, open });
      }),
    clear: () => {
      inspect.clear();
      join.clear();
    },
    clearError: () => {
      inspect.clearError();
      join.clearError();
    },
  };
}
