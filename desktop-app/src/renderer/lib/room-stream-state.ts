import type { Message, RoomEvent } from './api';
import type { ChatMessageCache } from './chat-message-cache';
import { RoomStreamBuffer, type RoomStreamSnapshot } from './room-stream-buffer';

export type StreamMessage = {
  streamId?: string;
  tempId: number;
  agentId: number | null;
  promptId: number | null;
  promptName: string;
  promptImageUrl: string | null;
};

/** One view can have multiple chats streaming, including chats outside the visible history. */
export class RoomStreamState {
  private revisions = new Map<number, number>();
  private buffers = new Map<number, RoomStreamBuffer>();
  private agents = new Map<number, StreamMessage>();
  private workListeners = new Map<number, Set<(event?: RoomEvent) => void>>();
  readonly active = new Set<number>();
  readonly regenerating = new Map<number, Message>();

  constructor(private cache: ChatMessageCache) {}

  revision(chatId: number) { return this.revisions.get(chatId) ?? 0; }
  agent(chatId: number) { return this.agents.get(chatId); }
  buffer(chatId: number) { return this.buffers.get(chatId); }
  snapshot(chatId: number) { return this.buffer(chatId)?.read(); }

  watchWork(chatId: number, listener: (event?: RoomEvent) => void) {
    const listeners = this.workListeners.get(chatId) ?? new Set();
    listeners.add(listener);
    this.workListeners.set(chatId, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.workListeners.delete(chatId);
    };
  }

  clear(chatId: number) {
    this.active.delete(chatId);
    this.agents.delete(chatId);
    if (this.buffers.delete(chatId)) this.workListeners.get(chatId)?.forEach(listener => listener());
    this.regenerating.delete(chatId);
  }

  restore(chatId: number, snapshot: RoomStreamSnapshot) {
    const current = this.buffer(chatId);
    const buffer = current?.streamId === snapshot.stream_id ? current : new RoomStreamBuffer(snapshot.stream_id);
    buffer.restore(snapshot);
    this.buffers.set(chatId, buffer);
    this.workListeners.get(chatId)?.forEach(listener => listener());
    return buffer.read();
  }

  // Restore the original only if this stream is replacing that specific message.
  private original(chatId: number, messageId?: number | null) {
    const current = this.regenerating.get(chatId);
    if (current && current.id === messageId) return current;
    const original = messageId ? this.cache.read(chatId)?.messages.find(message => message.id === messageId) : undefined;
    if (original) this.regenerating.set(chatId, original);
    else this.regenerating.delete(chatId);
    return original;
  }

  resume(chatId: number) {
    const snapshot = this.snapshot(chatId);
    if (!snapshot) return;
    const previous = this.agent(chatId);
    const tempId = previous?.streamId === snapshot.stream_id ? previous.tempId : -(Date.now() + 1);
    this.agents.set(chatId, {
      tempId, streamId: snapshot.stream_id, agentId: snapshot.agent_id,
      promptId: snapshot.prompt_id ?? null, promptName: snapshot.prompt_name || 'Chatter',
      promptImageUrl: snapshot.prompt_image_url ?? null,
    });
    this.active.add(chatId);
    return { snapshot, tempId, original: this.original(chatId, snapshot.regenerate_message_id) };
  }

  /** Update before testing which chat is visible. Preserve the final frame for error recovery. */
  track(event: RoomEvent) {
    const chatId = event.chat_id;
    const cached = this.buffer(chatId);
    if (event.type === 'chat_agent_start' && event.stream_id && cached?.streamId === event.stream_id
      && (cached.read()?.sequence ?? 0) > 0) return;

    if (event.type.startsWith('chat_agent_') || event.type === 'chat_intermediate'
      || event.type === 'chat_tool_status' || event.type === 'chat_queue_done') {
      this.revisions.set(chatId, this.revision(chatId) + 1);
    }
    const regeneration = event.type === 'chat_agent_start'
      ? this.original(chatId, event.regenerate_message_id)
      : this.regenerating.get(chatId);

    if (event.type === 'chat_agent_start') {
      if (event.stream_id) {
        this.restore(chatId, {
          stream_id: event.stream_id, sequence: event.sequence ?? 0, content: event.content ?? '',
          reasoning_content: event.reasoning_content ?? '', intermediate_messages: event.intermediate_messages,
          is_voice: event.is_voice, initiator_user_id: event.initiator_user_id, view_id: event.view_id,
          voice_request_id: event.voice_request_id, speech_text: event.speech_text, speech_intermediates: event.speech_intermediates,
          conversation_worker_result: event.conversation_worker_result,
          agent_id: event.agent_id, prompt_id: event.prompt_id, prompt_name: event.prompt_name,
          prompt_image_url: event.prompt_image_url, can_queue_messages: event.can_queue_messages,
          created_at: event.created_at ?? Math.floor(Date.now() / 1000), regenerate_message_id: event.regenerate_message_id,
        });
      }
      this.agents.set(chatId, {
        streamId: event.stream_id, tempId: -(Date.now() + 1), agentId: event.agent_id,
        promptId: event.prompt_id ?? null, promptName: event.prompt_name || event.agent_name || 'Chatter',
        promptImageUrl: event.prompt_image_url ?? null,
      });
      this.active.add(chatId);
    } else if (event.stream_id && ['chat_agent_token', 'chat_agent_reasoning', 'chat_intermediate',
        'chat_tool_status', 'chat_intuition', 'chat_subagent_trace'].includes(event.type)) {
      const buffer = cached?.streamId === event.stream_id ? cached : new RoomStreamBuffer(event.stream_id);
      if (buffer !== cached) this.buffers.set(chatId, buffer);
      const before = buffer.read();
      buffer.push(event);
      // One delta can release several pending events. Ignore plain token updates.
      const after = buffer.read();
      if (before?.work_log !== after?.work_log || (before?.tool_status ?? null) !== (after?.tool_status ?? null) ||
          before?.subagents !== after?.subagents) {
        this.workListeners.get(chatId)?.forEach(listener => listener(event));
      }
    }

    const stream = this.agent(chatId);
    const failedSnapshot = event.type === 'chat_agent_error' ? this.snapshot(chatId) : undefined;
    if (event.type === 'chat_queue_done') {
      this.clear(chatId);
    } else if (event.type === 'chat_agent_done' || event.type === 'chat_agent_error') {
      // The queue may still have another participant or a follow-up to run.
      this.buffers.delete(chatId);
      this.regenerating.delete(chatId);
      this.agents.delete(chatId);
      this.workListeners.get(chatId)?.forEach(listener => listener(event));
    } else if (event.type === 'chat_subagent_trace' && event.message_id !== undefined) {
      this.workListeners.get(chatId)?.forEach(listener => listener(event));
    }
    return { stream, snapshot: this.snapshot(chatId), failedSnapshot, regeneration };
  }
}
