import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type * as api from './api';
import type { useDesktopChatView } from './desktop-chat-view';
import { LiveVoiceReply, matchesVoiceOrigin } from './live-voice-reply';
import type { RoomStreamSnapshot } from './room-stream-buffer';
import { cleanText, createLiveSpeechPlayback, ttsGetPlaybackState, ttsSpeak, ttsStop } from './tts';
import type { ChatStreamOptions } from './use-chat-streams';

/** These refs are shared by send, dictation and the room stream. They precede all three. */
export function useChatVoiceReplies({ controller, chatId }: ReturnType<typeof useDesktopChatView>) {
  const voiceRequests = useRef(new Map<number, { id: string; completed: Set<string> }>());
  const liveVoice = useRef<{ chatId: number; reply: LiveVoiceReply; finished: boolean }>(undefined);
  const audibleVoice = useRef<{ chatId: number; reply: LiveVoiceReply }>(undefined);
  const legacyVoiceMessage = useRef<{ chatId: number; messageId: number }>(undefined);
  const cancelVoiceReply = useCallback((chatId?: number) => {
    if (chatId === undefined) voiceRequests.current.clear();
    else voiceRequests.current.delete(chatId);
    const current = liveVoice.current;
    const audible = audibleVoice.current;
    if (current && (chatId === undefined || current.chatId === chatId)) {
      current.reply.stop();
      liveVoice.current = undefined;
    }
    if (audible && (chatId === undefined || audible.chatId === chatId)) {
      if (audible.reply !== current?.reply) audible.reply.stop();
      audibleVoice.current = undefined;
    }
    const legacy = legacyVoiceMessage.current;
    if (legacy && (chatId === undefined || chatId === legacy.chatId)) {
      if (ttsGetPlaybackState().messageId === legacy.messageId) void ttsStop();
      legacyVoiceMessage.current = undefined;
    }
  }, []);
  useEffect(() => () => cancelVoiceReply(), [controller, chatId, cancelVoiceReply]);
  return { voiceRequests, liveVoice, audibleVoice, legacyVoiceMessage, cancelVoiceReply };
}

/** A reply can start during a call or resume with an existing speech buffer. */
export function useChatReplyPlayback({
  t,
  desktopView,
  userId,
  viewChatIdRef,
  composerMountedRef,
  history,
  voice,
  voiceReplies,
}: ChatStreamOptions) {
  const { conversationRef, setWorkerReady } = voice;
  const { messageCache, messageCacheRef, setMessages } = history;
  const { voiceRequests, liveVoice, audibleVoice, legacyVoiceMessage, cancelVoiceReply } =
    voiceReplies;

  const createVoiceReply = useCallback(
    (chatId: number, streamId: string) => {
      const reply = new LiveVoiceReply(
        streamId,
        (id) => {
          audibleVoice.current = { chatId, reply };
          return createLiveSpeechPlayback(id, () => toast.error(t('chat.message.speechFailed')));
        },
        cleanText,
      );
      if (conversationRef.current?.chatId === chatId) conversationRef.current.holdIfSpeaking(reply);
      return reply;
    },
    [t, audibleVoice, conversationRef],
  );
  const syncLiveVoice = useCallback(
    (chatId: number, snapshot: RoomStreamSnapshot | null | undefined) => {
      if (!snapshot || typeof snapshot.speech_text !== 'string' || viewChatIdRef.current !== chatId)
        return;
      const request = voiceRequests.current.get(chatId);
      if (
        !matchesVoiceOrigin(snapshot, userId, desktopView.viewId, request?.id) ||
        request?.completed.has(snapshot.stream_id)
      )
        return;
      let active = liveVoice.current;
      if (active?.reply.streamId !== snapshot.stream_id) {
        if (active && !active.finished) active.reply.stop();
        active = { chatId, reply: createVoiceReply(chatId, snapshot.stream_id), finished: false };
        liveVoice.current = active;
      }
      active.reply.update({ ...snapshot, speech_text: snapshot.speech_text });
    },
    [createVoiceReply, desktopView.viewId, userId, viewChatIdRef, voiceRequests, liveVoice],
  );

  const handleWorkerEvent = (
    event: Extract<api.RoomEvent, { type: `chat_conversation_worker_${string}` }>,
  ) => {
    const session = conversationRef.current;
    if (event.type === 'chat_conversation_worker_ready') {
      console.info('[conversation-worker] ready received', {
        chatId: event.chat_id,
        workerId: event.worker_id,
        activeChatId: session?.chatId,
        viewId: desktopView.viewId,
        reportViewId: event.view_id,
        ownerMatches: event.owner_user_id === userId,
      });
    }
    if (!session || session.chatId !== event.chat_id) return;
    session.workerRevision++;
    if (event.type === 'chat_conversation_worker_ready') {
      if (event.owner_user_id !== userId || (event.view_id && event.view_id !== desktopView.viewId))
        return;
      setWorkerReady((ids) => (ids.includes(event.worker_id) ? ids : [...ids, event.worker_id]));
    } else if (
      event.type === 'chat_conversation_worker_consumed' ||
      event.type === 'chat_conversation_worker_delivery_failed'
    ) {
      if (session.delivery?.workerId === event.worker_id) session.delivery = undefined;
      setWorkerReady((ids) => ids.filter((id) => id !== event.worker_id));
    } else if (
      event.view_id === desktopView.viewId &&
      session.delivery?.requestId === event.voice_request_id
    ) {
      if (event.status === 'missing') {
        session.delivery = undefined;
        setWorkerReady((ids) => ids.filter((id) => id !== event.worker_id));
      }
      if (
        event.status !== 'started' &&
        voiceRequests.current.get(event.chat_id)?.id === event.voice_request_id
      )
        voiceRequests.current.delete(event.chat_id);
    }
  };

  const handleVoiceEnd = (
    event: Extract<api.RoomEvent, { type: 'chat_queue_done' | 'chat_agent_error' }>,
  ) => {
    if (event.type === 'chat_queue_done') {
      const session = conversationRef.current;
      if (session?.chatId === event.chat_id && session.delivery) {
        session.delivery = undefined;
        setWorkerReady((ids) => [...ids]);
      }
      voiceRequests.current.delete(event.chat_id);
      if (liveVoice.current?.chatId === event.chat_id && !liveVoice.current.finished)
        cancelVoiceReply(event.chat_id);
    } else if (
      (event.stream_id && liveVoice.current?.reply.streamId === event.stream_id) ||
      matchesVoiceOrigin(
        event,
        userId,
        desktopView.viewId,
        voiceRequests.current.get(event.chat_id)?.id,
      ) ||
      (event.error === 'connection_lost' &&
        event.is_voice &&
        event.view_id === desktopView.viewId &&
        event.voice_request_id &&
        event.voice_request_id === voiceRequests.current.get(event.chat_id)?.id)
    ) {
      cancelVoiceReply(event.chat_id);
    }
  };

  const finishVoiceReply = (
    event: Extract<api.RoomEvent, { type: 'chat_agent_done' }>,
    finalMessage: api.Message,
  ) => {
    const res = event.result ?? {};
    const request = voiceRequests.current.get(event.chat_id);
    const voiceKey = event.stream_id ?? `${res.message_id}:${finalMessage.variant_index}`;
    if (
      !res.aborted &&
      request &&
      res.message_id &&
      typeof res.final_reply_text === 'string' &&
      matchesVoiceOrigin(event, userId, desktopView.viewId, request.id) &&
      !request.completed.has(voiceKey)
    ) {
      request.completed.add(voiceKey);
      const currentVoice = liveVoice.current;
      if (
        event.stream_id &&
        (event.voice_request_id || currentVoice?.reply.streamId === event.stream_id)
      ) {
        if (
          currentVoice &&
          currentVoice.reply.streamId !== event.stream_id &&
          !currentVoice.finished
        )
          currentVoice.reply.stop();
        const reply =
          currentVoice?.reply.streamId === event.stream_id
            ? currentVoice.reply
            : createVoiceReply(event.chat_id, event.stream_id);
        liveVoice.current = { chatId: event.chat_id, reply, finished: true };
        const intermediates = Array.isArray(res.intermediate_messages)
          ? res.intermediate_messages.filter(
              (text: unknown): text is string => typeof text === 'string',
            )
          : [];
        void reply
          .finish(
            finalMessage.id,
            res.speech_text ?? res.final_reply_text,
            res.speech_intermediates ?? intermediates,
            finalMessage.content,
          )
          .then((audio) => {
            if (!audio || !composerMountedRef.current || messageCacheRef.current !== messageCache)
              return;
            const sameVariant = (message: api.Message) =>
              message.id === finalMessage.id &&
              (message.variant_index ?? 0) === finalMessage.variant_index &&
              message.content === finalMessage.content;
            const cached = messageCache.read(event.chat_id)?.messages.find(sameVariant);
            if (cached) messageCache.accept(event.chat_id, { ...cached, audio });
            if (viewChatIdRef.current === event.chat_id)
              setMessages((prev) =>
                prev.map((message) => (sameVariant(message) ? { ...message, audio } : message)),
              );
          })
          .catch((error) => console.warn('[TTS] live speech save failed', error));
      } else if (res.final_reply_text.trim()) {
        legacyVoiceMessage.current = { chatId: event.chat_id, messageId: finalMessage.id };
        ttsSpeak(finalMessage.id, res.final_reply_text);
      }
    }
  };

  return { syncLiveVoice, handleWorkerEvent, handleVoiceEnd, finishVoiceReply };
}
