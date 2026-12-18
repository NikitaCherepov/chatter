import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { TFunction } from 'i18next';
import * as api from './api';
import { useDesktopChatValue, type useDesktopChatView } from './desktop-chat-view';
import { interruptedMessage } from './room-stream-buffer';
import type { RoomStreamState } from './room-stream-state';
import type { useChatHistory } from './use-chat-history';

type TypingIdentity = { name: string; imageUrl: string | null } | null;

type DeliveryOptions = {
  t: TFunction;
  desktopView: ReturnType<typeof useDesktopChatView>;
  setSending: (value: boolean) => void;
  connectionStatus: api.WebSocketConnectionState['status'];
  streams: RoomStreamState;
  setMessages: ReturnType<typeof useChatHistory>['setMessages'];
  cancelVoiceReply: (chatId: number) => void;
};

/** Acknowledgements and timeouts are tracked per chat. UI flags belong to the current view. */
export function useChatDelivery({
  t,
  desktopView,
  connectionStatus,
  streams,
  setMessages,
  setSending,
  cancelVoiceReply,
}: DeliveryOptions) {
  const { chatId: viewChatId, controller } = desktopView;
  const [showTyping, setShowTyping] = useDesktopChatValue(desktopView, 'showTyping', () => false);
  const [typingIdentity, setTypingIdentity] = useDesktopChatValue<TypingIdentity>(
    desktopView,
    'typingIdentity',
    () => null,
  );
  const [streamingState, setStreamingState] = useDesktopChatValue<
    'idle' | 'reasoning' | 'content' | 'done'
  >(desktopView, 'streamingState', () => 'idle');
  const [streamingMsgId, setStreamingMsgId] = useDesktopChatValue<number | null>(
    desktopView,
    'streamingMsgId',
    () => null,
  );
  // Optimistic temp user-message id per chat, replaced when the server acks
  // the persisted message via chat_user_message_saved.
  const pendingUserMessageIdByChatRef = useRef(new Map<number, number>());
  // A missing acknowledgement must not leave the composer blocked.
  const sendWatchdogTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const clearSendWatchdog = useCallback((chatId: number) => {
    const timer = sendWatchdogTimersRef.current.get(chatId);
    if (timer) {
      clearTimeout(timer);
      sendWatchdogTimersRef.current.delete(chatId);
    }
  }, []);
  useEffect(() => {
    const timers = sendWatchdogTimersRef.current;
    const pending = pendingUserMessageIdByChatRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      pending.clear();
    };
  }, [controller]);

  const resetDelivery = useCallback(() => {
    setSending(false);
    setShowTyping(false);
    setStreamingMsgId(null);
    setStreamingState('done');
  }, [setSending, setShowTyping, setStreamingMsgId, setStreamingState]);

  const armSendWatchdog = useCallback(
    (chatId: number) => {
      clearSendWatchdog(chatId);
      sendWatchdogTimersRef.current.set(
        chatId,
        setTimeout(() => {
          sendWatchdogTimersRef.current.delete(chatId);
          if (['reconnecting', 'connecting'].includes(api.getWebSocketConnectionState().status)) {
            armSendWatchdog(chatId);
            return;
          }
          // Queued behind an active run for this chat — wait another cycle.
          if (streams.agent(chatId) || streams.active.has(chatId)) {
            armSendWatchdog(chatId);
            return;
          }
          cancelVoiceReply(chatId);
          const pendingTempId = pendingUserMessageIdByChatRef.current.get(chatId);
          pendingUserMessageIdByChatRef.current.delete(chatId);
          streams.clear(chatId);
          if (controller.getSnapshot().chatId !== chatId) return;
          if (pendingTempId !== undefined) {
            setMessages((prev) => prev.filter((message) => message.id !== pendingTempId));
          }
          resetDelivery();
          toast.error(t('chat.connectionLostBeforeSend'));
        }, 25000),
      );
    },
    [controller, streams, cancelVoiceReply, clearSendWatchdog, t, setMessages, resetDelivery],
  );

  useEffect(() => {
    if (connectionStatus !== 'failed' || viewChatId === null) return;
    cancelVoiceReply(viewChatId);
    clearSendWatchdog(viewChatId);
    const stream = streams.agent(viewChatId);
    if (!stream && !streams.active.has(viewChatId)) return;
    if (stream)
      setMessages((previous) =>
        previous.map((message) =>
          message.id === stream.tempId
            ? interruptedMessage(message, t('chat.desktopConnection.failed'))
            : message,
        ),
      );
    resetDelivery();
  }, [
    streams,
    connectionStatus,
    viewChatId,
    t,
    cancelVoiceReply,
    clearSendWatchdog,
    setMessages,
    resetDelivery,
  ]);

  const beginSend = useCallback(
    (chatId: number, message: api.Message, identity: TypingIdentity) => {
      setMessages((previous) => [...previous, message]);
      pendingUserMessageIdByChatRef.current.set(chatId, message.id);
      setSending(true);
      setTypingIdentity(identity);
      setShowTyping(true);
      armSendWatchdog(chatId);
    },
    [setMessages, setSending, setTypingIdentity, setShowTyping, armSendWatchdog],
  );

  // A late failure must not clear a newer send or an already acknowledged message.
  const reconcileSend = useCallback(
    (chatId: number, tempId: number, saved?: api.Message) => {
      if (pendingUserMessageIdByChatRef.current.get(chatId) !== tempId) return false;
      pendingUserMessageIdByChatRef.current.delete(chatId);
      clearSendWatchdog(chatId);
      setMessages((previous) => {
        if (!saved || previous.some((message) => message.id === saved.id)) {
          return previous.filter((message) => message.id !== tempId);
        }
        return previous.map((message) => (message.id === tempId ? saved : message));
      });
      resetDelivery();
      return true;
    },
    [clearSendWatchdog, setMessages, resetDelivery],
  );

  return {
    setSending,
    showTyping,
    setShowTyping,
    typingIdentity,
    setTypingIdentity,
    streamingState,
    setStreamingState,
    streamingMsgId,
    setStreamingMsgId,
    pendingUserMessageIdByChatRef,
    clearSendWatchdog,
    armSendWatchdog,
    beginSend,
    reconcileSend,
  };
}
