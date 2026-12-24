import { storageAttachmentErrorCodes } from './attachment-upload';
import { useCallback, useEffect, useEffectEvent, type RefObject } from 'react';
import { toast } from 'sonner';
import type { TFunction } from 'i18next';
import type { SetDisplayStatePayload } from '../components/PixelAvatar';
import * as api from './api';
import {
  applyMessageChange,
  applyStreamActivity,
  completedChatMessage,
  updateChatCache,
  type ChatPageMessage,
} from './chat-message-events';
import { cleanNotificationText, showNativeNotification } from './chat-notifications';
import type { useDesktopChatView } from './desktop-chat-view';
import { interruptedMessage } from './room-stream-buffer';
import type { RoomStreamState } from './room-stream-state';
import { dispatchMapData, openTool, type MapData } from './tools';
import { updateNoticeOptions } from './use-chat-connection';
import type { useChatDelivery } from './use-chat-delivery';
import type { useChatHistory } from './use-chat-history';
import type { useChatLibrary } from './use-chat-library';
import type { useChatModels } from './use-chat-models';
import { useChatStreamRecovery } from './use-chat-stream-recovery';
import { useChatReplyPlayback, type useChatVoiceReplies } from './use-chat-voice-replies';
import type { useMessageArrival } from './use-message-arrival';
import type { useChatVoice } from './useChatVoice';
import type { useUnreadChats } from './useUnreadChats';

export type ChatStreamOptions = {
  ownsChat?: (chatId: number) => boolean;
  companion?: boolean;
  t: TFunction;
  userId?: number;
  desktopView: ReturnType<typeof useDesktopChatView>;
  viewChatIdRef: RefObject<number | null>;
  streams: RoomStreamState;
  history: ReturnType<typeof useChatHistory>;
  delivery: ReturnType<typeof useChatDelivery>;
  library: ReturnType<typeof useChatLibrary>;
  models: Pick<ReturnType<typeof useChatModels>, 'loadModelConfiguration'>;
  unread: Pick<ReturnType<typeof useUnreadChats>, 'markAsRead' | 'incrementUnread'>;
  voice: Pick<ReturnType<typeof useChatVoice>, 'conversationRef' | 'setWorkerReady'>;
  voiceReplies: ReturnType<typeof useChatVoiceReplies>;
  composerMountedRef: RefObject<boolean>;
  conversationCaptionRef: RefObject<HTMLDivElement | null>;
  variantSwitchBusyRef: RefObject<boolean>;
  captureSendOrigin: ReturnType<typeof useMessageArrival>;
  applyAvatarState: (state: SetDisplayStatePayload) => void;
  applyRoom: (room: api.ChatRoom) => void;
  handleIncomingDesktopAction: (action: api.DesktopActionPayload) => void;
  finishDiceRoll: (roll: number) => void;
};

function notifyAssistantResponse(messageId: number, chatId: number, text: string) {
  const body = cleanNotificationText(text);
  if (!body || messageId <= 0) return;
  showNativeNotification({ id: `message:${messageId}`, title: 'Chatter', body, chatId });
}

/** One room subscription per mounted desktop view, even as the selected chat changes. */
export function useChatStreams(options: ChatStreamOptions) {
  const {
    t,
    userId,
    desktopView,
    viewChatIdRef,
    streams,
    history,
    delivery,
    library,
    models,
    voice,
    voiceReplies,
    unread,
    variantSwitchBusyRef,
    conversationCaptionRef,
    captureSendOrigin,
    applyAvatarState,
    applyRoom,
    handleIncomingDesktopAction,
    finishDiceRoll,
  } = options;
  const viewChatId = desktopView.chatId;
  const { messageCache, setMessages, refreshContextTokens } = history;
  const {
    setSending,
    setTypingIdentity,
    setShowTyping,
    setStreamingState,
    setStreamingMsgId,
    pendingUserMessageIdByChatRef,
    clearSendWatchdog,
  } = delivery;
  const { promoteChat, loadChats } = library;
  const { loadModelConfiguration } = models;
  const { incrementUnread } = unread;
  const { conversationRef } = voice;
  const { liveVoice, cancelVoiceReply } = voiceReplies;
  const { syncLiveVoice, handleWorkerEvent, handleVoiceEnd, finishVoiceReply } =
    useChatReplyPlayback(options);
  useChatStreamRecovery(options, syncLiveVoice);

  // Manual agent trigger now runs server-side (POST /room/run): the server
  // streams room_agent_* events to every room reader, so the initiator's UI
  // is driven by the same onRoomEvent handler as everyone else's.
  const runRoomAgentSequence = useCallback(
    async (agentIds: number[]) => {
      if (!viewChatId || agentIds.length === 0) return;
      setSending(true);
      try {
        // The server enqueues and returns immediately; the run itself streams
        // via chat_agent_* events. Do NOT reset `sending` here — chat_queue_done
        // owns the reset (otherwise the stop button disappears mid-run).
        await api.runRoomAgents(viewChatId, agentIds);
      } catch (error) {
        console.error('Failed to run room agents:', error);
        toast.error(t('auth.error.generic'));
        setSending(false);
      }
    },
    [viewChatId, t, setSending],
  );

  const onRoomEvent = useEffectEvent((event: api.RoomEvent) => {
    if (options.ownsChat && !options.ownsChat(event.chat_id)) return;
    if (event.type === 'chat_pending_messages_changed') return;
    if (
      event.type === 'chat_conversation_worker_ready' ||
      event.type === 'chat_conversation_worker_consumed' ||
      event.type === 'chat_conversation_worker_delivery' ||
      event.type === 'chat_conversation_worker_delivery_failed'
    ) {
      handleWorkerEvent(event);
      return;
    }
    // The newspaper reader's temporary chat is invisible to the main UI: no
    // unread badges, no native notifications, no stream bookkeeping. The
    // reader consumes its events through api.subscribeRoomEvents().
    if (api.isNewspaperChat(event.chat_id)) return;
    // Run before the active-chat guard: messages in background rooms count too.
    if (
      event.type === 'chat_user_message_saved' ||
      event.type === 'room_user_message' ||
      (event.type === 'chat_agent_done' && event.result?.message_id)
    ) {
      promoteChat(event.chat_id);
    }
    clearSendWatchdog(event.chat_id);
    const frame = streams.track(event);
    if (!frame) return;
    const { stream, regeneration, snapshot: accumulatedStream, failedSnapshot } = frame;

    if (event.type === 'chat_queue_done' || event.type === 'chat_agent_error')
      handleVoiceEnd(event);
    if (event.type === 'chat_agent_done' && event.result?.preferred_model_reset) {
      void loadModelConfiguration();
      const notice = event.result.model_fallback_notice;
      if (notice) {
        toast.info(notice);
        showNativeNotification({
          id: `model-selection-reset:${event.owner_user_id}:${event.result.message_id || Date.now()}`,
          title: 'Chatter',
          body: notice,
          chatId: event.chat_id,
        });
      }
    }

    updateChatCache(messageCache, event, userId, variantSwitchBusyRef.current);
    if (event.chat_id !== viewChatIdRef.current) {
      // Requests still belong to the chat after its pane has been closed.
      if (event.type === 'chat_desktop_action' &&
          (event.action.endsWith('_confirmation') || event.action.startsWith('suggest_'))) {
        handleIncomingDesktopAction(event as api.DesktopActionPayload);
      }
      // Background run finished in another chat: light the unread badge
      // (same as scheduled tasks) and push a native notification with the
      // bot's reply preview. Aborted runs with nothing saved are ignored.
      if (event.type === 'chat_agent_done') {
        const res = event.result ?? {};
        if (!(res.aborted && !res.message_id)) {
          incrementUnread(event.chat_id);
          if (res.message_id)
            notifyAssistantResponse(res.message_id, event.chat_id, res.reply_text ?? '');
        }
      }
      return;
    }
    if (
      accumulatedStream &&
      event.stream_id === accumulatedStream.stream_id &&
      (event.type === 'chat_agent_start' || Number.isSafeInteger(event.sequence))
    ) {
      syncLiveVoice(event.chat_id, accumulatedStream);
    }
    switch (event.type) {
      case 'room_members_updated': {
        // Someone joined or left — refresh the room (members + shared agents).
        void api
          .getChatRoom(event.chat_id)
          .then(({ room }) => {
            if (viewChatIdRef.current === event.chat_id) applyRoom(room);
          })
          .catch((error) => console.error('Failed to refresh room members:', error));
        break;
      }
      case 'room_user_message':
      case 'chat_user_message_saved':
      case 'room_message_deleted':
      case 'room_message_edited':
      case 'chat_subagent_trace':
      case 'chat_conversation_playback_interrupted':
      case 'room_message_variant_changed':
        applyMessageChange(event, {
          userId,
          viewId: desktopView.viewId,
          pending: pendingUserMessageIdByChatRef.current,
          stream,
          variantSwitchBusy: variantSwitchBusyRef.current,
          callChatId: conversationRef.current?.chatId,
          onVoiceMessage: (id) => captureSendOrigin(id, conversationCaptionRef.current),
          setMessages,
        });
        break;
      case 'chat_agent_start': {
        if (!stream) break;
        // Show the "typing" dots first; the assistant bubble is created lazily
        // on the first piece of streamed activity. During regeneration the old
        // bubble owns this waiting state while its text contracts.
        setShowTyping(!regeneration);
        setTypingIdentity(
          regeneration ? null : { name: stream.promptName, imageUrl: stream.promptImageUrl },
        );
        setSending(true);
        setStreamingState('idle');
        setStreamingMsgId(stream.tempId);
        break;
      }
      case 'chat_agent_token':
      case 'chat_agent_reasoning':
      case 'chat_intuition':
      case 'chat_intermediate':
      case 'chat_tool_status': {
        if (!stream) break;
        if (
          event.type === 'chat_intuition' &&
          (!event.snapshot || event.stream_id !== stream.streamId)
        )
          break;
        if (event.type === 'chat_agent_token') setStreamingState('content');
        if (event.type === 'chat_agent_reasoning')
          setStreamingState((state) => (state === 'idle' ? 'reasoning' : state));
        setShowTyping(false);
        setTypingIdentity(null);
        setMessages((prev) =>
          applyStreamActivity(prev, stream, event, accumulatedStream, regeneration),
        );
        break;
      }
      case 'chat_desktop_action': {
        if (event.action === 'execute_macro' && event.value?.commands) {
          window.electronAPI?.executeCommands(event.value.commands).catch(console.error);
        }
        handleIncomingDesktopAction(event as api.DesktopActionPayload);
        break;
      }
      case 'chat_display_state': {
        applyAvatarState(event as SetDisplayStatePayload);
        break;
      }
      case 'chat_map_update': {
        openTool('map');
        dispatchMapData(event as typeof event & MapData);
        break;
      }
      case 'chat_dice_roll': {
        finishDiceRoll(event.roll);
        break;
      }
      case 'chat_agent_done': {
        const tempId = stream?.tempId;
        const res = event.result ?? {};
        if (
          res.aborted &&
          liveVoice.current &&
          liveVoice.current.reply.streamId === event.stream_id
        )
          cancelVoiceReply(event.chat_id);
        // Stopped by a participant with nothing saved — drop the temp
        // bubble instead of replacing it with an empty id=0 message.
        if (res.aborted && !res.message_id) {
          if (tempId !== undefined) {
            setMessages((prev) =>
              res.connection_error
                ? prev.map((message) =>
                    message.id === tempId
                      ? interruptedMessage(message, res.connection_error)
                      : message,
                  )
                : prev.filter((message) => message.id !== tempId),
            );
          }
          if (regeneration) {
            setMessages((prev) =>
              prev.some((message) => message.id === regeneration.id)
                ? prev
                : [...prev, regeneration],
            );
          }
          setStreamingState('done');
          setStreamingMsgId(null);
          setShowTyping(false);
          break;
        }
        const finalMessage = completedChatMessage(event, messageCache);
        if (tempId !== undefined && finalMessage.work_log?.some(step => step.type === 'tool' && step.call.image_views?.length)) {
          finalMessage.streamRenderKey = tempId;
        }
        messageCache.accept(event.chat_id, finalMessage);
        finishVoiceReply(event, finalMessage);
        setMessages((prev) => {
          const withoutTemp =
            tempId === undefined ? prev : prev.filter((message) => message.id !== tempId);
          return withoutTemp.some((message) => message.id === finalMessage.id)
            ? withoutTemp.map((message) =>
                message.id === finalMessage.id ? finalMessage : message,
              )
            : [...withoutTemp, finalMessage];
        });
        // Pixel-art media becomes readable only after the assistant message
        // has been persisted and the image is associated with this chat.
        if (res.display_state?.mode === 'media' && res.display_state.media_url) {
          applyAvatarState(res.display_state);
        }
        setStreamingState('done');
        setStreamingMsgId(null);
        setShowTyping(false);
        setTypingIdentity(null);
        if (res.message_id)
          notifyAssistantResponse(res.message_id, event.chat_id, finalMessage.content);
        refreshContextTokens(event.chat_id);
        break;
      }
      case 'chat_agent_error': {
        if (library.clearPendingActivity(event.chat_id)) void loadChats();
        const updating = event.error === 'server_update_in_progress';
        const error = updating
          ? t('chat.desktopConnection.updating')
          : storageAttachmentErrorCodes.includes(event.error) ? t(`attach.error.${event.error}`)
          : (event.message ?? t('chat.room.agentError', { error: event.error }));
        if (stream) {
          setMessages((prev) => {
            const existing = prev.find((message) => message.id === stream.tempId);
            const partial: ChatPageMessage = interruptedMessage(
              {
                ...(existing ?? {
                  id: stream.tempId,
                  role: 'assistant',
                  content: failedSnapshot?.content ?? '',
                  reasoning_content: failedSnapshot?.reasoning_content ?? null,
                  work_log: failedSnapshot?.work_log,
                  intermediate_messages: failedSnapshot?.intermediate_messages,
                  created_at: failedSnapshot?.created_at ?? Math.floor(Date.now() / 1000),
                  prompt_name: stream.promptName,
                  prompt_image_url: stream.promptImageUrl,
                }),
              },
              error,
            );
            return existing
              ? prev.map((message) => (message.id === stream.tempId ? partial : message))
              : [...prev, partial];
          });
        }
        if (regeneration) {
          setMessages((prev) =>
            prev.some((message) => message.id === regeneration.id) ? prev : [...prev, regeneration],
          );
        }
        setSending(false);
        setStreamingState('done');
        setStreamingMsgId(null);
        setShowTyping(false);
        setTypingIdentity(null);
        if (updating) toast.info(error, updateNoticeOptions);
        else toast.error(error);
        break;
      }
      case 'chat_queue_done': {
        setSending(false);
        setShowTyping(false);
        setTypingIdentity(null);
        setStreamingState('done');
        setStreamingMsgId(null);
        break;
      }
    }
  });
  useEffect(() => api.subscribeRoomEvents((event) => onRoomEvent(event)), []);
  return { runRoomAgentSequence };
}
