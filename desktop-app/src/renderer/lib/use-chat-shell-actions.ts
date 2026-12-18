import { useRef, type RefObject } from 'react';
import { toast } from 'sonner';
import {
  canReadAppearanceDocument,
  canRunAppearanceAction,
  type AppearanceBridgeRequest,
  type AppearanceShellAction,
  type AppearanceShellState,
} from '../../main/appearance-shell-types';
import type { ThemeRequestContext } from '../../main/theme-ai-types';
import type { EmailAttachment } from '../components/ChatConfirmations/types';
import type { ChatSidebarHandle } from '../components/ChatSidebar';
import * as api from './api';
import { resolveImageUrl } from './api';
import { allowedAppearanceImage, appearanceContentReferences } from './appearance-media';
import { appearanceMessageContent } from './appearance-message-content';
import type { AppearanceShell } from './appearance-schema';
import { readAttachmentPreview, renderAttachmentPage } from './attachment-preview';
import { parseMessageLink } from './message-links';
import { nativeSettingsTarget } from './settings-catalog';
import {
  getTtsSettings,
  isServerSpeechModel,
  ttsPause,
  ttsResume,
  ttsSpeak,
  ttsStop,
} from './tts';
import type { useChatSend } from './use-chat-send';
import type { ChatShellBindings, useChatShellState } from './use-chat-shell-state';
import { readRuntimeRequest } from './widget-workspace';
import { messageSpeechText } from './work-log-content';

type Options = ChatShellBindings & {
  viewChatIdRef: RefObject<number | null>;
  shell: ReturnType<typeof useChatShellState>;
  appearanceShell?: AppearanceShell;
  setShellOpen: (open: boolean) => void;
  setShellView: (view: AppearanceShellState['view']) => void;
  setShellHandlesConfirmations: (custom: boolean) => void;
  setShellConfirmationRequest: (request: { id: string }) => void;
  chatSidebarRef: RefObject<ChatSidebarHandle | null>;
  tabsEnabled: boolean;
  setLibraryOpen: (open: boolean) => void;
  closeChatLibrary: () => void;
  selectChat: (chatId: number) => Promise<void>;
  handleCreateChat: () => Promise<void>;
  handleOpenEmailAttachment: (file: EmailAttachment) => void;
  cancelVoiceReply: (chatId: number) => void;
  send: ReturnType<typeof useChatSend>;
};

/** Route both clients through the native actions after checking scope, permission and variant. */
export function useChatShellActions(options: Options) {
  const {
    t,
    user,
    desktopView,
    viewChatIdRef,
    appearanceShell,
    themeSettings,
    setShellOpen,
    setShellView,
    setShellHandlesConfirmations,
    setShellConfirmationRequest,
    confirmationBridge,
    chatSidebarRef,
    tabsEnabled,
    libraryOpen,
    setLibraryOpen,
    closeChatLibrary,
    selectChat,
    handleCreateChat,
    handleOpenEmailAttachment,
    cancelVoiceReply,
    ttsPlayback,
    attachments,
  } = options;
  const { shellState, themeEffectsBridge, toolSurfaces } = options.shell;
  const { settings: settingsDialog, openMessageImage } = options.dialogs;
  const {
    search,
    setChats,
    removeSidebarChat,
    setSidebarBotHidden,
    handleExportChat,
    createSidebarFolder,
    list: {
      chats,
      renameSidebarChat,
      moveSidebarChat,
      renameSidebarFolder,
      deleteSidebarFolder,
      loadChatSection,
    },
  } = options.library;
  const searchResults = search.results;
  const {
    messagesChatIdRef,
    messagesRef,
    messagesScrollRef,
    openMessageLink,
    setMessages,
    loadOlderMessages,
  } = options.history;
  const { changeDiceMode } = options.dice;
  const { handleVoiceAction } = options.voice;
  const { selectPreferredModel, selectReasoningLevel } = options.models.controls;
  const { chooseComposerAttachments, composerBusyRef } = attachments;
  const { handleSend, handleOpenRegenHint, handleRegenerate } = options.send;
  const {
    handleCopyMessage,
    handleDownloadDocx,
    handleSendToTelegram,
    handleForkFromMessage,
    handleDeleteMessage,
    handleSaveEdit,
    handleStartEdit,
    handleActivateVariant,
    handleDownloadImage,
  } = options.messageActions;
  const shellSendPending = useRef(false);
  const shellMessageActionsPending = useRef(new Set<string>());

  const handleShellAction = (action: AppearanceShellAction, fromWidget = false) => {
    const workspaceActions = fromWidget || appearanceShell?.scope === 'workspace';
    if (fromWidget && !appearanceShell && action.type === 'home') action = { type: 'openLibrary' };
    if (action.type === 'focusView') {
      desktopView.focus();
      return;
    }
    if (action.type === 'toolAction') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action))
        void toolSurfaces.handle(action).catch((error) => toast.error(error.message));
      return;
    }
    if (action.type === 'themeAudio' || action.type === 'themePreferences') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action))
        themeEffectsBridge.handle(action);
      return;
    }
    if (action.type === 'settingsAction') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action))
        void themeSettings.handle(action);
      return;
    }
    if (action.type === 'setDiceMode') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action))
        changeDiceMode(action.mode);
      return;
    }
    if (action.type === 'selectModel') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action))
        void selectPreferredModel(action.inherit ? undefined : action.id);
      return;
    }
    if (action.type === 'selectReasoning') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action))
        void selectReasoningLevel(action.inherit ? undefined : action.level);
      return;
    }
    if (action.type === 'voiceAction') {
      if (
        !workspaceActions ||
        action.chatId !== viewChatIdRef.current ||
        !canRunAppearanceAction(shellState, action)
      )
        return;
      handleVoiceAction(action);
      return;
    }
    if (action.type === 'chatMenuAction' || action.type === 'folderMenuAction') {
      if ((!fromWidget && !appearanceShell) || !canRunAppearanceAction(shellState, action)) return;
      if (action.type === 'chatMenuAction') {
        if (!chats.some((chat) => chat.id === action.id)) return;
        if (action.action === 'rename') void renameSidebarChat(action.id, action.title!);
        else if (action.action === 'downloadDocx') void handleExportChat(action.id);
        else if (action.action === 'move') void moveSidebarChat(action.id, action.folderId!);
        else if (action.action === 'setBotHidden')
          void setSidebarBotHidden(action.id, action.hidden!);
        else if (action.confirmed) void removeSidebarChat(action.id, action.action === 'leave');
      } else if (action.action === 'create') void createSidebarFolder(action.name!);
      else if (action.action === 'rename') void renameSidebarFolder(action.id!, action.name!);
      else if (action.confirmed) void deleteSidebarFolder(action.id!);
    } else if (action.type === 'pasteAttachments') {
      if (
        workspaceActions &&
        action.chatId === viewChatIdRef.current &&
        canRunAppearanceAction(shellState, action)
      )
        void chooseComposerAttachments(action.files);
    } else if (action.type === 'composerAction') {
      if (
        !workspaceActions ||
        action.chatId !== viewChatIdRef.current ||
        composerBusyRef.current ||
        !canRunAppearanceAction(shellState, action)
      )
        return;
      attachments.handleComposerAction(action);
    } else if (action.type === 'contentAction') {
      if (
        !workspaceActions ||
        action.chatId !== viewChatIdRef.current ||
        messagesChatIdRef.current !== action.chatId ||
        !canRunAppearanceAction(shellState, action)
      )
        return;
      const original = messagesRef.current.find(
        (message) =>
          message.id === action.messageId && (message.variant_index ?? 0) === action.variantIndex,
      );
      const displayed = shellState.messages.find(
        (message) =>
          message.id === action.messageId && message.variantIndex === action.variantIndex,
      );
      if (!original || !displayed) return;
      const references = appearanceContentReferences({
        ...displayed,
        ...appearanceMessageContent(original, displayed.streaming, (name) => name),
      });
      const run = async () => {
        if (
          (action.action === 'openImage' || action.action === 'downloadImage') &&
          action.url &&
          allowedAppearanceImage(action.url) &&
          references.images.has(action.url)
        ) {
          const source = resolveImageUrl(action.url);
          if (action.action === 'openImage')
            openMessageImage(
              source,
              original.images?.some((image) => image.url === action.url) ? original.id : undefined,
              original.images?.some((image) => image.url === action.url) ? action.url : undefined,
            );
          else await handleDownloadImage(source);
        } else if (
          (action.action === 'openAttachment' || action.action === 'downloadAttachment') &&
          action.index !== undefined
        ) {
          const file = original.attachments?.[action.index];
          if (!file) return;
          if (action.action === 'openAttachment') handleOpenEmailAttachment(file);
          else await handleDownloadImage(resolveImageUrl(file.url));
        } else if (action.action === 'openLink' && action.url && references.links.has(action.url)) {
          const link = parseMessageLink(action.url);
          if (link) await openMessageLink(link);
          else if (/^https?:\/\//i.test(action.url))
            window.open(action.url, '_blank', 'noopener,noreferrer');
        } else if (
          action.action === 'copyText' &&
          action.text &&
          references.texts.some((text) => text.includes(action.text!))
        ) {
          await window.electronAPI.writeClipboardText(action.text);
        }
      };
      void run().catch((error) => toast.error(error.message));
    } else if (action.type === 'confirmationPresentation') {
      setShellHandlesConfirmations(action.custom);
    } else if (action.type === 'confirmationAction' || action.type === 'confirmationField') {
      if (!canRunAppearanceAction(shellState, action)) return;
      if (action.type === 'confirmationField') {
        try {
          confirmationBridge.api.change(action.id, action.fieldId, action.value);
        } catch (error: any) {
          toast.error(error.message);
        }
      } else
        void confirmationBridge.api
          .execute(action.id, action.actionId, action.revision, action.comment)
          .catch((error) => toast.error(error.message));
    } else if (action.type === 'reviewConfirmation') {
      if (!canRunAppearanceAction(shellState, action)) return;
      setShellConfirmationRequest({ id: action.id });
      setShellOpen(false);
    } else if (action.type === 'speechAction') {
      if (action.chatId !== viewChatIdRef.current || !canRunAppearanceAction(shellState, action))
        return;
      const result =
        action.action === 'pause'
          ? ttsPause()
          : action.action === 'resume'
            ? ttsResume()
            : ttsStop();
      void result.catch((error) => toast.error(error.message));
    } else if (action.type === 'messageAction') {
      if (
        !workspaceActions ||
        action.chatId !== viewChatIdRef.current ||
        messagesChatIdRef.current !== action.chatId ||
        !canRunAppearanceAction(shellState, action)
      )
        return;
      const message = messagesRef.current.find((message) => message.id === action.messageId);
      if (!message || (message.variant_index ?? 0) !== action.variantIndex) return;
      const pendingKey = `${action.chatId}:${action.messageId}:${action.action}`;
      if (shellMessageActionsPending.current.has(pendingKey)) return;
      shellMessageActionsPending.current.add(pendingKey);
      const run = async () => {
        if (action.action === 'copy') handleCopyMessage(message.id);
        else if (action.action === 'downloadDocx') await handleDownloadDocx(message.id);
        else if (action.action === 'sendTelegram') await handleSendToTelegram(message.id);
        else if (action.action === 'fork') await handleForkFromMessage(message.id);
        else if (action.action === 'delete') await handleDeleteMessage(message.id);
        else if (action.action === 'edit' && typeof action.text === 'string')
          await handleSaveEdit(message.id, action.text);
        else if (
          (action.action === 'edit' && action.nativeEditor) ||
          action.action === 'regenerateHint'
        ) {
          setShellOpen(false);
          if (action.action === 'edit') handleStartEdit(message.id);
          else handleOpenRegenHint(message.id);
          requestAnimationFrame(() => messagesScrollRef.current?.scrollToMessage(message.id));
        } else if (action.action === 'regenerate') {
          await handleRegenerate(message.id, action.hint);
        } else if (action.action === 'activateVariant')
          await handleActivateVariant(message.id, action.index!);
        else if (action.action === 'speak' || action.action === 'regenerateSpeech') {
          if (
            action.action === 'regenerateSpeech' &&
            (!isServerSpeechModel(getTtsSettings().modelId) || !message.audio?.url)
          )
            return;
          if (action.action === 'speak' && ttsPlayback.messageId === message.id) {
            if (ttsPlayback.status === 'paused') await ttsResume();
            return;
          }
          const text = messageSpeechText(message);
          ttsSpeak(
            message.id,
            text,
            text !== message.content && !message.audio?.source_text ? null : message.audio,
            (id, audio) => {
              if (viewChatIdRef.current === action.chatId)
                setMessages((previous) =>
                  previous.map((item) =>
                    item.id === id && (item.variant_index ?? 0) === action.variantIndex
                      ? { ...item, audio }
                      : item,
                  ),
                );
            },
            {
              regenerate: action.action === 'regenerateSpeech',
              messageContent: message.content,
              onError: () => toast.error(t('chat.message.speechFailed')),
            },
          );
        }
      };
      void run()
        .catch((error) => toast.error(error.message))
        .finally(() => shellMessageActionsPending.current.delete(pendingKey));
    } else if (action.type === 'home') {
      setShellView('home');
      setShellOpen(true);
    } else if (action.type === 'openChat') {
      setShellView('conversation');
      const result = searchResults.find((result) => result.chat_id === action.id);
      if (result)
        setChats((previous) =>
          previous.some((chat) => chat.id === result.chat_id)
            ? previous
            : [
                {
                  id: result.chat_id,
                  title: result.chat_title,
                  folder_id: result.folder_id,
                  created_at: result.created_at,
                },
                ...previous,
              ],
        );
      void selectChat(action.id);
    } else if (action.type === 'sendMessage') {
      if (
        !workspaceActions ||
        action.chatId !== viewChatIdRef.current ||
        !shellState.canSend ||
        shellSendPending.current
      )
        return;
      shellSendPending.current = true;
      void handleSend(action.text).finally(() => {
        shellSendPending.current = false;
      });
    } else if (action.type === 'stopGeneration') {
      if (action.chatId === viewChatIdRef.current) {
        cancelVoiceReply(action.chatId);
        api.stopRoomStream(action.chatId);
      }
    } else if (action.type === 'loadOlderMessages') {
      if (action.chatId === viewChatIdRef.current) void loadOlderMessages();
    } else if (action.type === 'openConversation') {
      setShellOpen(false);
      if (fromWidget && libraryOpen) closeChatLibrary();
    } else if (action.type === 'attachFiles') {
      void chooseComposerAttachments();
    } else if (action.type === 'newChat') void handleCreateChat();
    else if (action.type === 'loadMore') void loadChatSection(action.folderId);
    else if (action.type === 'search') {
      search.searchFromShell(action.query, action.filters);
    } else if (action.type === 'openSettings') {
      const target = action.sectionId
        ? nativeSettingsTarget(
            action.sectionId,
            action.target,
            user?.is_admin === 1 || user?.role === 'admin',
            (key) => t(key),
          )
        : null;
      if (action.sectionId && !target) return;
      settingsDialog.set(target ?? {});
    } else if (action.type === 'openLibrary') {
      setShellOpen(false);
      chatSidebarRef.current?.expand();
      if (tabsEnabled) setLibraryOpen(true);
    }
  };
  const readShellDocument = async (
    request: AppearanceBridgeRequest,
    context: ThemeRequestContext,
    surface: 'shell' | 'widget' = 'shell',
  ) => {
    if (request.method === 'service' || request.method === 'ai')
      return readRuntimeRequest(request, context, shellState.activeChatId, surface);
    if (request.method === 'settings') return themeSettings.request(request, context.onProgress);
    if (
      messagesChatIdRef.current !== request.chatId ||
      viewChatIdRef.current !== request.chatId ||
      !canReadAppearanceDocument(shellState, request)
    )
      throw new Error('attachment_scope_changed');
    const message = messagesRef.current.find(
      (message) =>
        message.id === request.messageId && (message.variant_index ?? 0) === request.variantIndex,
    );
    const file = message?.attachments?.[request.index];
    if (!file || file.url !== request.url) throw new Error('attachment_scope_changed');
    if (!allowedAppearanceImage(file.url)) throw new Error('attachment_source_unavailable');
    const source = resolveImageUrl(file.url);
    return request.method === 'renderAttachmentPage'
      ? renderAttachmentPage(file, source, request.page!, request.width!)
      : readAttachmentPreview(file, source);
  };

  const completeShellRequest = (request: AppearanceBridgeRequest) => {
    if (request.method === 'settings') themeSettings.completeRequest(request.requestId);
  };

  return { handleShellAction, readShellDocument, completeShellRequest };
}
