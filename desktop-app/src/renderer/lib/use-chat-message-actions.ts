import { useCallback, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { useChatDialogs } from '../components/ChatDialogs';
import * as api from './api';
import { canEditChatMessage } from './appearance-message-actions';
import type { ChatMessageCache } from './chat-message-cache';
import { useChatDraft, useDesktopChatValue, type useDesktopChatView } from './desktop-chat-view';
import { generateDocxBlob } from './markdownToDocx';
import { saveImageFile } from './saveImageFile';
import { ttsStop } from './tts';
import type { useChatHistory } from './use-chat-history';

type Options = {
  desktopView: ReturnType<typeof useDesktopChatView>;
  viewChatIdRef: RefObject<number | null>;
  userId?: number;
  history: Pick<
    ReturnType<typeof useChatHistory>,
    | 'messagesRef'
    | 'setMessages'
    | 'messageCache'
    | 'loadMessages'
    | 'refreshContextTokens'
    | 'messagesScrollRef'
  >;
  sending: boolean;
  ttsPlayingId: number | null;
  viewer: ReturnType<typeof useChatDialogs>['viewer'];
  closeMsgMenu: () => void;
  loadChats: () => Promise<void>;
  selectChat: (chatId: number) => Promise<void>;
};

/** The native message list, context menu and appearance shell share these actions. */
export function useChatMessageActions({
  desktopView,
  viewChatIdRef,
  userId,
  history,
  sending,
  ttsPlayingId,
  viewer,
  closeMsgMenu,
  loadChats,
  selectChat,
}: Options) {
  const { t } = useTranslation();
  const viewChatId = desktopView.chatId;
  const {
    messagesRef,
    setMessages,
    messageCache,
    loadMessages,
    refreshContextTokens,
    messagesScrollRef,
  } = history;
  const [editingMsgId, setEditingMsgId] = useState<number | null>(null);
  const editingDraft = useChatDraft();
  const [editingWidth, setEditingWidth] = useState<number>();
  const [openReasoningId, setOpenReasoningId] = useState<number | null>(null);
  const [openToolCallsId, setOpenToolCallsId] = useState<number | null>(null);
  const [forking, setForking] = useState(false);
  const [switchingVariantId, setSwitchingVariantId] = useDesktopChatValue<number | null>(
    desktopView,
    'switchingVariantId',
    () => null,
  );
  const variantSwitchBusyRef = useRef(false);

  const handleDeleteMessage = async (messageId: number) => {
    if (!viewChatId) return;
    closeMsgMenu();
    const removed = messagesRef.current.find((message) => message.id === messageId);
    if (!removed) return;
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
    try {
      await api.deleteMessage(viewChatId, messageId);
    } catch (err) {
      console.error('Failed to delete message:', err);
      if (viewChatIdRef.current !== viewChatId) return;
      // Restore only this row. History is ordered by ID, with pending messages at the end.
      setMessages((current) => {
        if (current.some((message) => message.id === messageId)) return current;
        const next = current.findIndex((message) => message.id > messageId || message.id < 0);
        return next < 0 ? [...current, removed] : current.toSpliced(next, 0, removed);
      });
    }
  };

  const handleStartEdit = (messageId: number) => {
    closeMsgMenu();
    const msg = messagesRef.current.find((m) => m.id === messageId);
    if (!msg) return;
    setEditingWidth(messagesScrollRef.current?.getMessageWidth(messageId));
    messagesScrollRef.current?.preservePosition(messageId);
    setEditingMsgId(messageId);
    editingDraft.set(msg.content);
  };

  const handleSaveEdit = useCallback(
    async (messageId: number, text?: string) => {
      const chatId = viewChatIdRef.current;
      if (!chatId || (text === undefined && editingMsgId !== messageId)) return;
      const trimmed = (text ?? editingDraft.read()).trim();
      if (!trimmed) return;
      const msg = messagesRef.current.find((m) => m.id === messageId);
      if (!msg || !canEditChatMessage(msg, userId) || msg.questionnaire_response) return;
      const variantIndex = msg.variant_index ?? 0;
      const oldContent = msg.content;
      messagesScrollRef.current?.preservePosition(messageId);
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, content: trimmed } : m)));
      setEditingMsgId(null);
      editingDraft.set('');
      try {
        const result = await api.editMessage(chatId, messageId, trimmed);
        if (viewChatIdRef.current === chatId && typeof result.token_count === 'number') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === messageId && (m.variant_index ?? 0) === variantIndex && m.content === trimmed
                ? { ...m, token_count: result.token_count }
                : m,
            ),
          );
        }
      } catch (err) {
        console.error('Failed to edit message:', err);
        if (viewChatIdRef.current === chatId)
          setMessages((prev) =>
            prev.map((m) =>
              m.id === messageId && (m.variant_index ?? 0) === variantIndex && m.content === trimmed
                ? { ...m, content: oldContent }
                : m,
            ),
          );
      }
    },
    [
      editingMsgId,
      editingDraft,
      userId,
      setMessages,
      messagesScrollRef,
      messagesRef,
      viewChatIdRef,
    ],
  );

  const handleCancelEdit = useCallback(() => {
    messagesScrollRef.current?.preservePosition(editingMsgId ?? undefined);
    setEditingMsgId(null);
    editingDraft.set('');
  }, [editingMsgId, editingDraft, messagesScrollRef]);

  const handleForkFromMessage = async (messageId: number) => {
    closeMsgMenu();
    if (!viewChatId || forking) return;
    setForking(true);
    try {
      const res = await api.forkChatFromMessage(viewChatId, messageId);
      await loadChats();
      selectChat(res.chat_id);
    } catch (err: any) {
      console.error('Failed to fork chat:', err);
      toast.error(
        err?.code === 'fork_not_allowed_in_shared_room'
          ? t('chat.message.branchNotAllowedInRoom')
          : t('chat.message.branchFailed'),
      );
    } finally {
      setForking(false);
    }
  };

  const handleActivateVariant = useCallback(
    async (messageId: number, variantIndex: number) => {
      if (!viewChatId || variantSwitchBusyRef.current || sending || variantIndex < 0) return;
      const chatId = viewChatId;
      const previous = messagesRef.current.find((message) => message.id === messageId);
      if (!previous || previous.variant_index === variantIndex) return;
      variantSwitchBusyRef.current = true;
      setSwitchingVariantId(messageId);
      let selection: ReturnType<ChatMessageCache['begin']> = null;
      try {
        selection = messageCache.begin(chatId, previous, variantIndex);
        if (!selection) {
          // Compatibility with a backend that did not preload variants yet.
          const result = await api.getMessages(chatId);
          messageCache.receiveVariants(chatId, result.variants ?? []);
          selection = messageCache.begin(chatId, previous, variantIndex);
        }
        if (selection && viewChatIdRef.current === chatId) {
          setMessages((prev) =>
            prev.map((item) => (item.id === messageId ? selection!.next : item)),
          );
        }
        if (ttsPlayingId === messageId) ttsStop();
        setOpenReasoningId(null);
        setOpenToolCallsId(null);
        const { message } = await api.activateMessageVariant(chatId, messageId, variantIndex);
        if (!selection && !message) {
          await loadMessages(chatId, () => viewChatIdRef.current === chatId);
        } else {
          const confirmed = selection ? messageCache.finish(selection, true, message) : message;
          if (confirmed && viewChatIdRef.current === chatId)
            setMessages((prev) => prev.map((item) => (item.id === messageId ? confirmed : item)));
        }
        if (viewChatIdRef.current === chatId) refreshContextTokens(chatId);
      } catch (error) {
        const restored = selection ? messageCache.finish(selection, false) : undefined;
        if (restored && viewChatIdRef.current === chatId)
          setMessages((prev) => prev.map((item) => (item.id === messageId ? restored : item)));
        console.error('Failed to activate message variant:', error);
        toast.error(t('chat.message.variantSwitchFailed'));
      } finally {
        variantSwitchBusyRef.current = false;
        setSwitchingVariantId(null);
      }
    },
    [
      viewChatId,
      viewChatIdRef,
      messagesRef,
      sending,
      ttsPlayingId,
      refreshContextTokens,
      t,
      messageCache,
      loadMessages,
      setMessages,
      setSwitchingVariantId,
    ],
  );

  const handleCopyMessage = useCallback(
    (messageId: number) => {
      const msg = messagesRef.current.find((m) => m.id === messageId);
      if (!msg) return;
      const copied = window.electronAPI?.writeClipboardText
        ? window.electronAPI.writeClipboardText(msg.content)
        : navigator.clipboard.writeText(msg.content);
      copied.then(
        () => toast.success(t('chat.toasts.copied')),
        () => toast.error(t('chat.toasts.copyFailed')),
      );
      closeMsgMenu();
    },
    [messagesRef, closeMsgMenu, t],
  );

  const handleDownloadDocx = async (messageId: number) => {
    const msg = messagesRef.current.find((m) => m.id === messageId);
    if (!msg) return;
    closeMsgMenu();
    try {
      const blob = await generateDocxBlob(msg.content);
      const buffer = await blob.arrayBuffer();
      const d = new Date();
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const result = await window.electronAPI?.saveFile(`message ${dateStr}.docx`, buffer);
      if (result && !result.canceled) {
        toast.success(t('chat.toasts.fileSaved'));
      }
    } catch (err) {
      console.error('Failed to export docx:', err);
      toast.error(t('chat.toasts.fileSaveFailed'));
    }
  };

  const handleSendToTelegram = async (messageId: number) => {
    closeMsgMenu();
    try {
      await api.sendMessageToTelegram(messageId);
      toast.success(t('chat.toasts.telegramSent'));
    } catch (err: any) {
      const error = err?.data?.error || err?.message || '';
      if (error === 'telegram_not_linked') {
        toast.error(t('chat.toasts.telegramNotLinked'));
      } else if (error === 'telegram_not_configured') {
        toast.error(t('chat.toasts.telegramNotConfigured'));
      } else {
        toast.error(t('chat.toasts.telegramSendFailed'));
      }
    }
  };

  const handleDeleteAttachment = useCallback(
    async (messageId: number, filename: string) => {
      if (!viewChatId) return;
      const target = messagesRef.current.find((message) => message.id === messageId);
      if (!target?.attachments) return;
      const index = target.attachments.findIndex((file) => file.filename === filename);
      if (index < 0) return;
      const removed = target.attachments[index];
      const sameVariant = (message: api.Message) =>
        message.id === messageId && (message.variant_index ?? 0) === (target.variant_index ?? 0);
      viewer.set((current) =>
        current?.kind === 'document' && current.attachment.filename === filename ? null : current,
      );
      // Optimistic: remove from UI immediately
      setMessages((prev) =>
        prev.map((m) => {
          if (!sameVariant(m) || !m.attachments) return m;
          return { ...m, attachments: m.attachments.filter((a) => a.filename !== filename) };
        }),
      );
      try {
        const res = await api.deleteAttachment(viewChatId, messageId, filename);
        if (viewChatIdRef.current === viewChatId && typeof res.token_count === 'number') {
          setMessages((prev) =>
            prev.map((m) =>
              sameVariant(m) && m.content === target.content
                ? { ...m, token_count: res.token_count }
                : m,
            ),
          );
        }
      } catch {
        toast.error(t('chat.toasts.fileDeleteFailed'));
        if (viewChatIdRef.current !== viewChatId) return;
        setMessages((prev) =>
          prev.map((m) => {
            if (!sameVariant(m) || m.attachments?.some((file) => file.filename === filename))
              return m;
            return { ...m, attachments: (m.attachments ?? []).toSpliced(index, 0, removed) };
          }),
        );
      }
    },
    [viewChatId, viewChatIdRef, messagesRef, setMessages, viewer, t],
  );

  const handleDownloadImage = useCallback(
    async (src: string, fileName?: string) => {
      try {
        if (await saveImageFile(src, fileName)) toast.success(t(fileName ? 'chat.toasts.fileSaved' : 'chat.toasts.imageSaved'));
      } catch (err) {
        console.error('Failed to download file:', err);
        toast.error(t(fileName ? 'chat.toasts.fileSaveFailed' : 'chat.toasts.imageSaveFailed'));
      }
    },
    [t],
  );

  const handleDeleteImage = useCallback(
    async (messageId: number, url: string) => {
      try {
        await api.deleteMessageImage(messageId, url);
        // Убираем картинку из messages
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== messageId || !m.images) return m;
            const filtered = m.images.filter((img) => img.url !== url);
            return { ...m, images: filtered.length > 0 ? filtered : undefined };
          }),
        );
        return true;
      } catch (err) {
        console.error('Failed to delete image:', err);
        toast.error(t('chat.toasts.imageDeleteFailed'));
        return false;
      }
    },
    [setMessages, t],
  );

  const handleToggleReasoning = useCallback((messageId: number) => {
    setOpenReasoningId((current) => (current === messageId ? null : messageId));
  }, []);

  const handleToggleToolCalls = useCallback((messageId: number) => {
    setOpenToolCallsId((current) => (current === messageId ? null : messageId));
  }, []);

  return {
    editingMsgId,
    editingDraft,
    editingWidth,
    openReasoningId,
    openToolCallsId,
    switchingVariantId,
    variantSwitchBusyRef,
    forking,
    handleDeleteMessage,
    handleStartEdit,
    handleSaveEdit,
    handleCancelEdit,
    handleForkFromMessage,
    handleActivateVariant,
    handleCopyMessage,
    handleDownloadDocx,
    handleSendToTelegram,
    handleDeleteAttachment,
    handleDownloadImage,
    handleDeleteImage,
    handleToggleReasoning,
    handleToggleToolCalls,
  };
}
