import type { AppearanceContext, AppearanceShellState } from '../../main/appearance-shell-types';
import type { AuthResponse, ChatContextTokens, ChatMember, Message } from './api';
import { appearanceContextSummary } from './appearance-context';
import { appearanceMessageActions, canEditChatMessage } from './appearance-message-actions';
import { appearanceMessageContent } from './appearance-message-content';
import { appearanceMessageInfo } from './appearance-message-info';

type MessageOptions = {
  user: Pick<AuthResponse['user'], 'id' | 'name' | 'telegram_linked'> | null;
  members: ChatMember[];
  streamingMsgId: number | null;
  sending: boolean;
  forking: boolean;
  switchingVariant: boolean;
  canFork: boolean;
  canRegenerateMessage: (message: Message) => boolean;
  serverSpeech: boolean;
  playingMessageId: number | null;
  toolLabel: (name: string) => string;
};

/** Keep native data private. Themes and widgets receive only public fields and available actions. */
export function projectShellMessages(
  messages: Message[],
  options: MessageOptions,
): AppearanceShellState['messages'] {
  const { user, members, sending, streamingMsgId, toolLabel } = options;
  return messages.map((message) => {
    const canEdit = canEditChatMessage(message, user?.id);
    return {
      id: message.id,
      role: message.role,
      createdAt: message.created_at,
      agentId: message.agent_id ?? null,
      agentName: message.prompt_name ?? null,
      authorId: message.role === 'user' ? (message.user_id ?? null) : null,
      authorName:
        message.role === 'user'
          ? (members.find((member) => member.user_id === message.user_id)?.name ??
            (message.user_id === user?.id ? user?.name : null) ??
            null)
          : null,
      isOwn: message.role === 'user' && (!message.user_id || message.user_id === user?.id),
      timelineIndex: message.timeline_index ?? null,
      archived: Boolean(message.archived),
      info: appearanceMessageInfo(message),
      ...appearanceMessageContent(message, sending && message.id === streamingMsgId, toolLabel),
      variantIndex: message.variant_index ?? 0,
      variantCount: message.variant_count ?? 1,
      ...(canEdit && !message.questionnaire_response ? { editableContent: message.content } : {}),
      actions: appearanceMessageActions(message, {
        sending,
        forking: options.forking,
        switchingVariant: options.switchingVariant,
        canEdit,
        canRegenerate: options.canRegenerateMessage(message),
        canRegenerateSpeech:
          options.serverSpeech &&
          Boolean(message.audio?.url) &&
          options.playingMessageId !== message.id,
        canFork: options.canFork,
        canTelegram: Boolean(user?.telegram_linked),
      }),
    };
  });
}

export function projectShellContext(
  tokens: ChatContextTokens | null,
  contextLimit: number | null,
  showTokens: boolean,
  workspaceContent: boolean,
  summaryTitle: string,
): AppearanceContext {
  return {
    showTokens,
    limit: contextLimit,
    tokens: tokens?.current_context_tokens ?? null,
    source: tokens?.context_source ?? null,
    measurementStale: tokens?.context_measurement_stale ?? false,
    summary: workspaceContent
      ? appearanceContextSummary(tokens?.context_summary, summaryTitle)
      : null,
    cachePercent:
      tokens && tokens.latest_prompt_tokens > 0 && tokens.latest_cache_usage_reported !== false
        ? Math.max(
            0,
            Math.min(
              100,
              Math.round((tokens.latest_cache_hit_tokens / tokens.latest_prompt_tokens) * 100),
            ),
          )
        : null,
    messagesTokens: tokens?.messages_tokens ?? null,
    reasoningTokens: tokens?.reasoning_tokens ?? null,
    systemPromptTokens: tokens?.system_prompt_tokens ?? null,
    activeMessages: tokens?.active_messages ?? null,
    archivedMessages: tokens?.archived_messages ?? null,
    latest: tokens
      ? {
          modelName: tokens.latest_model_name,
          promptTokens: tokens.latest_prompt_tokens,
          completionTokens: tokens.latest_completion_tokens,
          totalTokens: tokens.latest_total_tokens,
          cacheHitTokens: tokens.latest_cache_hit_tokens,
          cacheMissTokens: tokens.latest_cache_miss_tokens,
          reasoningTokens: tokens.latest_reasoning_tokens,
        }
      : null,
  };
}
