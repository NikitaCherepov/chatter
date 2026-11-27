import type { QueryClient } from '@tanstack/react-query';
import type { ThemeSettingsSectionAdapter } from './theme-settings-controller';
import type {
  SettingsChatConfiguration,
  SettingsChatMemory,
} from '../../interactive/settings-contract';
import * as api from './api';
import { CHAT_PREFERENCE_KEYS } from '../../main/settings-request-types';

const publicMemory = (settings: SettingsChatMemory): SettingsChatMemory => ({
  ...(Object.fromEntries(
    CHAT_PREFERENCE_KEYS.map((key) => [key, settings[key]]),
  ) as unknown as SettingsChatMemory),
  general_space_id: settings.general_space_id,
  chat_space_id: settings.chat_space_id,
  ...(settings.effective
    ? {
        effective: {
          automaticMemory: settings.effective.automaticMemory,
          resultLimit: settings.effective.resultLimit,
          inheritedResultLimit: settings.effective.inheritedResultLimit,
          inheritedAutomaticMemory: settings.effective.inheritedAutomaticMemory,
        },
      }
    : {}),
});

/** The native per-chat endpoints stay authoritative; never patch global account settings. */
export function createChatSettingsRequests(context: {
  client: QueryClient;
  base: string;
  userId: number | undefined;
  current: () => boolean;
}): NonNullable<ThemeSettingsSectionAdapter['request']> {
  const known = new Map<number, SettingsChatConfiguration>();
  return async (operation, params, current, signal) => {
    const guard = () => {
      if (!context.current() || !current() || context.userId == null)
        throw new Error('settings_scope_changed');
    };
    guard();
    const chatId = Number(params.chatId),
      url = `/api/v1/chats/${chatId}`;
    const cachePrompt = (value: { settings: SettingsChatConfiguration['prompt'] }) =>
      context.client.setQueryData(['chat-prompt', context.base, context.userId, chatId], value);
    if (operation === 'getChatSettings') {
      const [memory, prompt, prompts, personas] = await Promise.all([
        api.apiFetch<{ settings: SettingsChatMemory }>(url + '/memory-settings', { signal }),
        api.apiFetch<{ settings: SettingsChatConfiguration['prompt'] }>(url + '/prompt-settings', {
          signal,
        }),
        api.apiFetch<api.PromptsResponse>('/api/v1/prompts', { signal }),
        api.apiFetch<{
          personas: Array<{
            id: number;
            name: string;
            description: string;
            is_primary: number;
            is_default: number;
            image_url: string | null;
          }>;
        }>('/api/v1/memory/personas', { signal }),
      ]);
      guard();
      cachePrompt(prompt);
      const result: SettingsChatConfiguration = {
        chatId,
        settings: publicMemory(memory.settings),
        prompt: prompt.settings,
        prompts: [
          ...prompts.prompts.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            imageUrl: null,
          })),
          ...prompts.custom_prompts.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            imageUrl: p.image_url ?? null,
          })),
        ],
        personas: personas.personas.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          primary: p.is_primary === 1,
          active: p.is_default === 1,
          imageUrl: p.image_url ?? null,
        })),
      };
      known.set(chatId, result);
      return { result };
    }
    const previous = known.get(chatId);
    if (!previous) throw new Error('settings_read_required');
    if (operation === 'saveChatPrompt') {
      if (previous.prompt.room_enabled) throw new Error('room_prompt_managed_by_agents');
      const result = await api.apiFetch<{ settings: SettingsChatConfiguration['prompt'] }>(
        url + '/prompt-settings',
        { method: 'PATCH', body: JSON.stringify({ prompt_id: params.promptId }), signal },
      );
      if (context.current()) cachePrompt(result);
      guard();
      known.set(chatId, { ...previous, prompt: result.settings });
      return { result };
    }
    if (operation !== 'saveChatSettings') throw new Error('settings_bad_request');
    const submitted = params.settings as SettingsChatMemory;
    const patch = Object.fromEntries(
      CHAT_PREFERENCE_KEYS.filter((key) => submitted[key] !== previous.settings[key]).map((key) => [
        key,
        submitted[key],
      ]),
    );
    if (!Object.keys(patch).length) return { result: { settings: previous.settings } };
    const response = await api.apiFetch<{ settings: SettingsChatMemory }>(
      url + '/memory-settings',
      { method: 'PATCH', body: JSON.stringify(patch), signal },
    );
    const result = { settings: publicMemory(response.settings) };
    if (context.current()) {
      await context.client.invalidateQueries({
        queryKey: ['memory', context.base, context.userId],
      });
      if (context.current())
        window.dispatchEvent(
          new CustomEvent('chatter:chat-persona-changed', { detail: { chatId } }),
        );
    }
    guard();
    known.set(chatId, { ...previous, settings: result.settings });
    return { result };
  };
}
