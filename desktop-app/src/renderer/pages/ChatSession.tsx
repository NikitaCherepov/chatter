import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useChatDialogs, ChatDialogs } from '../components/ChatDialogs';
import { useChatContextMenus } from '../components/ChatContextMenus';
import { ChatConversationHeader, ChatEmptyState } from '../components/ChatConversationHeader';
import { ChatMessageFeed } from '../components/ChatMessageFeed';
import { ChatComposerPanel } from '../components/ChatComposerPanel';
import { useComposerDrop } from '../components/ChatComposer';
import { ChatRoomSidebar } from '../components/ChatRoomSidebar';
import * as api from '../lib/api';
import { instanceKey } from '../lib/storage-identity';
import { useAuth } from '../lib/auth';
import type { ChatLayout } from '../lib/chat-layout-schema';
import { useChatPromptKey } from '../lib/chat-prompt-queries';
import { useChatWindow } from '../lib/chat-window-context';
import { useDesktopChatView, useDesktopChatValue, useDesktopChatAtom, type DesktopChatView } from '../lib/desktop-chat-view';
import type { RoomStreamState } from '../lib/room-stream-state';
import { ttsSubscribe, ttsGetPlaybackState } from '../lib/tts';
import { useChatAttachments } from '../lib/use-chat-attachments';
import { useChatAvatars } from '../lib/use-chat-avatars';
import type { useChatConnection } from '../lib/use-chat-connection';
import { useChatDelivery } from '../lib/use-chat-delivery';
import { useChatDice } from '../lib/use-chat-dice';
import { useChatFollowups } from '../lib/use-chat-followups';
import { useChatHistory } from '../lib/use-chat-history';
import { useChatMessageActions } from '../lib/use-chat-message-actions';
import { useChatModels, type useModelCatalog } from '../lib/use-chat-models';
import { useChatSend } from '../lib/use-chat-send';
import { useChatStreams, type ChatStreamOptions } from '../lib/use-chat-streams';
import { useChatVoiceReplies } from '../lib/use-chat-voice-replies';
import { useMessageArrival } from '../lib/use-message-arrival';
import { useChatRoom } from '../lib/useChatRoom';
import { useChatVoice } from '../lib/useChatVoice';
import { useConfirmationComposer } from '../lib/useConfirmationComposer';
import s from './ChatPage.module.scss';

export function useSessionView(scope: string, viewId: string, shellActive: boolean, chatId?: number, owner?: DesktopChatView) {
  const desktopView = useDesktopChatView(scope, viewId, chatId, owner);
  const dialogs = useChatDialogs(desktopView, shellActive);
  const viewChatId = desktopView.chatId;
  const viewChatIdRef = useRef<number | null>(viewChatId);
  viewChatIdRef.current = viewChatId;
  const chatSelectionVersionRef = useRef(0);
  const menus = useChatContextMenus(viewChatId);
  const composerMountedRef = useRef(true);
  return { desktopView, dialogs, menus, composerMountedRef, viewChatIdRef, chatSelectionVersionRef };
}

type Services = ReturnType<typeof useChatConnection> & Pick<ChatStreamOptions, 'library' | 'unread' | 'handleIncomingDesktopAction'> &
  Pick<Parameters<typeof useChatHistory>[0], 'messageCache' | 'jumpToPane' | 'openOtherChat'> & {
  streams: RoomStreamState;
  jumps: Map<number, ReturnType<typeof useChatHistory>['jumpToCurrentChatMessage']>;
  catalog: ReturnType<typeof useModelCatalog>;
  selectChat: (id: number) => Promise<void>;
  removeTab: (id: number) => void;
  ownsChat: (id: number) => boolean;
  companion?: boolean;
};

// A pane owns its delivery state, history, composer and media. The library,
// model catalogue, notifications and desktop confirmations stay shared.
export function useChatSession(view: ReturnType<typeof useSessionView>, services: Services) {
  const { desktopView, dialogs, menus, composerMountedRef, viewChatIdRef, chatSelectionVersionRef } = view;
  const { library, unread, catalog, notifyIfUpdating, connection, selectChat, removeTab,
    handleIncomingDesktopAction, ownsChat, companion, streams, jumps, messageCache, jumpToPane, openOtherChat } = services;
  const { loadChats } = library;
  const { closeMsgMenu } = menus;
  const { t } = useTranslation();
  const { user } = useAuth();
  const diceRollEnabled = Boolean(user?.ui_settings?.dice_roll_enabled);
  const { chatId: viewChatId, select: setViewChatId } = desktopView;
  const voiceReplies = useChatVoiceReplies(desktopView);
  const { voiceRequests, liveVoice, audibleVoice, cancelVoiceReply } = voiceReplies;
  const queryClient = useQueryClient();
  const [sending, setSending] = useDesktopChatValue(desktopView, 'sending', () => false);
  const history = useChatHistory({
    desktopView, messageCache, jumpToPane, openOtherChat, sending, viewChatIdRef, chatSelectionVersionRef,
    removeTab,
  });
  const { messages, setMessages, historyReady, jumpToCurrentChatMessage } = history;
  useEffect(() => {
    if (!viewChatId) return;
    jumps.set(viewChatId, jumpToCurrentChatMessage);
    return () => { jumps.delete(viewChatId); };
  }, [jumps, viewChatId, jumpToCurrentChatMessage]);
  const chatPromptKey = useChatPromptKey(viewChatId);
  const { expectedTypingIdentity, effectivePersonaImageUrl, currentAvatarStateRef, applyAvatarState } =
    useChatAvatars(viewChatId);
  const inputDraft = useDesktopChatAtom(desktopView, 'input', () => '', undefined, true);
  const setInput = inputDraft.set;
  const delivery = useChatDelivery({
    t, desktopView, connectionStatus: connection.status, streams, setMessages, setSending, cancelVoiceReply,
  });
  const captureSendOrigin = useMessageArrival(messages, viewChatId, historyReady, history.messagesScrollRef, delivery.streamingMsgId);
  const setShowAttachModal = dialogs.attach.set;
  const voicePreviewRef = useRef<HTMLOutputElement>(null);
  const conversationCaptionRef = useRef<HTMLDivElement>(null);
  const manualVoiceRef = useRef({ id: 0, pending: false });
  const composerScope = JSON.stringify([instanceKey(), user?.id, viewChatId]);
  const dice = useChatDice(composerScope);
  const { diceMode, startDiceRollAnimation, finishDiceRoll } = dice;
  const [roomOpen, setRoomOpen] = useState(false);
  const roomState = useChatRoom({
    view: desktopView, userId: user?.id,
    onClose: () => setRoomOpen(false),
    onManageInvites: () => dialogs.invites.set(true),
    onReloadChats: () => loadChats(),
    onInvalidatePrompt: () => void queryClient.invalidateQueries({ queryKey: chatPromptKey }),
  });
  const { sidebar: roomSidebarProps, roomInvites, applyRoom } = roomState;
  const { room: { enabled: roomCreated }, loading: roomLoading } = roomSidebarProps;

  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{
        chatId: number;
        room?: api.ChatRoom;
        left?: boolean;
        membershipChanged?: boolean;
      }>).detail;
      if (!companion && detail?.membershipChanged) void loadChats();
      if (detail?.chatId !== viewChatIdRef.current) return;
      if (detail.left) {
        setViewChatId(null);
        setMessages([]);
        setRoomOpen(false);
      } else if (detail.room) {
        applyRoom(detail.room);
      }
    };
    window.addEventListener('chatter:chat-room-changed', changed);
    return () => window.removeEventListener('chatter:chat-room-changed', changed);
  }, [applyRoom, setViewChatId, setMessages, loadChats, companion]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const confirmationComposer = useConfirmationComposer(viewChatId);
  useEffect(() => {
    if (confirmationComposer.comment && !textareaRef.current?.ownerDocument.querySelector('[data-confirmation-expanded]')) {
      textareaRef.current?.focus();
    }
  }, [confirmationComposer.comment?.id]);
  const models = useChatModels(catalog, viewChatId);
  // A modern server resolves the chat when the run starts. Never send a stale pane selection.
  const preferredModel = models.serverSelection ? null : models.controls.preferredModel;
  const [ttsPlayback, setTtsPlayback] = useState(ttsGetPlaybackState);
  const ttsPlayingId = ttsPlayback.messageId;
  useEffect(() => ttsSubscribe((_id, state) => setTtsPlayback(state)), []);

  const composerScopeRef = useRef({ key: '', epoch: 0 });
  if (composerScopeRef.current.key !== composerScope) {
    composerScopeRef.current = { key: composerScope, epoch: composerScopeRef.current.epoch + 1 };
  }
  const activeReply = viewChatId ? streams.snapshot(viewChatId) : null;
  const attachmentsBlocked = sending && (!roomState.isPersonalChat || activeReply?.can_queue_messages !== true);
  const attachments = useChatAttachments({
    desktopView, user, composerEpoch: composerScopeRef.current.epoch, composerMountedRef, attachmentsBlocked, setShowAttachModal,
  });
  const { resolvePendingImage } = attachments;
  const composerDrop = useComposerDrop(
    !attachmentsBlocked && !confirmationComposer.comment,
    attachments.handleDroppedFiles,
  );
  useEffect(() => {
    composerMountedRef.current = true;
    return () => { composerMountedRef.current = false; };
  }, []);
  const messageActions = useChatMessageActions({
    desktopView, viewChatIdRef, userId: user?.id, sending, ttsPlayingId,
    history,
    viewer: dialogs.viewer, closeMsgMenu, loadChats, selectChat,
  });
  const { switchingVariantId, variantSwitchBusyRef, handleDownloadImage, handleDeleteImage } = messageActions;
  const composer = {
    t, desktopView, userId: user?.id, inputDraft, attachments, manualVoiceRef, textareaRef, sending,
    roomCreated, preferredModel, diceMode, currentAvatarStateRef, notifyIfUpdating,
  };
  const send = useChatSend({
    ...composer, delivery, library, history, streams, switchingVariantId, composerScope, expectedTypingIdentity,
    captureSendOrigin, startDiceRollAnimation: diceRollEnabled ? startDiceRollAnimation : undefined,
    voicePreviewRef, conversationCaptionRef, voiceRequests, cancelVoiceReply,
  });
  const { handleSend } = send;
  const followups = useChatFollowups({
    ...composer, isPersonalChat: roomState.isPersonalChat, composerScopeRef, composerMountedRef, confirmationComposer, activeReply, handleSend,
  });

  const voice = useChatVoice({
    t, desktopView, composerScopeRef, composerMountedRef, manualVoiceRef, confirmationComposer, setInput,
    handleSend, sending, roomCreated, roomLoading, preferredModel, diceMode, currentAvatarStateRef,
    streams, ttsPlayback, audibleVoice, liveVoice, voiceRequests, cancelVoiceReply,
  });

  const { runRoomAgentSequence } = useChatStreams({
    t, userId: user?.id, desktopView, viewChatIdRef, streams, history, delivery, library,
    models, unread, voice, ownsChat, companion,
    voiceReplies, composerMountedRef, conversationCaptionRef, variantSwitchBusyRef, captureSendOrigin,
    applyAvatarState, applyRoom, handleIncomingDesktopAction, finishDiceRoll,
  });

  return { desktopView, dialogs, menus, models, history, messageActions, composer, composerDrop, send,
    confirmationComposer, followups, voice, dice, delivery, sending, streams, ttsPlayback, ttsPlayingId,
    roomOpen, setRoomOpen, roomState, roomSidebarProps, roomInvites, runRoomAgentSequence,
    currentAvatarStateRef, effectivePersonaImageUrl, voicePreviewRef, conversationCaptionRef,
    setInput, cancelVoiceReply, setShowAttachModal, attachments, resolvePendingImage,
    handleDownloadImage, handleDeleteImage, chatPromptKey, diceRollEnabled, composerScopeRef };
}

type ContentProps = {
  session: ReturnType<typeof useChatSession>;
  layout: ChatLayout;
  title?: string;
  toolsTrigger?: ReactNode;
  macros?: ComponentProps<typeof ChatMessageFeed>['macros'];
  confirmations?: Omit<ComponentProps<typeof ChatComposerPanel>['confirmations'], 'composer'>;
  children?: ReactNode;
};

export function ChatContent({ session, layout, title: viewChatTitle, toolsTrigger, macros, confirmations, children }: ContentProps) {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const showTokens = user?.ui_settings?.show_tokens !== false;
  const { desktopView, dialogs, menus, models, history, messageActions, composer, composerDrop, send,
    confirmationComposer, followups, voice, dice, delivery, sending, streams, ttsPlayingId,
    roomOpen, setRoomOpen, roomState, runRoomAgentSequence, currentAvatarStateRef, effectivePersonaImageUrl,
    voicePreviewRef, conversationCaptionRef, cancelVoiceReply, setShowAttachModal, diceRollEnabled } = session;
  const viewChatId = desktopView.chatId;
  return <main className={s.main} onPointerDownCapture={desktopView.focus} onFocusCapture={desktopView.focus}>
    {children}
    {!viewChatId ? (
      <ChatEmptyState toolsTrigger={toolsTrigger} />
    ) : (
      <>
        <ChatConversationHeader
          chatId={viewChatId} title={viewChatTitle} userName={user?.name || user?.username}
          locale={locale} showTokens={showTokens} headerDetails={layout.headerDetails}
          toolsTrigger={toolsTrigger} history={history} modelControls={models.controls}
          roomState={roomState} roomOpen={roomOpen} setRoomOpen={setRoomOpen}
          sending={sending} runRoomAgentSequence={runRoomAgentSequence}
        />
        <ChatMessageFeed
          chatId={viewChatId} user={user} locale={locale} showTokens={showTokens}
          history={history} delivery={delivery} sending={sending} ttsPlayingId={ttsPlayingId}
          regeneratingId={streams.regenerating.get(viewChatId)?.id}
          avatar={{ state: currentAvatarStateRef.current, personaImageUrl: effectivePersonaImageUrl }}
          roomState={roomState} menus={menus} dialogs={dialogs} messageActions={messageActions} send={send}
          macros={macros ?? { items: [], onDismiss: () => {} }}
        />
        <ChatComposerPanel
          chatId={viewChatId} mode={layout.composer} drop={composerDrop}
          composer={composer} voice={voice} followups={followups} dice={diceRollEnabled ? dice : undefined}
          voicePreviewRef={voicePreviewRef} conversationCaptionRef={conversationCaptionRef}
          onAttach={() => setShowAttachModal(true)}
          onStop={() => { cancelVoiceReply(viewChatId); api.stopRoomStream(viewChatId); }}
          confirmations={{ items: [], ...confirmations, composer: confirmationComposer }}
        />
      </>
    )}
  </main>;
}

export function CompanionChat({ chatId, owner, layout, title, services, close, dialogProps, libraryJump, confirmations, macros }: Pick<ContentProps, 'confirmations' | 'macros'> & {
  chatId: number; owner: DesktopChatView; layout: ChatLayout; title?: string;
  libraryJump: ReturnType<typeof useChatHistory>['pendingMessageJumpRef'];
  services: Omit<Services, 'companion' | 'ownsChat'>;
  close: (id: number) => void;
  dialogProps: Pick<ComponentProps<typeof ChatDialogs>, 'settings' | 'onDeleteChat' | 'onLogout'>;
}) {
  const view = useSessionView(owner.scope, owner.viewId + '-pane-' + chatId, false, chatId, owner);
  const session = useChatSession(view, { ...services, companion: true, ownsChat: id => id === chatId });
  // A library search may have targeted the vacant pane. Transfer the jump before loading its history.
  const { pendingMessageJumpRef } = session.history;
  useLayoutEffect(() => {
    if (libraryJump.current?.chatId !== chatId) return;
    pendingMessageJumpRef.current = libraryJump.current;
    libraryJump.current = null;
  }, [chatId, libraryJump, pendingMessageJumpRef]);
  const { desktopView, dialogs } = view;
  const { selectChat } = services;
  const hostWindow = useChatWindow();
  useEffect(() => {
    if (hostWindow === window) return;
    desktopView.focus();
    hostWindow.addEventListener('focus', desktopView.focus);
    return () => hostWindow.removeEventListener('focus', desktopView.focus);
  }, [hostWindow, desktopView.focus]);
  const [fallbackTitle, setTitle] = useState('');
  useEffect(() => {
    if (title) return;
    let active = true;
    void api.getChatFolders({}, undefined, chatId).then(({active_chat}) => {
      if (active && active_chat) setTitle(active_chat.title);
    }).catch(() => {});
    return () => { active = false; };
  }, [title, chatId]);
  useEffect(() => {
    if (desktopView.chatId === null) close(chatId);
    else if (desktopView.chatId !== chatId) {
      void selectChat(desktopView.chatId);
      desktopView.select(chatId);
    }
  }, [desktopView.chatId, desktopView.select, chatId, close, selectChat]);
  return <>
    <ChatContent session={session} layout={layout} title={title || fallbackTitle} confirmations={confirmations} macros={macros} />
    <ChatRoomSidebar open={session.roomOpen} onJoin={async id => {
      await services.library.loadChats();
      await selectChat(id);
    }} {...session.roomSidebarProps} />
    <ChatDialogs {...dialogProps} dialogs={dialogs} resolveImageUrl={api.resolveImageUrl}
      onDownload={session.handleDownloadImage} onDeleteImage={session.handleDeleteImage}
      attachments={session.attachments.modal} roomInvites={session.roomInvites} />
  </>;
}
