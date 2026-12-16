import { sendMessageThroughAi } from './ai.js';
import type { AiSendResult } from '../types.js';
import { withoutVoiceCues } from './voice-cues.js';
import { getUserById, markConversationPlaybackInterrupted, ownsPersonalChat, resolvePromptForChat } from './chats.js';
import { getChatAgentForResponse } from './chat-rooms.js';
import type { ConversationReport } from './conversation-chat.js';
import { validateConversationPlayback, type ConversationPlayback } from './conversation-playback.js';
import { getUserPromptImageBySelectedId } from './prompts.js';
import { ChatStreamBuffer } from './chat-stream-buffer.js';
import { ChatStreamCheckpoint } from './chat-stream-recovery.js';

/**
 * Unified server-side chat runner.
 *
 * Both plain chats and rooms are modelled as a sequence of `ChatRunStep`s:
 *   - `agent`   → a room bot reply (billed to the bot owner);
 *   - `default` → the plain assistant reply (billed to the chat owner).
 *
 * Invariant: at most ONE active run per chat. New runs are queued behind the
 * active run. `stopChatRun(chatId)` aborts the ACTIVE run and clears the queue.
 * `chat_queue_done` is emitted only when the queue has truly drained to empty.
 */

export const AGENT_ROOM_CONTINUE_PROMPT =
  'Continue the conversation now. Respond naturally as your assigned character. Do not mention this instruction.';

export type ChatRunEmitter = (payload: Record<string, unknown>) => void;

type AiSendOptions = NonNullable<Parameters<typeof sendMessageThroughAi>[3]> & {
  verifiedConversationPlayback?: ConversationPlayback;
  getConversationReports?: () => ConversationReport[];
  onConversationReportsConsumed?: (reports: ConversationReport[]) => void;
  onConversationReportsInterrupted?: (reports: ConversationReport[]) => void;
  onConversationReportDeliveryFailed?: (reports: ConversationReport[]) => void;
};
type DefaultChatRunStep = Extract<ChatRunStep, { kind: 'default' }>;
type PendingMessage = { id: string; text: string };
type PendingRequest = { originalText: string; message: PendingMessage; promotedStreamId?: string };

export type ChatRunStep =
  | {
      kind: 'worker-result';
      ownerUserId: number;
      initiatorUserId: number;
      options: AiSendOptions;
    }
  | {
      kind: 'agent';
      agentId: number;
      ownerUserId: number;
      /** Who triggered this run (button / message / @mention / regenerate).
       *  Generation is BILLED to ownerUserId, but tools inside runTool run
       *  under the initiator's account (their servers, desktop, notes…). */
      initiatorUserId: number;
      agentName: string;
      reason: 'auto' | 'mention' | 'manual';
      /** Override the default room-bot continuation prompt (e.g. regenerate). */
      prompt?: string;
      /** Extra/override options merged over the agent defaults. */
      options?: AiSendOptions;
    }
  | {
      kind: 'default';
      ownerUserId: number;
      /** Single-chat runs: the initiator is the chat owner. */
      initiatorUserId: number;
      prompt: string;
      options?: AiSendOptions;
    };

type QueuedRun = {
  steps: ChatRunStep[];
  emit: ChatRunEmitter;
  resolve: () => void;
  pending?: { owner: number; request: PendingRequest; priority: boolean };
};
type PendingRun = QueuedRun & { pending: NonNullable<QueuedRun['pending']> };

type ChatRunState = {
  queue: QueuedRun[];
  activeController: AbortController | null;
  draining: boolean;
  emit: ChatRunEmitter | null;
  stream?: ChatStreamBuffer;
  checkpoint?: ChatStreamCheckpoint;
  nextMessage?: { owner: number; streamId: string; finish: AbortController; conversationViewId?: string };
};

const chatStates = new Map<number, ChatRunState>();

export function flushChatStreams() {
  for (const state of chatStates.values()) state.checkpoint?.flush();
}

function clearStream(state: ChatRunState) {
  state.checkpoint?.close();
  state.checkpoint = undefined;
  state.stream = undefined;
  state.nextMessage = undefined;
}

const completedConversationPlayback = new Map<string, {
  chatId: number; owner: number; viewId: string; message: NonNullable<AiSendResult['message_variants']>[number];
  intermediates: string[]; finalText: string; completedAt: number; reports: ConversationReport[];
}>();
const pendingRequests = new Map<string, PendingRequest>();
const pendingKey = (chatId: number, owner: number, id: string) => JSON.stringify([chatId, owner, id]);

function finishQueuedRun(chatId: number, run: QueuedRun) {
  run.resolve();
  if (!run.pending) return;
  const { owner, request } = run.pending;
  const key = pendingKey(chatId, owner, request.message.id);
  setTimeout(() => {
    if (pendingRequests.get(key) === request) pendingRequests.delete(key);
  }, 5 * 60_000).unref();
}

function notifyPendingMessagesChanged(chatId: number, run: QueuedRun) {
  if (!run.pending) return;
  try {
    run.emit({ type: 'chat_pending_messages_changed', chat_id: chatId });
  } catch (error) {
    console.error('[chat-runner] failed to notify pending message change', { chatId, error });
  }
}

const getChatState = (chatId: number): ChatRunState => {
  let state = chatStates.get(chatId);
  if (!state) {
    state = { queue: [], activeController: null, draining: false, emit: null };
    chatStates.set(chatId, state);
  }
  return state;
};

/** Abort the active reply and clear queued requests. Worker reports remain pending. */
export const stopChatRun = (chatId: number): boolean => {
  const state = chatStates.get(chatId);
  if (!state) return false;

  let stopped = false;
  if (state.activeController && !state.activeController.signal.aborted) {
    state.activeController.abort();
    stopped = true;
  }
  if (state.queue.length > 0) {
    for (const run of state.queue.splice(0)) {
      stopped = true;
      finishQueuedRun(chatId, run);
      notifyPendingMessagesChanged(chatId, run);
    }
  }
  return stopped;
};

const runSteps = async (
  chatId: number,
  steps: ChatRunStep[],
  deliver: ChatRunEmitter,
  signal: AbortSignal,
): Promise<void> => {
  for (const step of steps) {
    if (signal.aborted) break;
    if (step.kind === 'worker-result' && !ownsPersonalChat(step.ownerUserId, chatId)) continue;

    const playback = step.options?.conversationPlayback;
    let verifiedPlayback = step.options?.verifiedConversationPlayback;
    if (playback && step.options?.conversationMode && step.options.isVoice) {
      const completed = completedConversationPlayback.get(playback.stream_id);
      if (completed && completed.chatId === chatId && completed.owner === step.ownerUserId
          && completed.viewId === step.options.clientViewId && Date.now() - completed.completedAt < 15 * 60_000) {
        const verified = validateConversationPlayback(playback, completed.intermediates, completed.finalText);
        if (verified) {
          completedConversationPlayback.delete(playback.stream_id);
          const message = markConversationPlaybackInterrupted(step.ownerUserId, chatId, completed.message, verified.heard_text);
          if (message) {
            deliver({ type: 'chat_conversation_playback_interrupted', chat_id: chatId, message });
            verifiedPlayback = verified;
            if (completed.reports.length) step.options.onConversationReportsInterrupted?.(completed.reports);
          }
        }
      }
    }

    const conversationReports = step.options?.getConversationReports?.() ?? [];
    if (step.kind === 'worker-result' && conversationReports.length === 0) continue;

    const agentId = step.kind === 'agent' ? step.agentId : null;
    const agentName = step.kind === 'agent' ? step.agentName : 'Chatter';
    const reason = step.kind === 'agent' ? step.reason : 'auto';
    let promptId: number | null = null;
    let promptName = agentName;
    let promptImageUrl: string | null = null;

    try {
      if (step.kind === 'agent') {
        const agent = getChatAgentForResponse(step.initiatorUserId, chatId, step.agentId);
        promptId = agent.source_prompt_id;
        promptName = agent.name;
        promptImageUrl = getUserPromptImageBySelectedId(step.ownerUserId, promptId);
      } else {
        const owner = getUserById(step.ownerUserId);
        if (owner) {
          const prompt = resolvePromptForChat(owner, chatId);
          promptId = prompt.id;
          promptName = prompt.name;
          promptImageUrl = getUserPromptImageBySelectedId(step.ownerUserId, promptId);
        }
      }
    } catch {
      // Identity metadata is visual-only. Generation must still start if a
      // prompt was concurrently changed or deleted.
    }

    const voice = {
      is_voice: Boolean(step.options?.isVoice),
      ...(step.kind === 'worker-result' ? { conversation_worker_result: true } : {}),
      ...(step.options?.clientViewId ? { view_id: step.options.clientViewId } : {}),
      ...(step.options?.voiceRequestId ? { voice_request_id: step.options.voiceRequestId } : {}),
    };
    const finish = step.kind !== 'agent' && !step.options?.skipHistory && !step.options?.userOnly
      && (step.kind === 'worker-result' || !step.options?.skipUserHistory || step.options?.regenerateFromHistory || step.options?.regenerateMessageId)
      ? new AbortController() : undefined;
    const start = {
      type: 'chat_agent_start',
      chat_id: chatId,
      agent_id: agentId,
      agent_name: agentName,
      owner_user_id: step.ownerUserId,
      initiator_user_id: step.initiatorUserId,
      reason,
      ...voice,
      prompt_id: promptId,
      prompt_name: promptName,
      prompt_image_url: promptImageUrl,
      regenerate_message_id: step.kind === 'worker-result' ? null : step.options?.regenerateMessageId ?? null,
      ...(finish ? { can_queue_messages: true } : {}),
    };
    const buffer = new ChatStreamBuffer(start);
    const state = getChatState(chatId);
    state.stream = buffer;
    state.checkpoint = step.options?.skipHistory ? undefined : new ChatStreamCheckpoint(chatId, buffer);
    state.nextMessage = finish ? {
      owner: step.ownerUserId, streamId: String(buffer.snapshot().stream_id), finish,
      conversationViewId: step.options?.conversationMode && voice.is_voice ? step.options.clientViewId : undefined,
    } : undefined;
    const emit: ChatRunEmitter = payload => {
      const event = buffer.event(payload);
      if (state.stream === buffer && (payload.type === 'chat_agent_token' || payload.type === 'chat_intermediate')) {
        state.checkpoint?.update();
      }
      if ((payload.type === 'chat_agent_done' || payload.type === 'chat_agent_error') && state.stream === buffer) {
        clearStream(state);
      }
      deliver(event);
    };
    deliver(buffer.snapshot());

    try {
      // Agent steps: step.options may override agent defaults, but user-owned
      // payload (images, macros, billing) must never leak into the bot owner's
      // request and bot replies are never counted as user messages.
      let stepOptions: Record<string, unknown>;
      if (step.kind === 'agent') {
        const { images: _images, userImages: _userImages, userAttachments: _userAttachments, activeMacros: _activeMacros, countAsUserMessage: _countAsUserMessage, ...overrides } = (step.options ?? {}) as Record<string, unknown>;
        stepOptions = {
          agentId: step.agentId,
          skipUserHistory: true,
          countAsUserMessage: false,
          initiatorUserId: step.initiatorUserId,
          ...overrides,
        };
      } else {
        stepOptions = { ...(step.options ?? {}) };
      }
      let separateNextContent = false;
      const result: AiSendResult = await sendMessageThroughAi(
        step.ownerUserId,
        step.kind === 'worker-result'
          ? 'Continue the conversation by responding to the report from your background worker.'
          : step.kind === 'agent' ? (step.prompt ?? AGENT_ROOM_CONTINUE_PROMPT) : step.prompt,
        chatId,
        {
          ...stepOptions,
          conversationPlayback: verifiedPlayback,
          onBackgroundSubagentTrace: update => {
            const event = { type: 'chat_subagent_trace', chat_id: chatId, ...update };
            if (update.message_id) deliver(event);
            else if (state.stream === buffer) emit(event);
          },
          conversationReports,
          isDesktop: true,
          externalAbortSignal: signal,
          finishEarlySignal: finish?.signal,
          onStreamToken: async (text, speech) => {
            if (!text) return;
            const delta = separateNextContent ? `\n\n${text}` : text;
            separateNextContent = false;
            emit({ type: 'chat_agent_token', chat_id: chatId, agent_id: agentId, text: delta,
              ...(speech !== undefined ? { speech_delta: speech } : {}) });
          },
          onReasoningStream: async (text) => {
            emit({ type: 'chat_agent_reasoning', chat_id: chatId, agent_id: agentId, text });
          },
          onIntuition: async (snapshot) => {
            emit({ type: 'chat_intuition', chat_id: chatId, agent_id: agentId, snapshot });
          },
          onIntermediateMessage: async (text, content, speech) => {
            emit({ type: 'chat_intermediate', chat_id: chatId, text, content, speech });
            separateNextContent = Boolean(content);
          },
          onToolCall: async (call) => {
            emit({ type: 'chat_tool_status', chat_id: chatId, text: '', call });
          },
          onToolStatus: async (text) => {
            emit({ type: 'chat_tool_status', chat_id: chatId, text });
          },
          ...(step.kind === 'default'
            ? {
                onDesktopAction: async (action) => {
                  emit({ type: 'chat_desktop_action', chat_id: chatId, ...action });
                },
                onStateChange: async (state) => {
                  emit({ type: 'chat_display_state', chat_id: chatId, ...state });
                },
                onMapUpdate: async (data) => {
                  emit({ type: 'chat_map_update', chat_id: chatId, ...data });
                },
                onDiceRoll: async (roll) => {
                  emit({ type: 'chat_dice_roll', chat_id: chatId, roll });
                },
                onUserMessageSaved: async (data) => {
                  emit({ type: 'chat_user_message_saved', chat_id: chatId, ...data });
                },
              }
            : {}),
        },
      );
      if (!result.aborted && result.message_id && conversationReports.length) {
        step.options?.onConversationReportsConsumed?.(conversationReports);
      } else if (step.kind === 'worker-result' && !finish?.signal.aborted) {
        step.options.onConversationReportDeliveryFailed?.(conversationReports);
      }
      if (!result.aborted && step.options?.conversationMode && voice.is_voice && step.options.clientViewId) {
        const message = result.message_variants?.find(item => item.variant_index === result.variant_index);
        if (message && typeof result.final_reply_text === 'string') {
          if (completedConversationPlayback.size >= 256) completedConversationPlayback.delete(completedConversationPlayback.keys().next().value!);
          completedConversationPlayback.set(String(buffer.snapshot().stream_id), {
            chatId, owner: step.ownerUserId, viewId: step.options.clientViewId, message,
            intermediates: result.intermediate_messages ?? [], finalText: result.final_reply_text, completedAt: Date.now(),
            reports: conversationReports,
          });
        }
      }
      emit({
        type: 'chat_agent_done',
        chat_id: chatId,
        agent_id: agentId,
        owner_user_id: step.ownerUserId,
        initiator_user_id: step.initiatorUserId,
        ...voice,
        result,
      });
      if (result.aborted) break;
    } catch (err: any) {
      if (step.kind === 'worker-result' && !finish?.signal.aborted) step.options.onConversationReportDeliveryFailed?.(conversationReports);
      console.error('[chat-runner] generation failed', {
        chatId,
        agentId,
        error: err?.message,
      });
      emit({
        type: 'chat_agent_error',
        chat_id: chatId,
        agent_id: agentId,
        initiator_user_id: step.initiatorUserId,
        ...voice,
        error: err?.message || 'generation_failed',
      });
    }
  }
};

const drainChat = async (chatId: number): Promise<void> => {
  const state = getChatState(chatId);
  if (state.draining) return;
  state.draining = true;

  try {
    while (state.queue.length > 0) {
      const run = state.queue.shift()!;
      const controller = new AbortController();
      state.activeController = controller;
      try {
        notifyPendingMessagesChanged(chatId, run);
        await runSteps(chatId, run.steps, run.emit, controller.signal);
      } catch (error) {
        console.error('[chat-runner] failed to deliver run event', { chatId, error });
      } finally {
        if (state.activeController === controller) {
          state.activeController = null;
          clearStream(state);
        }
        finishQueuedRun(chatId, run);
      }
    }

    // Only when the queue is truly empty is the chat idle.
    if (state.queue.length === 0) {
      state.emit?.({ type: 'chat_queue_done', chat_id: chatId });
    }
  } finally {
    state.draining = false;
    if (state.queue.length === 0 && !state.activeController) {
      chatStates.delete(chatId);
    } else if (state.queue.length > 0) {
      void drainChat(chatId);
    }
  }
};

/** Enqueue a run for a chat. Resolves when THIS run completes. */
export const runChatSteps = (
  chatId: number,
  steps: ChatRunStep[],
  emit: ChatRunEmitter,
): Promise<void> => {
  const state = getChatState(chatId);
  state.emit = emit;

  return new Promise<void>((resolve) => {
    state.queue.push({ steps, emit, resolve });
    void drainChat(chatId);
  });
};

/** True while a chat has an active or queued run (for late joiners to sync
 *  their composer/stop-button state when they missed chat_agent_start). */
export const hasActiveChatRun = (chatId: number): boolean => {
  const state = chatStates.get(chatId);
  return Boolean(state && (state.activeController !== null || state.queue.length > 0 || state.draining));
};

export const getChatRunStatus = (chatId: number) => ({
  active: hasActiveChatRun(chatId),
  stream: chatStates.get(chatId)?.stream?.snapshot() ?? null,
});

export function getPendingChatMessages(chatId: number, userId: number): PendingMessage[] {
  return (chatStates.get(chatId)?.queue ?? []).flatMap(run =>
    run.pending?.owner === userId ? [{ ...run.pending.request.message }] : []);
}

function getPendingTarget(chatId: number, userId: number, streamId: string) {
  const state = chatStates.get(chatId);
  const target = state?.nextMessage;
  if (!state || !target || target.owner !== userId || target.streamId !== streamId || state.activeController?.signal.aborted) {
    throw Error('chat_run_finished');
  }
  return { state, target };
}

function prioritizeRun(queue: QueuedRun[], run: PendingRun) {
  if (run.pending.priority) return;
  const currentIndex = queue.indexOf(run);
  if (currentIndex >= 0) queue.splice(currentIndex, 1);
  const firstNormal = queue.findIndex(item => !item.pending?.priority);
  run.pending.priority = true;
  queue.splice(firstNormal === -1 ? queue.length : firstNormal, 0, run);
}

export function enqueuePendingChatMessage(
  chatId: number, step: DefaultChatRunStep, emit: ChatRunEmitter, id: string, streamId: string,
  mode: 'queue' | 'now' = 'queue',
): PendingMessage {
  const owner = step.initiatorUserId;
  const key = pendingKey(chatId, owner, id);
  const existing = pendingRequests.get(key);
  if (existing) {
    if (existing.originalText !== step.prompt) throw Error('followup_conflict');
    return { ...existing.message };
  }
  const { state, target } = getPendingTarget(chatId, owner, streamId);
  if (step.ownerUserId !== owner) throw Error('chat_run_finished');
  const request: PendingRequest = { originalText: step.prompt, message: { id, text: step.prompt } };
  const run: PendingRun = { steps: [step], emit, resolve: () => {}, pending: { owner, request, priority: false } };
  pendingRequests.set(key, request);
  if (mode === 'now') {
    prioritizeRun(state.queue, run);
    request.promotedStreamId = streamId;
    const playback = step.options?.conversationPlayback;
    const snapshot = state.stream?.snapshot();
    const interruptedPlayback = playback?.stream_id === streamId && snapshot && target.conversationViewId
      && step.options?.clientViewId === target.conversationViewId && ownsPersonalChat(owner, chatId)
      ? validateConversationPlayback(playback, snapshot.intermediate_messages, withoutVoiceCues(String(snapshot.speech_text ?? '')))
      : undefined;
    if (interruptedPlayback && step.options) step.options.verifiedConversationPlayback = interruptedPlayback;
    target.finish.abort(interruptedPlayback);
  } else {
    state.queue.push(run);
  }
  notifyPendingMessagesChanged(chatId, run);
  return { ...request.message };
}

function findPendingChatMessage(chatId: number, userId: number, id: string) {
  const queue = chatStates.get(chatId)?.queue;
  const run = queue?.find((item): item is PendingRun => item.pending?.owner === userId && item.pending.request.message.id === id);
  if (!queue || !run || run.steps[0]?.kind !== 'default') throw Error('pending_message_not_found');
  return { queue, run, step: run.steps[0] };
}

export function editPendingChatMessage(chatId: number, userId: number, id: string, text: string, expectedText?: string) {
  const { run, step } = findPendingChatMessage(chatId, userId, id);
  const message = run.pending.request.message;
  if (expectedText !== undefined && message.text !== expectedText && message.text !== text) throw Error('pending_message_changed');
  step.prompt = text;
  message.text = text;
  notifyPendingMessagesChanged(chatId, run);
  return { ...message };
}

export function removePendingChatMessage(chatId: number, userId: number, id: string) {
  const { queue, run } = findPendingChatMessage(chatId, userId, id);
  queue.splice(queue.indexOf(run), 1);
  finishQueuedRun(chatId, run);
  notifyPendingMessagesChanged(chatId, run);
}

export function promotePendingChatMessage(chatId: number, userId: number, id: string, streamId: string) {
  const previous = pendingRequests.get(pendingKey(chatId, userId, id));
  if (previous?.promotedStreamId === streamId) return { ...previous.message };
  const { target } = getPendingTarget(chatId, userId, streamId);
  const { queue, run } = findPendingChatMessage(chatId, userId, id);
  prioritizeRun(queue, run);
  run.pending.request.promotedStreamId = streamId;
  target.finish.abort();
  notifyPendingMessagesChanged(chatId, run);
  return { ...run.pending.request.message };
}
