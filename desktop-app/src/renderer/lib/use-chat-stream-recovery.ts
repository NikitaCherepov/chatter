import { useCallback, useEffect, useEffectEvent, useRef } from 'react';
import * as api from './api';
import { cleanNotificationText, showNativeNotification } from './chat-notifications';
import type { ChatStreamOptions } from './use-chat-streams';
import type { useChatReplyPlayback } from './use-chat-voice-replies';

/** Reload the selected history and reconcile it with live events received while loading. */
export function useChatStreamRecovery(
  {
    t,
    desktopView,
    viewChatIdRef,
    streams,
    history,
    delivery,
    library,
    voice,
    voiceReplies,
    models,
    unread,
    ownsChat,
    companion,
  }: ChatStreamOptions,
  syncLiveVoice: ReturnType<typeof useChatReplyPlayback>['syncLiveVoice'],
) {
  const viewChatId = desktopView.chatId;
  const {
    messages,
    setMessages,
    messageCache,
    loadMessages,
    messagesScrollRef,
    historyReady,
    suppressNextMessageAutoScrollRef,
  } = history;
  const { setSending, setShowTyping, setTypingIdentity, setStreamingState, setStreamingMsgId } =
    delivery;
  const { conversationRef, setWorkerReady } = voice;
  const { liveVoice, cancelVoiceReply } = voiceReplies;
  const { chatsRef, loadChats, promoteChat } = library;
  const { markAsRead, incrementUnread } = unread;
  const prevMsgCountRef = useRef(0);

  const restoreRoomStream = useCallback(
    (chatId: number) => {
      if (viewChatIdRef.current !== chatId) return;
      const resumed = streams.resume(chatId);
      if (!resumed) return;
      const { snapshot, tempId, original } = resumed;
      setSending(true);
      setStreamingMsgId(tempId);
      setStreamingState(
        snapshot.content ? 'content' : snapshot.reasoning_content ? 'reasoning' : 'idle',
      );
      const hasActivity = Boolean(
        snapshot.content ||
        snapshot.reasoning_content ||
        snapshot.tool_status ||
        snapshot.work_log?.length ||
        snapshot.subagents?.length ||
        snapshot.intuition,
      );
      const typing = !hasActivity && !original;
      setShowTyping(typing);
      setTypingIdentity(
        typing
          ? { name: snapshot.prompt_name || 'Chatter', imageUrl: snapshot.prompt_image_url ?? null }
          : null,
      );
      if (!hasActivity) return;
      suppressNextMessageAutoScrollRef.current = true;
      setMessages((previous) => {
        const messages = previous.filter(
          (message) => message.id !== tempId && message.id !== snapshot.regenerate_message_id,
        );
        return [
          ...messages,
          {
            id: tempId,
            role: 'assistant',
            content: snapshot.content,
            reasoning_content: snapshot.reasoning_content || null,
            tool_status: snapshot.tool_status,
            intermediate_messages: snapshot.intermediate_messages,
            work_log: snapshot.work_log,
            created_at: snapshot.created_at,
            agent_id: snapshot.agent_id,
            prompt_id: snapshot.prompt_id ?? null,
            prompt_name: snapshot.prompt_name ?? null,
            prompt_image_url: snapshot.prompt_image_url ?? null,
            streamingIntuition: snapshot.intuition,
            subagents: snapshot.subagents,
          },
        ];
      });
    },
    [
      streams,
      viewChatIdRef,
      setSending,
      setStreamingMsgId,
      setStreamingState,
      setShowTyping,
      setTypingIdentity,
      suppressNextMessageAutoScrollRef,
      setMessages,
    ],
  );

  useEffect(() => {
    if (viewChatId) {
      prevMsgCountRef.current = 0;
      markAsRead(viewChatId);
    }
    // Background queues survive navigation. Only the selected chat can block its composer.
    setSending(viewChatId !== null && streams.active.has(viewChatId));
    // Reload persisted history, then restore the current response from status.
    setShowTyping(false);
    setTypingIdentity(null);
    setStreamingState('idle');
    setStreamingMsgId(null);
    let request = 0,
      disposed = false;
    const sync = async () => {
      if (viewChatId === null) return;
      const chatId = viewChatId,
        currentRequest = ++request;
      const valid = () =>
        !disposed && currentRequest === request && viewChatIdRef.current === chatId;
      const beforeLoad = streams.revision(chatId);
      const beforeHistory = messageCache.revision(chatId);
      await loadMessages(chatId, valid);
      if (!valid()) return;
      restoreRoomStream(chatId);
      const beforeStatus = streams.revision(chatId);
      try {
        const voiceSession = conversationRef.current;
        const workerRevision = voiceSession?.workerRevision;
        const status = await api.getRoomStreamStatus(chatId, desktopView.viewId);
        if (!valid()) return;
        if (
          voiceSession?.chatId === chatId &&
          conversationRef.current === voiceSession &&
          workerRevision === voiceSession.workerRevision
        ) {
          const reports =
            status.conversation_worker_reports_ready ??
            (status.conversation_worker_ready ? [status.conversation_worker_ready] : []);
          if (!status.active) voiceSession.delivery = undefined;
          setWorkerReady(
            reports
              .filter((report) => !report.view_id || report.view_id === desktopView.viewId)
              .map((report) => report.worker_id),
          );
        }
        const changed = beforeStatus !== streams.revision(chatId);
        const cached = streams.buffer(chatId);
        if (status.stream && (!changed || cached?.streamId === status.stream.stream_id)) {
          syncLiveVoice(chatId, streams.restore(chatId, status.stream));
          if (beforeHistory !== messageCache.revision(chatId)) await loadMessages(chatId, valid);
          if (valid()) restoreRoomStream(chatId);
        } else if (!changed) {
          setSending(status.active);
          if (!status.active) {
            if (liveVoice.current?.chatId === chatId && !liveVoice.current.finished)
              cancelVoiceReply(chatId);
            streams.clear(chatId);
            setShowTyping(false);
            setTypingIdentity(null);
            setStreamingState('idle');
            setStreamingMsgId(null);
            // A done event may have arrived while history was being fetched.
            if (beforeLoad !== beforeStatus || cached) {
              await loadMessages(chatId, valid);
              if (valid()) restoreRoomStream(chatId);
            }
          }
        }
      } catch {
        /* Existing live events keep working if status is unavailable. */
      }
    };
    void sync();
    const unsubscribe = api.onWebSocketConnect(() => {
      void sync();
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [
    viewChatId,
    viewChatIdRef,
    desktopView.viewId,
    messageCache,
    loadMessages,
    restoreRoomStream,
    markAsRead,
    conversationRef,
    setWorkerReady,
    liveVoice,
    cancelVoiceReply,
    syncLiveVoice,
    streams,
    setSending,
    setShowTyping,
    setTypingIdentity,
    setStreamingState,
    setStreamingMsgId,
  ]);

  // Scheduled tasks and other clients can both update a chat outside the pages loaded locally.
  const refreshExternalChat = useEffectEvent((chatId: number, countUnread: boolean) => {
    if (ownsChat && !ownsChat(chatId)) return;
    if (chatsRef.current.some((chat) => chat.id === chatId)) promoteChat(chatId);
    else void loadChats();
    messageCache.changed(chatId);
    if (chatId === viewChatId) void loadMessages(chatId);
    else if (countUnread) incrementUnread(chatId);
  });

  const onTaskResult = useEffectEvent((chatId: number, text: string, newChat: boolean) => {
    if (ownsChat && !ownsChat(chatId)) return;
    const body = cleanNotificationText(text);
    if (body)
      showNativeNotification({
        id: `task:${chatId}:${Date.now()}`,
        title: t('chat.desktopNotifications.taskTitle'),
        body,
        chatId,
      });
    if (chatId) refreshExternalChat(chatId, true);
    else if (newChat) void loadChats();
  });

  const onBackendRestored = useEffectEvent(async () => {
    if (!companion) {
      void loadChats();
      void models.loadModelConfiguration();
    }
    const selection = desktopView.controller.getSnapshot();
    if (selection.chatId === null || selection.chatId !== viewChatId) return;
    const origin = desktopView.capture();
    await loadMessages(selection.chatId);
    if (origin.current() && desktopView.controller.getSnapshot() === selection)
      restoreRoomStream(selection.chatId);
  });

  useEffect(() => {
    const unsubscribeTasks = api.onTaskResult((data) =>
      onTaskResult(data.chat_id, data.text, data.is_new_chat),
    );
    const unsubscribeUpdates = api.onChatUpdated((data) =>
      refreshExternalChat(data.chat_id, data.phase === 'assistant'),
    );
    const unsubscribeBackend = api.onBackendRestored(() => {
      void onBackendRestored();
    });
    return () => {
      unsubscribeTasks();
      unsubscribeUpdates();
      unsubscribeBackend();
    };
  }, []);

  useEffect(() => {
    // Don't consume the history scroll guard on the empty render before cached messages arrive.
    if (!historyReady) return;
    if (suppressNextMessageAutoScrollRef.current) {
      suppressNextMessageAutoScrollRef.current = false;
      prevMsgCountRef.current = messages.length;
      return;
    }
    if (messages.length > prevMsgCountRef.current) {
      messagesScrollRef.current?.scrollTo('end');
    }
    prevMsgCountRef.current = messages.length;
  }, [messages, historyReady, messagesScrollRef, suppressNextMessageAutoScrollRef]);
}
