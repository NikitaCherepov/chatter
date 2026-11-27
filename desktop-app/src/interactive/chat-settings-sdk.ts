import { useChatterState } from './chatter-state';
import { useSettingsApi, useSettingsQuery, useSettingsForm } from './settings-sdk';
import { CHAT_PREFERENCE_KEYS, validChatPreferences } from '../main/settings-request-types';
import type { SettingsChatPreferences } from './settings-contract';
export type {
  SettingsChatPreferences,
  SettingsChatConfiguration,
  SettingsChatMemory,
} from './settings-contract';

/** Shared per-chat drafts; no modal, automatic save or global prompt/persona changes. */
export function useChatSettings(chatId?: number | null) {
  const state = useChatterState(),
    id = chatId === undefined ? (state?.activeChatId ?? null) : chatId;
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
