import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AppearanceShell, useCurrentAppearance, useAppearanceShellTheme } from '../components/AppearanceShell';
import { useComposerDrop } from '../components/ChatComposer';
import { ChatComposerPanel } from '../components/ChatComposerPanel';
import { useChatDesktopActions, type ChatLayoutPreview } from '../components/ChatConfirmations/useChatDesktopActions';
import { useChatContextMenus } from '../components/ChatContextMenus';
import { ChatConversationHeader, ChatEmptyState } from '../components/ChatConversationHeader';
import { ChatDialogs, useChatDialogs } from '../components/ChatDialogs';
import { ChatLibrarySidebar } from '../components/ChatLibrarySidebar';
import { ChatMessageFeed } from '../components/ChatMessageFeed';
import { ChatRoomSidebar } from '../components/ChatRoomSidebar';
import type { ChatSidebarHandle } from '../components/ChatSidebar';
import { ChatWorkspaceBar, ChatWorkspaceTabs } from '../components/ChatWorkspaceTabs';
import { confirmationCardId } from '../components/ConfirmationCard';
import { lazyView } from '../components/LazyView';
import { useRendererRecovery } from '../components/RendererRecovery';
import { ToolsPanel, ToolsHeaderButton, ToolsToolbar } from '../components/ToolsPanel';
import { WidgetsHost } from '../components/WidgetsHost';
import * as api from '../lib/api';
import { getAppearancePreview, subscribeAppearancePreview } from '../lib/appearance-runtime';
import { useAuth } from '../lib/auth';
import { CHAT_LAYOUT_SIDEBAR_WIDTH, DEFAULT_CHAT_LAYOUT, type ChatLayoutProfile } from '../lib/chat-layout-schema';
import { useChatLayouts } from '../lib/chat-layout-service';
import { useChatPromptKey } from '../lib/chat-prompt-queries';
import { useChatWorkspace } from '../lib/chat-workspace';
import { useDesktopChatView, useDesktopChatValue, useDesktopChatAtom } from '../lib/desktop-chat-view';
import { RoomStreamState } from '../lib/room-stream-state';
import { nativeSettingsTarget } from '../lib/settings-catalog';
import { ttsSubscribe, ttsGetPlaybackState } from '../lib/tts';
import { useChatAttachments } from '../lib/use-chat-attachments';
import { useChatAvatars } from '../lib/use-chat-avatars';
import { useChatConnection } from '../lib/use-chat-connection';
import { useChatDelivery } from '../lib/use-chat-delivery';
import { useChatDice } from '../lib/use-chat-dice';
import { useChatFollowups } from '../lib/use-chat-followups';
import { useChatHistory } from '../lib/use-chat-history';
import { useChatLibrary } from '../lib/use-chat-library';
import { useChatMessageActions } from '../lib/use-chat-message-actions';
import { useChatModels } from '../lib/use-chat-models';
import { useChatSend } from '../lib/use-chat-send';
import { useChatShellActions } from '../lib/use-chat-shell-actions';
import { useChatShellState } from '../lib/use-chat-shell-state';
import { useChatStreams } from '../lib/use-chat-streams';
import { useChatVoiceReplies } from '../lib/use-chat-voice-replies';
import { useMessageArrival } from '../lib/use-message-arrival';
import { useThemeSettings } from '../lib/use-theme-settings';
import { useChatRoom } from '../lib/useChatRoom';
import { useChatVoice } from '../lib/useChatVoice';
import { useConfirmationBridge } from '../lib/useConfirmationBridge';
import { useConfirmationComposer } from '../lib/useConfirmationComposer';
import { useUnreadChats } from '../lib/useUnreadChats';
import { OPEN_WIDGET_SETTINGS_EVENT } from '../lib/widget-arrangement';
import { useWidgets } from '../lib/widgets';
import s from './ChatPage.module.scss';

const ChatLayoutPreviewBar = lazyView(() =>
  import('../components/ChatLayoutPanel').then(m => m.ChatLayoutPreviewBar),
);

export function ChatPage({ viewId = 'main' }: { viewId?: string } = {}) {
  const { user } = useAuth();
  const key = JSON.stringify([api.API_BASE, user?.id ?? null, viewId]);
  return <DesktopChatPage key={key} viewId={viewId} />;
}

function DesktopChatPage({ viewId }: { viewId: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const { connection, notifyIfUpdating } = useChatConnection();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const account = [api.API_BASE, user?.id ?? null];

  const appearanceProfile = useCurrentAppearance();
  const appearancePreview = useSyncExternalStore(subscribeAppearancePreview, getAppearancePreview);
  const appearanceTheme = useAppearanceShellTheme();
  const appearanceShell = appearanceProfile?.shell;
  const recovery = useRendererRecovery();
  const widgetsEnabled = recovery.ready && !recovery.safeMode;
  const widgets = useWidgets(widgetsEnabled);
  const hasWidgets = widgetsEnabled && !!widgets.data?.instances.length;
  const [shellOpen, setShellOpen] = useState(Boolean(appearanceShell));
  const [shellHandlesConfirmations, setShellHandlesConfirmations] = useState(false);
  const [shellConfirmationRequest, setShellConfirmationRequest] = useState<{ id: string } | null>(null);
  const confirmationBridge = useConfirmationBridge();
  const [shellView, setShellView] = useState<'home' | 'conversation'>('home');
  useEffect(() => {
    setShellOpen(Boolean(appearanceShell));
    setShellView('home');
  }, [appearanceShell?.entry, appearanceShell?.files, appearanceShell?.language, appearanceShell?.scope, user?.id, api.API_BASE]);

  const layouts = useChatLayouts();
  const [layoutPreview, setLayoutPreview] = useState<ChatLayoutPreview>();
  const [layoutEditorDraft, setLayoutEditorDraft] = useState<ChatLayoutProfile>();
  const activeLayout = layouts.state?.profiles.find(profile => profile.id === layouts.state?.activeId);
  const layout = layoutPreview?.profile ?? activeLayout ?? DEFAULT_CHAT_LAYOUT;
  const sidebarWidth = layoutPreview?.profile.sidebarWidth ?? activeLayout?.sidebarWidth ?? CHAT_LAYOUT_SIDEBAR_WIDTH.default;
  useEffect(() => {
    setLayoutPreview(undefined);
    setLayoutEditorDraft(undefined);
  }, [user?.id, api.API_BASE]);
  const showTokens = user?.ui_settings?.show_tokens !== false;
  const diceRollEnabled = Boolean(user?.ui_settings?.dice_roll_enabled);

  const desktopView = useDesktopChatView(JSON.stringify(account), viewId);
  const dialogs = useChatDialogs(desktopView, Boolean(appearanceShell && shellOpen));
  const { settings: settingsDialog, openMessageImage } = dialogs;
  const { chatId: viewChatId, select: setViewChatId } = desktopView;
  const viewChatIdRef = useRef<number | null>(viewChatId);
  viewChatIdRef.current = viewChatId;
  const chatSelectionVersionRef = useRef(0);
  const menus = useChatContextMenus(viewChatId);
  const { closeChatMenu, closeMsgMenu } = menus;
  const library = useChatLibrary({
    desktopView, userId: user?.id, viewChatIdRef, chatSelectionVersionRef, closeChatMenu,
    onChatRemoved: onSidebarChatRemoved,
  });
  const {
    setChats, loadChats, refreshChatListMetadata, getCurrentChatFilters, libraryScopeRef,
    libraryEpochRef, removeSidebarChat, list: { chats },
  } = library;
  const tabsEnabled = layout.chatSide === 'top';
  const workspaceKey = JSON.stringify(viewId === 'main' ? account : [...account, viewId]);
  const workspace = useChatWorkspace(workspaceKey, viewChatId, chats, tabsEnabled);
  const viewChatTitle = chats.find(chat => chat.id === viewChatId)?.title
    || (tabsEnabled ? workspace.tabs.find(tab => tab.id === viewChatId)?.title : undefined);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const chatSidebarRef = useRef<ChatSidebarHandle>(null);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  const closeChatLibrary = useCallback(() => {
    setLibraryOpen(false);
    if (tabsEnabled) libraryTrigger.current?.focus({ preventScroll: true });
  }, [tabsEnabled]);
  const returnToAppearanceShell = () => {
    setLibraryOpen(false);
    setShellView('home');
    setShellOpen(true);
  };
  useEffect(() => {
    if (!tabsEnabled) setLibraryOpen(false);
  }, [tabsEnabled]);

  const voiceReplies = useChatVoiceReplies(desktopView);
  const { voiceRequests, liveVoice, audibleVoice, cancelVoiceReply } = voiceReplies;
  const unread = useUnreadChats();
  const { getUnread } = unread;
  const queryClient = useQueryClient();
  const [sending, setSending] = useDesktopChatValue(desktopView, 'sending', () => false);
  const history = useChatHistory({
    desktopView, queryClient, userId: user?.id, sending, viewChatIdRef, chatSelectionVersionRef,
    removeTab: workspace.removeTab,
  });
  const { messages, messagesRef, setMessages, messageCache, historyReady } = history;
  const chatPromptKey = useChatPromptKey(viewChatId);
  const { expectedTypingIdentity, effectivePersonaImageUrl, currentAvatarStateRef, applyAvatarState } =
    useChatAvatars(viewChatId);
  const streams = useMemo(() => new RoomStreamState(messageCache), [messageCache]);

  const inputDraft = useDesktopChatAtom(desktopView, 'input', () => '', undefined, true);
  const setInput = inputDraft.set;
  const delivery = useChatDelivery({
    t, desktopView, connectionStatus: connection.status, streams, setMessages, setSending, cancelVoiceReply,
  });
  const captureSendOrigin = useMessageArrival(messages, viewChatId, historyReady, history.messagesScrollRef);
  const setShowAttachModal = dialogs.attach.set;
  const composerMountedRef = useRef(true);
  const voicePreviewRef = useRef<HTMLOutputElement>(null);
  const conversationCaptionRef = useRef<HTMLDivElement>(null);
  const manualVoiceRef = useRef({ id: 0, pending: false });
  const dice = useChatDice();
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
      if (detail?.membershipChanged) void loadChats();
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
  }, [applyRoom, setViewChatId, setMessages, loadChats]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const confirmationComposer = useConfirmationComposer(viewChatId);
  useEffect(() => {
    if (confirmationComposer.comment && !document.querySelector('[data-confirmation-expanded]')) {
      textareaRef.current?.focus();
    }
  }, [confirmationComposer.comment?.id]);

  useEffect(() => {
    if (!appearancePreview) return;
    settingsDialog.set(null);
    setLibraryOpen(false);
    setShellView('home');
    setShellOpen(Boolean(appearancePreview.shell));
  }, [appearancePreview?.id, Boolean(appearancePreview), settingsDialog]);
  useEffect(() => {
    const open = (event: Event) => {
      if (!desktopView.isFocused()) return;
      const target = nativeSettingsTarget('widgets', undefined, user?.is_admin === 1 || user?.role === 'admin', t);
      if (!target) return;
      const { projectId } = (event as CustomEvent<{ projectId?: string }>).detail ?? {};
      settingsDialog.set({ ...target, widgetProjectId: projectId });
    };
    window.addEventListener(OPEN_WIDGET_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_WIDGET_SETTINGS_EVENT, open);
  }, [settingsDialog, desktopView.isFocused, user?.is_admin, user?.role, t]);
  const models = useChatModels(desktopView.scope, user?.plan === 'pro', composerMountedRef);
  const { preferredModel } = models.controls;
  const [ttsPlayback, setTtsPlayback] = useState(ttsGetPlaybackState);
  const ttsPlayingId = ttsPlayback.messageId;
  useEffect(() => ttsSubscribe((_id, state) => setTtsPlayback(state)), []);

  const composerScopeRef = useRef({ key: '', epoch: 0 });
  const composerScope = JSON.stringify([api.API_BASE, user?.id, viewChatId]);
  if (composerScopeRef.current.key !== composerScope) {
    composerScopeRef.current = { key: composerScope, epoch: composerScopeRef.current.epoch + 1 };
  }
  const activeReply = viewChatId ? streams.snapshot(viewChatId) : null;
  const attachmentsBlocked = sending && (roomCreated || activeReply?.can_queue_messages !== true);
  const attachments = useChatAttachments({
    desktopView, user, composerEpoch: composerScopeRef.current.epoch, composerMountedRef, attachmentsBlocked, setShowAttachModal,
  });
  const { preparingAttachments, resolvePendingImage } = attachments;
  const composerDrop = useComposerDrop(
    !attachmentsBlocked && !confirmationComposer.comment && !preparingAttachments,
    attachments.handleDroppedFiles,
  );
  useEffect(() => {
    composerMountedRef.current = true;
    return () => { composerMountedRef.current = false; };
  }, []);

  const selectChat = useCallback(async (chatId: number, { keepLibraryOpen = false } = {}) => {
    if (appearanceShell?.scope !== 'workspace') setShellOpen(false);
    if (appearanceShell) setShellView('conversation');
    const selectionScope = libraryScopeRef.current;
    const selectionEpoch = libraryEpochRef.current;
    const version = ++chatSelectionVersionRef.current;
    setViewChatId(chatId);
    if (libraryOpen && !keepLibraryOpen) closeChatLibrary();
    try {
      const { active_chat: item } = await api.getChatFolders(getCurrentChatFilters(), undefined, chatId);
      if (!item) throw new api.ApiError(404, 'chat_not_found');
      if (
        selectionScope !== libraryScopeRef.current ||
        selectionEpoch !== libraryEpochRef.current ||
        chatSelectionVersionRef.current !== version
      ) return;
      setChats(previous => previous.some(chat => chat.id === item.id)
        ? previous.map(chat => chat.id === item.id ? { ...chat, ...item } : chat)
        : [item, ...previous]);
    } catch (error) {
      if (error instanceof api.ApiError && (error.status === 404 || error.status === 403)) {
        workspace.removeTab(chatId);
        if (chatSelectionVersionRef.current === version) setViewChatId(null);
      }
    }
  }, [appearanceShell, setViewChatId, libraryOpen, closeChatLibrary, getCurrentChatFilters, setChats,
    libraryScopeRef, libraryEpochRef, workspace.removeTab]);

  const messageActions = useChatMessageActions({
    desktopView, viewChatIdRef, userId: user?.id, sending, ttsPlayingId,
    history,
    viewer: dialogs.viewer, closeMsgMenu, loadChats, selectChat,
  });
  const { switchingVariantId, variantSwitchBusyRef, handleDownloadImage, handleDeleteImage } = messageActions;

  const closeWorkspaceTab = (chatId: number) => {
    workspace.removeTab(chatId);
    if (chatId !== viewChatId) return;
    const index = workspace.tabs.findIndex(tab => tab.id === chatId);
    const neighbor = workspace.tabs[index + 1] ?? workspace.tabs[index - 1];
    if (neighbor) {
      void selectChat(neighbor.id);
    } else {
      chatSelectionVersionRef.current++;
      setViewChatId(null);
    }
  };

  const handleCreateChat = async (draft?: string) => {
    if (appearanceShell?.scope !== 'workspace') setShellOpen(false);
    try {
      const res = await api.createChat();
      library.addCreatedChat(res);
      void selectChat(res.chat_id);
      if (draft !== undefined) {
        setInput(draft);
        settingsDialog.set(null);
      }
      void refreshChatListMetadata();
    } catch (err) {
      console.error('Failed to create chat:', err);
    }
  };

  const {
    handleIncomingDesktopAction, handleOpenEmailAttachment, confirmationCards, confirmationArrivalRef,
    hasPendingRequests, pendingMacros, setPendingMacros, resolveLayoutProposal,
    appearanceEditorDraft, setAppearanceEditorDraft,
  } = useChatDesktopActions({
    desktopView, userId: user?.id, dialogs, messagesRef, setChats, layouts, setLayoutPreview,
    appearancePreview, confirmationComposer,
  });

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
    ...composer, composerScopeRef, composerMountedRef, confirmationComposer, activeReply, handleSend,
  });

  const voice = useChatVoice({
    t, desktopView, composerScopeRef, composerMountedRef, manualVoiceRef, confirmationComposer, setInput,
    handleSend, sending, roomCreated, roomLoading, preferredModel, diceMode, currentAvatarStateRef,
    streams, ttsPlayback, audibleVoice, liveVoice, voiceRequests, cancelVoiceReply,
  });

  const { runRoomAgentSequence } = useChatStreams({
    t, userId: user?.id, desktopView, viewChatIdRef, streams, history, delivery, library,
    models, unread, voice,
    voiceReplies, composerMountedRef, conversationCaptionRef, variantSwitchBusyRef, captureSendOrigin,
    applyAvatarState, applyRoom, handleIncomingDesktopAction, finishDiceRoll,
  });

  const performLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };
  function onSidebarChatRemoved(chatId: number) {
    workspace.removeTab(chatId);
    if (viewChatIdRef.current === chatId) {
      setViewChatId(null);
      setMessages([]);
      setShellView('home');
    }
  }

  const themeSettings = useThemeSettings(
    appearanceShell ? appearanceProfile?.id ?? 'preview' : null,
    () => {
      settingsDialog.set(null);
      performLogout();
    },
    async (chatId, open) => {
      const scope = libraryScopeRef.current;
      const epoch = libraryEpochRef.current;
      const current = () => scope === libraryScopeRef.current && epoch === libraryEpochRef.current;
      try {
        await loadChats();
        if (current() && open !== false) await selectChat(chatId);
      } catch (error) {
        if (current()) toast.error(error instanceof Error ? error.message : t('auth.error.generic'));
      }
    },
    profile => setLayoutPreview(profile ? { profile } : undefined),
  );

  const openJoinedRoom = async (chatId: number) => {
    await loadChats();
    await selectChat(chatId);
    setRoomOpen(true);
  };

  const shellReturnButton = appearanceShell ? (
    <button type="button" className={s.roomTrigger} onClick={returnToAppearanceShell}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m12 19-7-7 7-7M5 12h14" />
      </svg>
      {t('appearance.shellReturn')}
    </button>
  ) : null;
  const chatSidebar = (
    <ChatLibrarySidebar key="chat-list" ref={chatSidebarRef}
      sidebarWidth={sidebarWidth} desktopView={desktopView} user={user} library={library}
      history={history} getUnread={getUnread} menus={menus} dialogs={dialogs} selectChat={selectChat}
      handleCreateChat={handleCreateChat} libraryOpen={tabsEnabled ? libraryOpen : undefined}
      closeChatLibrary={closeChatLibrary} shellReturnButton={shellReturnButton}
    />
  );

  const toolsTrigger = layout.tools === 'header'
    ? <ToolsHeaderButton className={s.chatFindTrigger} onOpen={() => setRoomOpen(false)} />
    : null;

  const nativeConfirmationRequired = confirmationBridge.cards.some(card =>
    !card.customizable && confirmationCards.some(item => confirmationCardId(item) === card.id),
  );
  const customConfirmationRendering = Boolean(
    appearanceShell && shellOpen && shellHandlesConfirmations && !nativeConfirmationRequired,
  );
  const shellBindings = {
    t, user, desktopView, library, history, voice, models, dice, attachments, messageActions,
    ttsPlayback, themeSettings, confirmationBridge, dialogs, libraryOpen,
  };
  const shell = useChatShellState({
    ...shellBindings, locale, appearanceProfile, appearanceTheme, shellOpen, shellView,
    shellHandlesConfirmations, widgets, hasWidgets, delivery, roomState,
    confirmationComposer, confirmationCards, hasPendingRequests, nativeConfirmationRequired,
    sending, showTokens, diceRollEnabled, composerEpoch: composerScopeRef.current.epoch,
  });
  const { appearanceState, widgetState, shellVisible, themeEffectsBridge } = shell;
  const { handleShellAction, readShellDocument, completeShellRequest } = useChatShellActions({
    ...shellBindings, shell, appearanceShell, viewChatIdRef, setShellOpen, setShellView,
    setShellHandlesConfirmations, setShellConfirmationRequest, chatSidebarRef, tabsEnabled,
    setLibraryOpen, closeChatLibrary, selectChat, handleCreateChat, handleOpenEmailAttachment,
    cancelVoiceReply, send,
  });

  const conversation = (
      <main key="conversation" className={s.main}>
        {appearanceShell && (
          <div className={s.shellNavigation}>
            {shellReturnButton}
          </div>
        )}
        {(tabsEnabled || layout.tools === 'toolbar') && (
          <ChatWorkspaceBar>
            {tabsEnabled && (
              <ChatWorkspaceTabs tabs={workspace.tabs} activeId={viewChatId}
                libraryOpen={libraryOpen} libraryTrigger={libraryTrigger}
                onToggleLibrary={() => setLibraryOpen(open => !open)}
                onSelect={id => void selectChat(id)} onClose={closeWorkspaceTab}
                onPin={workspace.togglePin} />
            )}
            {layout.tools === 'toolbar' && (
              <ToolsToolbar favorites={workspace.tools} onFavorite={workspace.setFavorite}
                activeChatId={viewChatId} onOpen={() => setRoomOpen(false)} />
            )}
          </ChatWorkspaceBar>
        )}
        {layoutPreview && (
          <ChatLayoutPreviewBar key={layoutPreview.proposalId ?? layoutPreview.profile.id} profile={layoutPreview.profile}
            layouts={layouts} fromSettings={!layoutPreview.proposalId}
            onClose={() => {
              if (!layoutPreview.proposalId) {
                setLayoutEditorDraft(layoutPreview.profile);
                settingsDialog.set({});
              }
              setLayoutPreview(undefined);
            }}
            onApply={() => {
              if (layoutPreview.proposalId) resolveLayoutProposal(layoutPreview.proposalId);
              else setLayoutPreview(undefined);
            }}
          />
        )}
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
              macros={{ items: pendingMacros, onDismiss: index => setPendingMacros(items => items.filter((_, i) => i !== index)) }}
            />
            <ChatComposerPanel
              chatId={viewChatId} mode={layout.composer} drop={composerDrop}
              composer={composer} voice={voice} followups={followups} dice={diceRollEnabled ? dice : undefined}
              voicePreviewRef={voicePreviewRef} conversationCaptionRef={conversationCaptionRef}
              onAttach={() => setShowAttachModal(true)}
              onStop={() => { cancelVoiceReply(viewChatId); api.stopRoomStream(viewChatId); }}
              confirmations={{
                items: confirmationCards, order: confirmationArrivalRef.current, composer: confirmationComposer,
                request: shellConfirmationRequest, custom: customConfirmationRendering,
                bridge: hasWidgets || (appearanceShell && shellHandlesConfirmations) ? confirmationBridge.api : undefined,
              }}
            />
          </>
        )}
      </main>
  );

  const roomSidebar = <ChatRoomSidebar key="room" open={roomOpen} onJoin={openJoinedRoom} {...roomSidebarProps} />;

  const toolsSidebar = (
    <ToolsPanel key="tools" placement={layout.tools} side={layout.chatSide === 'right' ? 'left' : 'right'}
      plan={user?.plan || 'free'} isAdmin={user?.is_admin || 0} activeChatId={viewChatId}
      onImageClick={openMessageImage} onChatSelect={selectChat} />
  );

  return (
    <div className={s.layout} data-chat-view={viewId}
      onPointerDownCapture={event => {
        desktopView.focus();
        if (!shellVisible && library.search.active && event.target instanceof Element && !event.target.closest('[data-chat-search]')) {
          library.search.clear();
        }
      }}
      onFocusCapture={desktopView.focus}
      data-shell-open={shellVisible} data-layout-side={layout.chatSide} data-layout-column={layout.column}
      data-layout-density={layout.chatList} data-layout-messages={layout.messages}
      data-layout-custom={Boolean(activeLayout || layoutPreview)}
    >
      {createPortal(<WidgetsHost loadWidgets={false} bridge={{
        state: widgetState,
        onAction: action => handleShellAction(action, true),
        onRequest: (request, context) => readShellDocument(request, context, 'widget'),
        onCancelRequest: themeSettings.cancelRequest,
        onRequestComplete: completeShellRequest,
        resolvePendingImage,
      }} />, document.body)}
      {appearanceShell && (
        <AppearanceShell key={`${api.API_BASE}:${user?.id}`} shell={appearanceShell}
          state={appearanceState}
          theme={appearanceProfile ? {
            id: appearanceProfile.id,
            name: appearanceProfile.name,
            revision: appearanceProfile.revision,
          } : undefined}
          onRetry={() => setShellOpen(true)}
          visible={shellVisible} onAction={handleShellAction} onClose={() => setShellOpen(false)}
          onReadDocument={readShellDocument} resolvePendingImage={resolvePendingImage} onVisibility={themeEffectsBridge.setVisible}
          onCancelRequest={themeSettings.cancelRequest}
          onRequestComplete={completeShellRequest}
          onFailure={retained => { if (!retained) setShellOpen(false); }}
        />
      )}
      {tabsEnabled && <div className={s.chatLibraryBackdrop} data-open={libraryOpen} onPointerDown={closeChatLibrary} />}
      {/* The keys preserve mounted chat, folder and tool state when the sides swap. */}
      {layout.chatSide === 'right'
        ? [toolsSidebar, conversation, roomSidebar, chatSidebar]
        : [chatSidebar, conversation, roomSidebar, toolsSidebar]}
      <ChatDialogs
        dialogs={dialogs}
        resolveImageUrl={api.resolveImageUrl}
        onDownload={handleDownloadImage}
        onLogout={performLogout}
        onDeleteChat={chatId => removeSidebarChat(chatId, false)}
        onDeleteImage={handleDeleteImage}
        settings={{
          chatLayouts: layouts,
          initialAppearanceDraft: appearanceEditorDraft,
          initialLayoutDraft: layoutEditorDraft,
          onAppearancePreview: profile => {
            setAppearanceEditorDraft(profile);
            setShellView('home');
            settingsDialog.set(null);
            setShellOpen(true);
          },
          onLayoutPreview: profile => {
            setLayoutEditorDraft(undefined);
            settingsDialog.set(null);
            setLayoutPreview({ profile });
            void queryClient.invalidateQueries({ queryKey: chatPromptKey.slice(0, 3) });
          },
          onClose: () => {
            if (appearanceEditorDraft) setAppearanceEditorDraft(undefined);
            if (layoutEditorDraft) setLayoutEditorDraft(undefined);
            settingsDialog.set(null);
            void queryClient.invalidateQueries({ queryKey: chatPromptKey.slice(0, 3) });
          },
          onAccountChanged: loadChats,
          onAskMcpHelp: handleCreateChat,
          onChatCreated: async chatId => {
            await loadChats();
            await selectChat(chatId);
          },
          onAuthInvalidated: performLogout,
        }}
        attachments={attachments.modal}
        roomInvites={roomInvites}
      />
    </div>
  );
}
