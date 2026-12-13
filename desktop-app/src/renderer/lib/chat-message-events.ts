import type { Message, MessageImage, MessageUsage, RoomEvent } from './api';
import { type ChatMessageCache, withSubagentTrace } from './chat-message-cache';
import type { RoomStreamSnapshot } from './room-stream-buffer';
import type { StreamMessage } from './room-stream-state';

export type ChatPageMessage = Message & { streamingIntuition?: MessageUsage['intuition'] };
type EventOf<T extends RoomEvent['type']> = Extract<RoomEvent, { type: T }>;

export function updateChatCache(
  messageCache: ChatMessageCache, event: RoomEvent, userId: number | undefined, variantSwitchBusy: boolean,
) {
  if (['room_user_message', 'chat_user_message_saved', 'room_message_edited', 'room_message_deleted'].includes(event.type)) {
    messageCache.changed(event.chat_id);
  }
  // Skip our own acknowledgement during an optimistic selection.
  if (event.type === 'room_message_variant_changed' && !(variantSwitchBusy && event.initiator_user_id === userId)) {
    messageCache.accept(event.chat_id, event.message);
  }
  if (event.type === 'chat_conversation_playback_interrupted') {
    messageCache.receiveVariants(event.chat_id, [event.message]);
    if (!variantSwitchBusy) messageCache.accept(event.chat_id, event.message);
  }
  if (event.type === 'chat_subagent_trace' && event.message_id !== undefined) {
    messageCache.updateSubagentTrace(event.chat_id, event.message_id, event.variant_index ?? 0, event.trace);
  }
  if (event.type === 'chat_agent_done') {
    messageCache.receiveVariants(event.chat_id, event.result?.message_variants ?? []);
    messageCache.changed(event.chat_id);
  }
}

type MessageChange = EventOf<'room_user_message' | 'chat_user_message_saved' | 'room_message_deleted'
  | 'room_message_edited' | 'chat_subagent_trace' | 'chat_conversation_playback_interrupted' | 'room_message_variant_changed'>;

type MessageContext = {
  userId?: number;
  viewId: string;
  pending: Map<number, number>;
  stream?: StreamMessage;
  variantSwitchBusy: boolean;
  callChatId?: number;
  onVoiceMessage?: (id: number) => void;
  setMessages: (update: (previous: ChatPageMessage[]) => ChatPageMessage[]) => void;
};

export function applyMessageChange(event: MessageChange, {
  userId, viewId, pending, stream, variantSwitchBusy, callChatId, onVoiceMessage, setMessages,
}: MessageContext) {
  switch (event.type) {
    case 'room_user_message': {
      if (event.sender_user_id === userId && (!event.view_id || event.view_id === viewId) && pending.has(event.chat_id)) return;
      setMessages((prev) => event.message_id && prev.some(message => message.id === event.message_id) ? prev : [...prev, {
        id: event.message_id ?? -(Date.now()),
        ...(typeof event.timeline_index === 'number' ? { timeline_index: event.timeline_index } : {}),
        role: 'user',
        user_id: event.sender_user_id,
        content: event.text,
        created_at: Math.floor(Date.now() / 1000),
        ...(event.images ? { images: event.images } : {}),
        ...(event.attachments ? { attachments: event.attachments } : {}),
        ...(event.questionnaire_response ? { questionnaire_response: event.questionnaire_response } : {}),
      }]);
      break;
    }
    case 'chat_user_message_saved': {
      const tempId = event.view_id && event.view_id !== viewId
        ? undefined : pending.get(event.chat_id);
      const messageId = event.message_id ?? tempId;
      if (messageId === undefined) break;
      const fields = {
        ...(typeof event.timeline_index === 'number' ? { timeline_index: event.timeline_index } : {}),
        ...(event.images ? { images: event.images } : {}),
        ...(event.attachments ? { attachments: event.attachments } : {}),
        ...(event.questionnaire_response ? { questionnaire_response: event.questionnaire_response } : {}),
      };
      const text = event.text;
      // Interrupting a spoken reply skips the optimistic send and arrives here directly.
      if (tempId === undefined && callChatId === event.chat_id
        && event.view_id === viewId && event.sender_user_id === userId
        && text && !event.images?.length && !event.attachments?.length && !event.questionnaire_response) {
        onVoiceMessage?.(messageId);
      }
      setMessages(previous => {
        if (messageId !== tempId && previous.some(message => message.id === messageId)) return previous;
        if (tempId !== undefined && pending.get(event.chat_id) === tempId) {
          pending.delete(event.chat_id);
        }
        if (tempId !== undefined && previous.some(message => message.id === tempId)) {
          return previous.map(message => message.id === tempId ? { ...message, id: messageId, ...fields } : message);
        }
        if (typeof text !== 'string') return previous;
        return [...previous, {
          id: messageId, role: 'user', user_id: event.sender_user_id ?? userId, content: text,
          created_at: event.created_at ?? Math.floor(Date.now() / 1000), ...fields,
        }];
      });
      break;
    }
    case 'room_message_deleted': {
      setMessages((prev) => prev.filter((message) => message.id !== event.message_id));
      break;
    }
    case 'room_message_edited': {
      setMessages((prev) => prev.map((message) => message.id === event.message_id
        ? { ...message, content: event.content }
        : message));
      break;
    }
    case 'chat_subagent_trace': {
      const id = event.message_id ?? (stream?.streamId === event.stream_id ? stream?.tempId : undefined);
      if (id !== undefined) {
        setMessages(prev => prev.map(message => message.id === id
          && (event.message_id === undefined || (message.variant_index ?? 0) === (event.variant_index ?? 0))
          ? { ...message, subagents: withSubagentTrace(message.subagents, event.trace) } : message));
      }
      break;
    }
    case 'chat_conversation_playback_interrupted': {
      setMessages(prev => prev.map(message => message.id === event.message.id
        && (message.variant_index ?? 0) === (event.message.variant_index ?? 0) ? event.message : message));
      break;
    }
    case 'room_message_variant_changed': {
      if (variantSwitchBusy && event.initiator_user_id === userId) break;
      setMessages((prev) => prev.map((message) => message.id === event.message.id ? event.message : message));
      break;
    }
  }
}

type Activity = EventOf<'chat_agent_token' | 'chat_agent_reasoning' | 'chat_intuition' | 'chat_intermediate' | 'chat_tool_status'>;

// A single temporary row owns the first activity, including reasoning or a tool call before any text.
export function applyStreamActivity(
  messages: ChatPageMessage[], stream: StreamMessage, event: Activity, snapshot?: RoomStreamSnapshot | null,
  original?: Message,
): ChatPageMessage[] {
  const rows = original ? messages.filter(message => message.id !== original.id) : messages;
  const index = rows.findIndex(message => message.id === stream.tempId);
  const message: ChatPageMessage = rows[index] ?? {
    id: stream.tempId, role: 'assistant', content: '', created_at: Math.floor(Date.now() / 1000),
    agent_id: event.type === 'chat_agent_token' || event.type === 'chat_agent_reasoning' ? event.agent_id : stream.agentId,
    prompt_id: stream.promptId, prompt_name: stream.promptName, prompt_image_url: stream.promptImageUrl,
    streamingIntuition: snapshot?.intuition,
  };
  const next = { ...message };
  if (event.type === 'chat_intuition') {
    next.streamingIntuition = event.snapshot;
  } else {
    next.tool_status = event.type === 'chat_tool_status' ? event.text : null;
    next.intermediate_messages = snapshot?.intermediate_messages ?? message.intermediate_messages;
    next.work_log = snapshot?.work_log ?? message.work_log;
    if (event.type === 'chat_agent_token') {
      next.content = snapshot?.content ?? message.content + event.text;
    } else if (event.type === 'chat_agent_reasoning') {
      next.reasoning_content = snapshot?.reasoning_content ?? (message.reasoning_content || '') + event.text;
    } else {
      next.work_log = snapshot?.work_log ?? [...(message.work_log ?? []), {
        type: event.type === 'chat_tool_status' ? 'activity' : 'message', text: event.text,
      }];
      if (event.type === 'chat_intermediate') {
        next.intermediate_messages = snapshot?.intermediate_messages ?? [...(message.intermediate_messages ?? []), event.text.trim()];
        next.content = snapshot?.content ?? event.content ?? (message.content ? `${message.content}\n\n${event.text}` : event.text);
      }
    }
  }
  const updated = rows === messages ? rows.slice() : rows;
  updated[index < 0 ? updated.length : index] = next;
  return updated;
}

export function completedChatMessage(event: EventOf<'chat_agent_done'>, messageCache: ChatMessageCache) {
  const res = event.result ?? {};
  const generatedImages: MessageImage[] | undefined = res.generated_images?.length
    ? res.generated_images.map((image: { image_url?: string; image_base64?: string }) => ({
        url: image.image_url || `data:image/png;base64,${image.image_base64}`,
        type: 'generated' as const,
      }))
    : undefined;
  const responseImages = res.response_images ?? generatedImages;
  const finalMessage: Message = {
    id: res.message_id,
    ...(typeof res.message_timeline_index === 'number' ? { timeline_index: res.message_timeline_index } : {}),
    role: 'assistant',
    user_id: event.owner_user_id,
    content: res.reply_text ?? '',
    ...(res.connection_error && !res.reply_text?.includes(res.connection_error) ? { stream_error: res.connection_error } : {}),
    created_at: Math.floor(Date.now() / 1000),
    reasoning_content: res.reasoning_content ?? null,
    tool_calls: res.tool_calls ?? null,
    intermediate_messages: res.intermediate_messages ?? [],
    work_log: res.work_log,
    images: responseImages,
    attachments: res.response_attachments ?? undefined,
    subagents: res.subagents ?? null,
    prompt_id: res.prompt_id ?? null,
    prompt_name: res.prompt_name ?? null,
    prompt_image_url: res.prompt_image_url ?? null,
    agent_id: event.agent_id,
    model_name: res.model_name ?? null,
    provider_name: res.provider_name ?? null,
    usage: res.message_usage ?? null,
    variant_index: res.variant_index ?? 0,
    variant_count: res.variant_count ?? 1,
    ...(typeof res.token_count === 'number' ? { token_count: res.token_count } : {}),
    ...(typeof res.reasoning_tokens === 'number' ? { reasoning_tokens: res.reasoning_tokens } : {}),
  };
  const cachedFinal = messageCache.read(event.chat_id)?.messages.find(message => message.id === finalMessage.id
    && (message.variant_index ?? 0) === finalMessage.variant_index && message.content === finalMessage.content);
  if (cachedFinal?.audio) finalMessage.audio = cachedFinal.audio;
  return finalMessage;
}
