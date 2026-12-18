import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useChatFind } from '../components/ChatFindBar';
import type { ChatMessagesScrollHandle } from '../components/ChatMessagesScroll';
import * as api from './api';
import type { ChatMessageCache } from './chat-message-cache';
import type { ChatPageMessage } from './chat-message-events';
import { useDesktopChatValue, type useDesktopChatView } from './desktop-chat-view';
import type { MessageLink } from './message-links';
import { getRenderPerfBudget, getRenderPerfStep } from './renderPerf';
import { useChatContextTokens } from './use-chat-models';

const MESSAGE_PAGE_SIZE = 50;
const MESSAGE_JUMP_PAGE_SIZE = 100;
/**
 * Minimum number of messages always shown, regardless of character budget.
 */
const MIN_VISIBLE_MESSAGES = 8;

type Options = {
  desktopView: ReturnType<typeof useDesktopChatView>;
  messageCache: ChatMessageCache;
  openOtherChat?: (link: MessageLink) => Promise<void>;
  jumpToPane: (id: number, messageId?: number, query?: string) => boolean;
  sending: boolean;
  viewChatIdRef: RefObject<number | null>;
  chatSelectionVersionRef: RefObject<number>;
  removeTab: (id: number) => void;
};

/** History is scoped to this view. Only persisted messages enter the shared query cache. */
export function useChatHistory({
  desktopView,
  messageCache,
  openOtherChat,
  jumpToPane,
  sending,
  viewChatIdRef,
  chatSelectionVersionRef,
  removeTab,
}: Options) {
  const { t } = useTranslation();
  const { controller, chatId: viewChatId, select: setViewChatId } = desktopView;
  const [messages, setMessages] = useDesktopChatValue<ChatPageMessage[]>(
    desktopView,
    'messages',
    () => [],
  );
  const messagesRef = useRef<api.Message[]>(messages);
  messagesRef.current = messages;
  const { contextTokens, contextSummary, setContextSummary, refreshContextTokens } =
    useChatContextTokens(desktopView);

  const prefetchChat = useCallback(
    (chatId: number) => {
      const current = api.getWebSocketConnectionState();
      if (current.status === 'connected' && !current.serverUpdating) {
        void messageCache.prefetch(chatId, MESSAGE_PAGE_SIZE, api.getMessages);
      }
    },
    [messageCache],
  );
  const messageCacheRef = useRef(messageCache);
  messageCacheRef.current = messageCache;
  const messagesChatIdRef = useRef<number | null>(null);

  const [loadingMessages, setLoadingMessages] = useDesktopChatValue(
    desktopView,
    'loadingMessages',
    () => false,
  );
  const historyReady =
    viewChatId !== null && messagesChatIdRef.current === viewChatId && !loadingMessages;
  const [loadingOlderMessages, setLoadingOlderMessages] = useDesktopChatValue(
    desktopView,
    'loadingOlderMessages',
    () => false,
  );
  const [olderMessagesError, setOlderMessagesError] = useDesktopChatValue(
    desktopView,
    'olderMessagesError',
    () => false,
  );
  const olderMessagesRequestRef = useRef<object | null>(null);
  useLayoutEffect(() => {
    olderMessagesRequestRef.current = null;
    setLoadingOlderMessages(false);
    setOlderMessagesError(false);
    return () => {
      olderMessagesRequestRef.current = null;
    };
  }, [viewChatId, setLoadingOlderMessages, setOlderMessagesError]);
  const [hasMoreMessages, setHasMoreMessages] = useDesktopChatValue(
    desktopView,
    'hasMoreMessages',
    () => false,
  );
  /**
   * Бюджет символов для ленивого рендеринга ленты.
   * Базовое значение берётся из настроек (low / medium / high).
   * При прокрутке к началу бюджет увеличивается порциями.
   * Сбрасывается при смене чата.
   */
  const [charBudget, setCharBudget] = useDesktopChatValue(desktopView, 'charBudget', () =>
    getRenderPerfBudget(),
  );

  const messagesScrollRef = useRef<ChatMessagesScrollHandle>(null);
  const pendingMessageJumpRef = useRef<{
    chatId: number;
    messageId: number;
    query?: string;
    onMissing?: () => void;
  } | null>(null);
  const suppressNextMessageAutoScrollRef = useRef(false);
  const searchHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<number | null>(null);
  const [highlightedMessageQuery, setHighlightedMessageQuery] = useState('');
  const [messageJumpVersion, setMessageJumpVersion] = useState(0);

  useEffect(() => {
    messagesChatIdRef.current = null;
  }, [messageCache]);

  useEffect(() => {
    if (viewChatId !== null && messagesChatIdRef.current === viewChatId && !sending) {
      messageCache.remember(viewChatId, messages, hasMoreMessages, charBudget);
    }
  }, [viewChatId, messages, hasMoreMessages, charBudget, sending, messageCache]);

  const loadMessages = useCallback(
    async (chatId: number, valid: () => boolean = () => true) => {
      // A → B → A may leave outstanding requests for the same ID but a different selection.
      const selection = controller.getSnapshot();
      const view = controller.capture();
      const isCurrent = () =>
        valid() &&
        view.current() &&
        controller.getSnapshot() === selection &&
        viewChatIdRef.current === chatId &&
        messageCacheRef.current === messageCache;
      if (!isCurrent() || selection.chatId !== chatId) return;

      const cached = messageCache.read(chatId);
      if (messagesChatIdRef.current !== chatId) {
        messagesChatIdRef.current = chatId;
        suppressNextMessageAutoScrollRef.current = true;
        setMessages(cached ? messageCache.project(chatId, cached.messages) : []);
        setHasMoreMessages(cached?.hasMore ?? false);
      }
      const revision = messageCache.revision(chatId);
      setLoadingMessages(!cached);
      setContextSummary(null);
      // Reset character budget — each chat starts with a fresh budget
      setCharBudget(cached?.renderBudget ?? getRenderPerfBudget());
      try {
        const pendingJump =
          pendingMessageJumpRef.current?.chatId === chatId ? pendingMessageJumpRef.current : null;
        const pageSize = pendingJump ? MESSAGE_JUMP_PAGE_SIZE : MESSAGE_PAGE_SIZE;
        let offset = 0;
        let res =
          pendingJump || cached
            ? await api.getMessages(chatId, pageSize, offset)
            : await messageCache.loadFirstPage(chatId, pageSize, api.getMessages, isCurrent);
        let loadedMessages = res.messages;
        const variants = res.variants ?? [];
        let lastBatchSize = res.messages.length;

        // The messages endpoint pages by descending ID, with each page returned oldest first.
        while (
          isCurrent() &&
          (pendingJump
            ? pendingMessageJumpRef.current === pendingJump &&
              loadedMessages[0]?.id > pendingJump.messageId
            : loadedMessages.length < (cached?.messages.length ?? 0)) &&
          lastBatchSize === pageSize
        ) {
          offset += lastBatchSize;
          res = await api.getMessages(chatId, pageSize, offset);
          lastBatchSize = res.messages.length;
          loadedMessages = [...res.messages, ...loadedMessages];
        }

        if (!isCurrent() || revision !== messageCache.revision(chatId)) return;
        if (pendingJump && pendingMessageJumpRef.current === pendingJump) {
          const targetIndex = loadedMessages.findIndex(
            (message) => message.id === pendingJump.messageId,
          );
          if (targetIndex >= 0) {
            const charsThroughTarget = loadedMessages
              .slice(targetIndex)
              .reduce((sum, message) => sum + (message.content?.length ?? 0), 0);
            setCharBudget(
              Math.max(getRenderPerfBudget(), charsThroughTarget + getRenderPerfStep()),
            );
          } else {
            pendingMessageJumpRef.current = null;
            pendingJump.onMissing?.();
          }
        }

        messageCache.receiveVariants(chatId, variants);
        loadedMessages = messageCache.project(chatId, loadedMessages);
        messageCache.remember(chatId, loadedMessages, lastBatchSize === pageSize);
        messagesChatIdRef.current = chatId;
        suppressNextMessageAutoScrollRef.current = true;
        setMessages(loadedMessages);
        setHasMoreMessages(lastBatchSize === pageSize);
        refreshContextTokens(chatId);
      } catch (err) {
        if (!isCurrent()) return;
        console.error('Failed to load messages:', err);
        if (err instanceof api.ApiError && [403, 404].includes(err.status)) {
          removeTab(chatId);
          setViewChatId(null);
          setMessages([]);
        }
      } finally {
        if (isCurrent()) setLoadingMessages(false);
      }
    },
    [
      controller,
      viewChatIdRef,
      removeTab,
      refreshContextTokens,
      setContextSummary,
      messageCache,
      setViewChatId,
      setMessages,
      setLoadingMessages,
      setHasMoreMessages,
      setCharBudget,
    ],
  );

  const loadOlderMessages = useCallback(async () => {
    if (
      !viewChatId ||
      loadingMessages ||
      loadingOlderMessages ||
      !hasMoreMessages ||
      olderMessagesRequestRef.current ||
      messagesChatIdRef.current !== viewChatId
    )
      return;
    const chatId = viewChatId;
    const request = {};
    olderMessagesRequestRef.current = request;
    const isCurrent = () =>
      olderMessagesRequestRef.current === request && viewChatIdRef.current === chatId;
    setLoadingOlderMessages(true);
    setOlderMessagesError(false);
    try {
      const res = await api.getMessages(chatId, MESSAGE_PAGE_SIZE, messages.length);
      if (!isCurrent()) return;
      setHasMoreMessages(res.messages.length === MESSAGE_PAGE_SIZE);
      if (res.messages.length > 0) {
        const loadedChars = res.messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
        setCharBudget((prev) => prev + loadedChars + getRenderPerfStep());
        suppressNextMessageAutoScrollRef.current = true;
        setMessages((prev) => {
          const existing = new Set(prev.map((message) => message.id));
          const older = res.messages.filter((message) => !existing.has(message.id));
          return older.length ? [...older, ...prev] : prev;
        });
      }
    } catch (err) {
      if (!isCurrent()) return;
      setOlderMessagesError(true);
      console.error('Failed to load older messages:', err);
    } finally {
      if (isCurrent()) {
        olderMessagesRequestRef.current = null;
        setLoadingOlderMessages(false);
      }
    }
  }, [
    viewChatId,
    loadingMessages,
    loadingOlderMessages,
    hasMoreMessages,
    messages.length,
    setMessages,
    setLoadingOlderMessages,
    setOlderMessagesError,
    setHasMoreMessages,
    setCharBudget,
  ]);

  /** Promoted newspaper chats keep model-payload rows ([ACTIVE_VIEW] /
   *  [NEWSPAPER CONTEXT ...]) in history — never shown as conversation. */
  const displayMessages = useMemo<ChatPageMessage[]>(
    () =>
      messages.filter(
        (message) =>
          !message.content?.startsWith('[ACTIVE_VIEW]') &&
          !message.content?.startsWith('[NEWSPAPER CONTEXT'),
      ),
    [messages],
  );

  // Keep the newest messages visible even when their total exceeds the budget.
  const visibleMessages = useMemo<ChatPageMessage[]>(() => {
    if (displayMessages.length <= MIN_VISIBLE_MESSAGES) return displayMessages;
    let sumChars = 0;
    let cutIndex = displayMessages.length;
    for (let i = displayMessages.length - 1; i >= 0; i--) {
      const len = displayMessages[i].content?.length ?? 0;
      const withinMin = i >= displayMessages.length - MIN_VISIBLE_MESSAGES;
      if (!withinMin && sumChars + len > charBudget) {
        cutIndex = i + 1;
        break;
      }
      sumChars += len;
      cutIndex = i;
    }
    return displayMessages.slice(Math.max(0, cutIndex));
  }, [displayMessages, charBudget]);

  const contextSummaryInsertMessageId = useMemo(() => {
    if (!contextSummary || visibleMessages.length === 0) return null;
    return (
      visibleMessages.find(
        (message) =>
          typeof message.timeline_index === 'number' &&
          message.timeline_index > contextSummary.through_timeline_index,
      )?.id ?? visibleMessages[0].id
    );
  }, [contextSummary, visibleMessages]);

  useLayoutEffect(() => {
    const pendingJump = pendingMessageJumpRef.current;
    if (!pendingJump || pendingJump.chatId !== viewChatId) return;
    if (!visibleMessages.some((message) => message.id === pendingJump.messageId)) return;
    if (!messagesScrollRef.current?.scrollToMessage(pendingJump.messageId)) return;

    suppressNextMessageAutoScrollRef.current = true;
    pendingMessageJumpRef.current = null;
    setHighlightedMessageId(pendingJump.messageId);
    setHighlightedMessageQuery(pendingJump.query ?? '');
    if (searchHighlightTimerRef.current) clearTimeout(searchHighlightTimerRef.current);
    searchHighlightTimerRef.current = setTimeout(() => {
      setHighlightedMessageId((current) => (current === pendingJump.messageId ? null : current));
      setHighlightedMessageQuery('');
      searchHighlightTimerRef.current = null;
    }, 2400);
  }, [viewChatId, messageJumpVersion, visibleMessages]);

  /** How many messages are hidden (not rendered in DOM) beyond visibleMessages. */
  const hiddenMessagesCount = displayMessages.length - visibleMessages.length;

  /** Reveal cached history before requesting another server page. */
  const showMoreHidden = useCallback(() => {
    if (hiddenMessagesCount > 0) {
      // Always reveal at least one message, even when it exceeds an entire budget step.
      const nextMessageIndex = hiddenMessagesCount - 1;
      const charsThroughNext = displayMessages
        .slice(nextMessageIndex)
        .reduce((sum, message) => sum + (message.content?.length ?? 0), 0);
      setCharBudget((prev) => Math.max(prev + getRenderPerfStep(), charsThroughNext));
    } else {
      void loadOlderMessages();
    }
  }, [displayMessages, hiddenMessagesCount, loadOlderMessages, setCharBudget]);

  const clearSearchHighlight = useCallback(() => {
    if (searchHighlightTimerRef.current) {
      clearTimeout(searchHighlightTimerRef.current);
      searchHighlightTimerRef.current = null;
    }
    setHighlightedMessageId(null);
    setHighlightedMessageQuery('');
  }, []);

  const jumpToCurrentChatMessage = useCallback(
    (messageId: number, onMissing?: () => void, query?: string) => {
      const chatId = viewChatIdRef.current;
      if (chatId === null) return;

      pendingMessageJumpRef.current = { chatId, messageId, onMissing, query };
      setHighlightedMessageId(null);
      setHighlightedMessageQuery('');

      const currentMessages = messagesRef.current;
      const targetIndex = currentMessages.findIndex((message) => message.id === messageId);
      if (targetIndex < 0) {
        void loadMessages(chatId);
        return;
      }

      const charsThroughTarget = currentMessages
        .slice(targetIndex)
        .reduce((sum, message) => sum + (message.content?.length ?? 0), 0);
      setCharBudget((current) => Math.max(current, charsThroughTarget + getRenderPerfStep()));
      setMessageJumpVersion((current) => current + 1);
    },
    [loadMessages, setCharBudget, viewChatIdRef],
  );

  const openMessageLink = useCallback(
    async (link: MessageLink) => {
      if (link.kind === 'file') {
        const shown = await window.electronAPI?.showMessageFile?.(link.url).catch(() => false);
        if (!shown) toast.error(t('chat.messageLinks.fileUnavailable'));
        return;
      }

      const originChatId = viewChatIdRef.current;
      const request = ++chatSelectionVersionRef.current;
      const onMissing = () => toast.error(t('chat.messageLinks.messageUnavailable'));
      if (originChatId === link.chatId) {
        if (link.messageId !== undefined) jumpToCurrentChatMessage(link.messageId, onMissing);
        return;
      }
      if (jumpToPane(link.chatId, link.messageId)) return;
      if (openOtherChat) return openOtherChat(link);

      const isCurrent = () =>
        request === chatSelectionVersionRef.current && viewChatIdRef.current === originChatId;
      try {
        await api.getChatFolders({}, undefined, link.chatId);
        if (!isCurrent()) return;
        pendingMessageJumpRef.current =
          link.messageId === undefined
            ? null
            : { chatId: link.chatId, messageId: link.messageId, onMissing };
        setViewChatId(link.chatId);
      } catch {
        if (isCurrent()) toast.error(t('chat.messageLinks.chatUnavailable'));
      }
    },
    [chatSelectionVersionRef, jumpToCurrentChatMessage, jumpToPane, openOtherChat, t, setViewChatId, viewChatIdRef],
  );

  const chatFind = useChatFind(
    desktopView.controller,
    jumpToCurrentChatMessage,
    clearSearchHighlight,
  );

  useEffect(
    () => () => {
      if (searchHighlightTimerRef.current) clearTimeout(searchHighlightTimerRef.current);
    },
    [],
  );

  return {
    messages,
    messagesRef,
    setMessages,
    messagesChatIdRef,
    messageCache,
    messageCacheRef,
    loadingMessages,
    historyReady,
    prefetchChat,
    loadMessages,
    loadOlderMessages,
    hasMoreMessages,
    loadingOlderMessages,
    olderMessagesError,
    visibleMessages,
    hiddenMessagesCount,
    showMoreHidden,
    contextTokens,
    contextSummary,
    contextSummaryInsertMessageId,
    refreshContextTokens,
    messagesScrollRef,
    suppressNextMessageAutoScrollRef,
    pendingMessageJumpRef,
    highlightedMessageId,
    setHighlightedMessageId,
    highlightedMessageQuery,
    chatFind,
    jumpToCurrentChatMessage,
    openMessageLink,
  };
}
