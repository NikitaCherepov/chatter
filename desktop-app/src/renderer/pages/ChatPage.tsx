import {OPEN_WIDGET_SETTINGS_EVENT} from '../lib/widget-arrangement';
import { useNativeWidgetSpeechPublisher } from '../lib/native-widget-speech';
import { MessageItem } from '../components/ChatMessageItem';
import { ChatDialogs, preloadChatSettings, useChatDialogs } from '../components/ChatDialogs';
import { useDesktopChatView, useDesktopChatValue, useDesktopChatAtom, useChatDraft } from '../lib/desktop-chat-view';
import {publicChatRoom} from '../lib/theme-room-requests';
import {useThemeToolSurfaces} from '../lib/theme-tool-surfaces';
import { useChatWorkspace } from '../lib/chat-workspace';
import { ChatWorkspaceBar, ChatWorkspaceTabs } from '../components/ChatWorkspaceTabs';
import type { ChatLayoutProposal } from '../components/ChatLayoutPanel';
import { useChatLayouts } from '../lib/chat-layout-service';
import { useThemeSettings } from '../lib/use-theme-settings';
import {createPortal} from 'react-dom';
import {WidgetsHost} from '../components/WidgetsHost';
import {useRendererRecovery} from '../components/RendererRecovery';
import {useWidgets} from '../lib/widgets';
import {readRuntimeRequest} from '../lib/widget-workspace';
import {useThemeEffectsBridge} from '../lib/use-theme-effects';
import { nativeSettingsTarget } from '../lib/settings-catalog';
import { CHAT_LAYOUT_SIDEBAR_WIDTH, DEFAULT_CHAT_LAYOUT, parseChatLayoutProfile, type ChatLayoutProfile } from '../lib/chat-layout-schema';
import { ChatComposer, ChatComposerInput, ChatComposerTools, ChatConversationBar, ChatVoiceControls, useComposerDrop } from '../components/ChatComposer';
import { ChatFollowupQueue } from '../components/ChatFollowupQueue';
import { ChatFindBar } from '../components/ChatFindBar';
import { WidgetConfirmation } from '../components/WidgetConfirmation';
import type { WidgetProposal } from '../lib/widget-preview';
import type { AppearanceProposal } from '../components/AppearanceConfirmation';
import { AppearanceShell, useCurrentAppearance, useAppearanceShellTheme } from '../components/AppearanceShell';
import { canRunAppearanceAction, canReadAppearanceDocument, type AppearanceBridgeRequest, type AppearanceShellAction, type AppearanceShellState } from '../../main/appearance-shell-types';
import { appearanceMessageActions, canEditChatMessage } from '../lib/appearance-message-actions';
import { parseAppearanceProfile, type AppearanceProfile } from '../lib/appearance-schema';
import { APPEARANCE_APPLIED_EVENT, getAppearancePreview, subscribeAppearancePreview } from '../lib/appearance-runtime';
import { useMessageArrival } from '../lib/use-message-arrival';
import React, { useEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useChatHistory } from '../lib/use-chat-history';
import { applyMessageChange, applyStreamActivity, completedChatMessage, updateChatCache, type ChatPageMessage } from '../lib/chat-message-events';
import { useChatPromptKey, useChatPromptSettings } from '../lib/chat-prompt-queries';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { VirtualMessage } from '../components/VirtualMessage';
import { ChatSidebar, type ChatSidebarHandle } from '../components/ChatSidebar';
import { ChatSidebarList } from '../components/ChatSidebarList';
import { ChatSearchResults, ChatSidebarFilters } from '../components/ChatSidebarSearch';
import { ChatActionsMenu, MessageActionsMenu, useChatContextMenus } from '../components/ChatContextMenus';
import { ChatRoomSidebar, getRoomAvatarClass, getRoomInitial } from '../components/ChatRoomSidebar';
import { useChatRoom } from '../lib/useChatRoom';
import { ChatMessagesScroll } from '../components/ChatMessagesScroll';
import { useAuth } from '../lib/auth';
import { useUnreadChats } from '../lib/useUnreadChats';
import * as api from '../lib/api';
import { interruptedMessage, type RoomStreamSnapshot } from '../lib/room-stream-buffer';
import { RoomStreamState } from '../lib/room-stream-state';
import { LiveVoiceReply, matchesVoiceOrigin } from '../lib/live-voice-reply';
import { useChatLibrary } from '../lib/use-chat-library';
import { useChatMessageActions } from '../lib/use-chat-message-actions';
import { cleanNotificationText, showNativeNotification } from '../lib/chat-notifications';
import { parseMessageLink } from '../lib/message-links';
import { useChatDelivery } from '../lib/use-chat-delivery';
import { useChatSend } from '../lib/use-chat-send';
import { useChatFollowups } from '../lib/use-chat-followups';
import { useChatDice } from '../lib/use-chat-dice';
import { lazyView } from '../components/LazyView';
import { readAttachmentPreview, renderAttachmentPage } from '../lib/attachment-preview';
import { useChatAttachments } from '../lib/use-chat-attachments';
import { confirmationCardId } from '../components/ConfirmationCard';
import { useConfirmationComposer } from '../lib/useConfirmationComposer';
import { useConfirmationBridge } from '../lib/useConfirmationBridge';
import { useChatConfirmations } from '../components/ChatConfirmations/useChatConfirmations';
import type { EmailAttachment } from '../components/ChatConfirmations/types';
import { dispatchAvatarState } from '../components/PixelAvatar';
import { MessageAvatar } from '../components/MessageAvatar';
import { startsMessageDay, messageDate, fullMessageDate } from '../lib/message-dates';
import { messageSpeechText } from '../lib/work-log-content';
import { appearanceMessageContent } from '../lib/appearance-message-content';
import { appearanceMessageInfo } from '../lib/appearance-message-info';
import { appearanceContextSummary } from '../lib/appearance-context';
import { appearanceContentReferences, allowedAppearanceImage } from '../lib/appearance-media';
import type { SetDisplayStatePayload } from '../components/PixelAvatar';
import { ToolsPanel, ToolsHeaderButton, ToolsToolbar } from '../components/ToolsPanel';
import { MemoryPopover } from '../components/MemoryPopover';
import { ChatContextUsage, ChatModelControls } from '../components/ChatModelControls';
import { useChatModels } from '../lib/use-chat-models';
import { openTool, dispatchMapData, setToolsPanelState } from '../lib/tools';
import { useChatVoice } from '../lib/useChatVoice';
import { cleanText, createLiveSpeechPlayback, getTtsSettings, isServerSpeechModel, ttsSpeak, ttsPause, ttsResume, ttsStop, ttsSubscribe, ttsGetPlaybackState, type TtsPlaybackState } from '../lib/tts';
import s from './ChatPage.module.scss';

const AppearanceConfirmation = lazyView(() => import('../components/AppearanceConfirmation').then(m => m.AppearanceConfirmation));
const ChatLayoutConfirmation = lazyView(() => import('../components/ChatLayoutPanel').then(m => m.ChatLayoutConfirmation));
const ChatLayoutPreviewBar = lazyView(() => import('../components/ChatLayoutPanel').then(m => m.ChatLayoutPreviewBar));
const connectionToastId = 'desktop-websocket-reconnect';
const updateNoticeOptions = { id: connectionToastId, richColors: false, action: undefined, duration: 5000 };

export function ChatPage({viewId='main'}:{viewId?:string}={}) {
  const {user}=useAuth();
  return <DesktopChatPage key={JSON.stringify([api.API_BASE,user?.id??null,viewId])} viewId={viewId}/>;
}
function DesktopChatPage({viewId}:{viewId:string}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const connection = useSyncExternalStore(api.onWebSocketConnectionState, api.getWebSocketConnectionState);
  const wasUpdating = useRef(false);
  const notice = connection.serverUpdating && connection.status !== 'failed' ? 'updating' : connection.status;
  const reconnectAttempt = notice === 'reconnecting' ? connection.attempt : 0;
  const notifyIfUpdating = useCallback(() => {
    const current = api.getWebSocketConnectionState();
    if (!current.serverUpdating || current.status === 'failed') return false;
    toast.info(t('chat.desktopConnection.updating'), updateNoticeOptions);
    return true;
  }, [t]);

  useEffect(() => {
    const id = connectionToastId;
    if (notice === 'updating') {
      notifyIfUpdating();
    } else if (notice === 'connected' && wasUpdating.current) {
      toast.success(t('chat.desktopConnection.ready'), { id, richColors: false, action: undefined, duration: 3000 });
    } else if (notice === 'reconnecting') {
      toast.loading(t('chat.desktopConnection.waiting', { attempt: reconnectAttempt, total: connection.maxAttempts }), { id, duration: Infinity, action: undefined });
    } else if (notice === 'failed') {
      toast.error(t('chat.desktopConnection.failed'), { id, richColors: true, duration: Infinity,
        action: { label: t('chat.desktopConnection.retry'), onClick: api.reconnectWebSocket } });
    } else { toast.dismiss(id); }
    wasUpdating.current = connection.serverUpdating;
  }, [notice, reconnectAttempt, connection.maxAttempts, connection.serverUpdating, notifyIfUpdating, t]);
  const { user, logout } = useAuth();
  const appearanceProfile = useCurrentAppearance();
  const appearancePreview = useSyncExternalStore(subscribeAppearancePreview, getAppearancePreview);
  const appearanceTheme = useAppearanceShellTheme();
  const appearanceShell = appearanceProfile?.shell;
  const recovery = useRendererRecovery();
  const widgets = useWidgets(recovery.ready && !recovery.safeMode);
  const hasWidgets = recovery.ready && !recovery.safeMode && !!widgets.data?.instances.length;
  const workspaceContent = appearanceShell?.scope === 'workspace' || hasWidgets;
  const [shellOpen, setShellOpen] = useState(Boolean(appearanceShell));
  const [shellHandlesConfirmations, setShellHandlesConfirmations] = useState(false);
  const [shellConfirmationRequest, setShellConfirmationRequest] = useState<{ id: string } | null>(null);
  const confirmationBridge = useConfirmationBridge();
  const [shellView, setShellView] = useState<'home' | 'conversation'>('home');
  const shellSendPending = useRef(false);
  const shellMessageActionsPending = useRef(new Set<string>());
  const [appearanceEditorDraft, setAppearanceEditorDraft] = useState<AppearanceProfile>();
  useEffect(() => {
    const done = (event: Event) => {
      setAppearanceEditorDraft(undefined);
      const { id, revision } = (event as CustomEvent).detail;
      // A previewed proposal is temporarily absent from the queue, so its card
      // cannot receive the applied event. Resolve it here while it is suspended.
      setAppearanceProposals(items => items.filter(item => item.profile.id !== id || item.profile.revision !== revision));
    };
    window.addEventListener(APPEARANCE_APPLIED_EVENT, done);
    return () => window.removeEventListener(APPEARANCE_APPLIED_EVENT, done);
  }, []);
  useEffect(() => setAppearanceEditorDraft(undefined), [user?.id, api.API_BASE]);
  useEffect(() => {
    setShellOpen(Boolean(appearanceShell));
    setShellView('home');
  }, [appearanceShell?.entry, appearanceShell?.files, appearanceShell?.language, appearanceShell?.scope, user?.id, api.API_BASE]);
  const navigate = useNavigate();
  const layouts = useChatLayouts();
  const [layoutPreview, setLayoutPreview] = useState<{ profile: ChatLayoutProfile; proposalId?: string }>();
  const themeSettings = useThemeSettings(appearanceShell ? appearanceProfile?.id ?? 'preview' : null, () => {
    settingsDialog.set(null); logout(); navigate('/login', { replace: true });
  },(chatId,open)=>{
    const scope=libraryScopeRef.current,epoch=libraryEpochRef.current;
    void (async()=>{
      await loadChats();if(scope!==libraryScopeRef.current||epoch!==libraryEpochRef.current)return;
      if(open!==false)await selectChat(chatId);
    })().catch(error=>{if(scope===libraryScopeRef.current&&epoch===libraryEpochRef.current)toast.error(error.message);});
  },profile=>setLayoutPreview(profile?{profile}:undefined));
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

  const desktopView=useDesktopChatView(JSON.stringify([api.API_BASE,user?.id??null]),viewId);
  const dialogs = useChatDialogs(desktopView, Boolean(appearanceShell && shellOpen));
  const { settings: settingsDialog, openMessageImage, openAttachment, requestImageDelete } = dialogs;
  const viewChatId=desktopView.chatId,setViewChatId=desktopView.select;
  const viewChatIdRef = useRef<number | null>(viewChatId);
  viewChatIdRef.current = viewChatId;
  const chatSelectionVersionRef = useRef(0);
  const { chatAnchor, messageAnchor, closeChatMenu, closeMsgMenu, handleKebabClick, handleMsgKebabClick } = useChatContextMenus(viewChatId);
  const contextMenuChatId = chatAnchor?.id ?? null;
  const library = useChatLibrary({
    desktopView, userId: user?.id, viewChatIdRef, chatSelectionVersionRef, closeChatMenu,
    onChatRemoved: onSidebarChatRemoved,
  });
  const {
    chatsRef, setChats, loadChats, refreshChatListMetadata, getCurrentChatFilters, chatFilterOptions,
    libraryScopeRef, libraryEpochRef, search, shellLibrary, promoteChat,
    removeSidebarChat, setSidebarBotHidden, handleExportChat, createSidebarFolder,
  } = library;
  const {
    chats, chatFolders, loadChatSection, libraryBusy,
    renameSidebarChat, renameSidebarFolder, deleteSidebarFolder, moveSidebarChat,
  } = library.list;
  const { query: searchQuery, loading: searchLoading, results: searchResults } = search;
  const tabsEnabled = layout.chatSide === 'top';
  const workspace = useChatWorkspace(JSON.stringify(viewId==='main'?[api.API_BASE,user?.id??null]:[api.API_BASE,user?.id??null,viewId]), viewChatId, chats, tabsEnabled);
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
  const [effectivePersonaImageUrl, setEffectivePersonaImageUrl] = useState<string | null>(null);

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
  useEffect(() => () => cancelVoiceReply(), [api.API_BASE, user?.id, desktopView.viewId, viewChatId, cancelVoiceReply]);
  const createVoiceReply = useCallback((chatId: number, streamId: string) => {
    const reply = new LiveVoiceReply(streamId, id => {
      audibleVoice.current = { chatId, reply };
      return createLiveSpeechPlayback(id, () => toast.error(t('chat.message.speechFailed')));
    }, cleanText);
    if (conversationRef.current?.chatId === chatId) conversationRef.current.holdIfSpeaking(reply);
    return reply;
  }, [t]);
  const syncLiveVoice = useCallback((chatId: number, snapshot: RoomStreamSnapshot | null | undefined) => {
    if (!snapshot || typeof snapshot.speech_text !== 'string' || viewChatIdRef.current !== chatId) return;
    const request = voiceRequests.current.get(chatId);
    if (!matchesVoiceOrigin(snapshot, user?.id, desktopView.viewId, request?.id)
      || request?.completed.has(snapshot.stream_id)) return;
    let active = liveVoice.current;
    if (active?.reply.streamId !== snapshot.stream_id) {
      if (active && !active.finished) active.reply.stop();
      active = { chatId, reply: createVoiceReply(chatId, snapshot.stream_id), finished: false };
      liveVoice.current = active;
    }
    active.reply.update({ ...snapshot, speech_text: snapshot.speech_text });
  }, [createVoiceReply, desktopView.viewId, user?.id]);
  const { incrementUnread, markAsRead, getUnread } = useUnreadChats();
  const queryClient = useQueryClient();
  const [sending, setSending] = useDesktopChatValue(desktopView,"sending",()=>(false));
  const history = useChatHistory({
    desktopView, queryClient, userId: user?.id, sending, viewChatIdRef, chatSelectionVersionRef,
    removeTab: workspace.removeTab,
  });
  const {
    messages, messagesRef, setMessages, messagesChatIdRef, messageCache, messageCacheRef,
    loadingMessages, historyReady, prefetchChat, loadMessages, loadOlderMessages, hasMoreMessages,
    loadingOlderMessages, olderMessagesError, visibleMessages, hiddenMessagesCount, showMoreHidden,
    contextTokens, contextSummary, contextSummaryInsertMessageId, refreshContextTokens,
    messagesScrollRef, suppressNextMessageAutoScrollRef, pendingMessageJumpRef,
    highlightedMessageId, setHighlightedMessageId, highlightedMessageQuery, chatFind, openMessageLink,
  } = history;
  const chatPromptKey = useChatPromptKey(viewChatId);
  const { data: cachedPromptSettings } = useChatPromptSettings(viewChatId);
  const expectedPrompt = !cachedPromptSettings?.settings.room_enabled
    ? cachedPromptSettings?.settings.effective_prompt : null;
  const expectedTypingIdentity = useMemo(() => expectedPrompt
    ? { name: expectedPrompt.name, imageUrl: expectedPrompt.image_url } : null, [expectedPrompt]);
  useEffect(() => {
    if (!expectedPrompt?.image_url) return;
    const image = new Image();
    image.src = api.resolveAuthenticatedAssetUrl(expectedPrompt.image_url, { width: 128 });
  }, [expectedPrompt?.image_url]);
  const streams = useMemo(() => new RoomStreamState(messageCache), [messageCache]);

  useEffect(() => {
    let cancelled = false;
    const loadPersona = async () => {
      if (!viewChatId) {
        setEffectivePersonaImageUrl(null);
        return;
      }
      try {
        const result = await api.apiFetch<{ persona: { image_url: string | null } }>(`/api/v1/chats/${viewChatId}/persona`);
        if (!cancelled) setEffectivePersonaImageUrl(result.persona.image_url || null);
      } catch {
        if (!cancelled) setEffectivePersonaImageUrl(null);
      }
    };
    void loadPersona();
    const refresh = (event?: Event) => {
      const changedChatId = (event as CustomEvent<{ chatId?: number }> | undefined)?.detail?.chatId;
      if (changedChatId === undefined || changedChatId === viewChatId) void loadPersona();
    };
    window.addEventListener('chatter:personas-changed', refresh);
    window.addEventListener('chatter:chat-persona-changed', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('chatter:personas-changed', refresh);
      window.removeEventListener('chatter:chat-persona-changed', refresh);
    };
  }, [viewChatId]);
  const inputDraft = useDesktopChatAtom(desktopView, 'input', () => '', undefined, true);
  const setInput = inputDraft.set;
  const delivery = useChatDelivery({
    t, desktopView, connectionStatus: connection.status, streams, setMessages, setSending, cancelVoiceReply,
  });
  const {
    showTyping, setShowTyping, typingIdentity, setTypingIdentity, streamingState, setStreamingState,
    streamingMsgId, setStreamingMsgId, pendingUserMessageIdByChatRef, clearSendWatchdog,
  } = delivery;
  const captureSendOrigin = useMessageArrival(messages, viewChatId, historyReady);
  const setShowAttachModal = dialogs.attach.set;
  const composerMountedRef = useRef(true);
  const msgMenuId = messageAnchor?.id ?? null;
  const voicePreviewRef = useRef<HTMLOutputElement>(null);
  const conversationCaptionRef = useRef<HTMLDivElement>(null);
  const manualVoiceRef = useRef({ id: 0, pending: false });
  const {
    diceMode, diceStatus, diceValue, changeDiceMode, cycleDiceMode, startDiceRollAnimation, finishDiceRoll,
  } = useChatDice();
  const [roomOpen, setRoomOpen] = useState(false);
  const {
    sidebar: roomSidebarProps, roomInvites, applyRoom, canRegenerateMessage,
    otherRoomHumans, controllableRoomAgents,
  } = useChatRoom({
    view: desktopView, userId: user?.id,
    onClose: () => setRoomOpen(false),
    onManageInvites: () => dialogs.invites.set(true),
    onReloadChats: () => loadChats(),
    onInvalidatePrompt: () => void queryClient.invalidateQueries({ queryKey: chatPromptKey }),
  });
  const { room, loading: roomLoading, onUpdateSettings: updateRoomSettings } = roomSidebarProps;
  const {
    enabled: roomCreated, response_mode: roomMode, next_agent_id: nextRoomParticipant,
    agents: roomCharacters, members: roomMembers,
  } = room;
  const [renamingChatId, setRenamingChatId] = useState<number | null>(null);
  const renamingTitle = useChatDraft();

  useEffect(() => {
    const changed=(event:Event)=>{const detail=(event as CustomEvent<{chatId:number;room?:api.ChatRoom;left?:boolean;membershipChanged?:boolean}>).detail;
      if (detail?.membershipChanged) void loadChats();
      if(detail?.chatId===viewChatIdRef.current){
        if(detail.left){setViewChatId(null);setMessages([]);setRoomOpen(false);}
        else if(detail.room)applyRoom(detail.room);
      }};
    window.addEventListener('chatter:chat-room-changed',changed);
    return ()=>window.removeEventListener('chatter:chat-room-changed',changed);
  }, [applyRoom, user?.id, api.API_BASE, setViewChatId, setMessages, loadChats]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const confirmationComposer = useConfirmationComposer(viewChatId);
  const [appearanceProposals,setAppearanceProposals]=useState<AppearanceProposal[]>([]);
  const [widgetProposals, setWidgetProposals] = useState<WidgetProposal[]>([]);
  const [layoutProposals, setLayoutProposals] = useState<ChatLayoutProposal[]>([]);
  useEffect(() => {
    setAppearanceProposals([]);
    setWidgetProposals([]);
    setLayoutProposals([]);
  }, [viewChatId, user?.id]);

  const resolveLayoutProposal = (id: string) => {
    setLayoutProposals(items => items.filter(item => item.proposal_id !== id));
    setLayoutPreview(preview => preview?.proposalId === id ? undefined : preview);
  };
  useEffect(() => { if (confirmationComposer.comment && !document.querySelector('[data-confirmation-expanded]')) textareaRef.current?.focus(); }, [confirmationComposer.comment?.id]);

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
      settingsDialog.set({ ...target, widgetProjectId: (event as CustomEvent<{projectId?: string}>).detail?.projectId });
    };
    window.addEventListener(OPEN_WIDGET_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_WIDGET_SETTINGS_EVENT, open);
  }, [settingsDialog, desktopView.isFocused, user?.is_admin, user?.role, t]);
  const [notificationsEnabled, setNotificationsEnabledState] = useState(true);
  const [ttsPlayingId, setTtsPlayingId] = useState<number | null>(null);
  const [ttsPlayback, setTtsPlayback] = useState<TtsPlaybackState>(ttsGetPlaybackState);
  const [pendingMacros, setPendingMacros] = useState<Array<{ title: string; description?: string; commands: string[] }>>([]);
  const { controls: modelControls, shellModels, contextLimit, loadModelConfiguration, setPreferredModel } =
    useChatModels(desktopView.scope, user?.plan === 'pro', composerMountedRef);
  const { preferredModel, selectPreferredModel, selectReasoningLevel } = modelControls;

  // Subscribe to TTS state
  useEffect(() => {
    return ttsSubscribe((id, state) => { setTtsPlayingId(id); setTtsPlayback(state); });
  }, []);

  const currentAvatarStateRef = useRef<SetDisplayStatePayload | null>(null);

  const notifyAssistantResponse = useCallback((messageId: number, chatId: number, text: string) => {
    const body = cleanNotificationText(text);
    if (!body || messageId <= 0) return;
    showNativeNotification({ id: `message:${messageId}`, title: 'Chatter', body, chatId });
  }, []);

  useEffect(() => {
    void window.electronAPI.getNotificationsEnabled().then(setNotificationsEnabledState).catch(() => undefined);
    void window.electronAPI.setNotificationLabels({
      open: t('chat.desktopNotifications.openChatter'),
      notifications: t('chat.desktopNotifications.notifications'),
      quit: t('chat.desktopNotifications.quit'),
      searchVerification: t('chat.desktopNotifications.searchVerification'),
    });
    const removeEnabled = window.electronAPI.onNotificationsEnabledChanged(setNotificationsEnabledState);
    const removeOpenChat = window.electronAPI.onNotificationOpenChat(({ chatId }) => {
      if (!Number.isFinite(chatId)||!desktopView.isFocused()) return;
      setViewChatId(chatId);

    });
    return () => {
      removeEnabled();
      removeOpenChat();
    };
  }, [t, setViewChatId]);

  const applyAvatarState = useCallback((state: SetDisplayStatePayload) => {
    currentAvatarStateRef.current = {
      ...(currentAvatarStateRef.current || {}),
      ...state,
      ...(state.clear_loop ? { loop_reaction: undefined } : {}),
    };
    dispatchAvatarState(state);
  }, []);

  const composerScopeRef = useRef({ key: '', epoch: 0 });
  const composerScope = JSON.stringify([api.API_BASE, user?.id, viewChatId]);
  if (composerScopeRef.current.key !== composerScope) composerScopeRef.current = { key: composerScope, epoch: composerScopeRef.current.epoch + 1 };
  const activeReply = viewChatId ? streams.snapshot(viewChatId) : null;
  const attachmentsBlocked = sending && (roomCreated || activeReply?.can_queue_messages !== true);
  const attachments = useChatAttachments({
    desktopView, user, composerEpoch: composerScopeRef.current.epoch, composerMountedRef, attachmentsBlocked, setShowAttachModal,
  });
  const {
    hasAttachments, composerBusyRef, preparingAttachments, chooseComposerAttachments, shellComposer, resolvePendingImage,
  } = attachments;
  const composerDrop = useComposerDrop(!attachmentsBlocked && !confirmationComposer.comment && !preparingAttachments, attachments.handleDroppedFiles);
  useEffect(() => { composerMountedRef.current = true; return () => { composerMountedRef.current = false; }; }, []);

  const restoreRoomStream = (chatId: number) => {
    if (viewChatIdRef.current !== chatId) return;
    const resumed = streams.resume(chatId);
    if (!resumed) return;
    const { snapshot, tempId, original } = resumed;
    setSending(true);
    setStreamingMsgId(tempId);
    setStreamingState(snapshot.content ? 'content' : snapshot.reasoning_content ? 'reasoning' : 'idle');
    const hasActivity = Boolean(snapshot.content || snapshot.reasoning_content || snapshot.tool_status || snapshot.work_log?.length || snapshot.subagents?.length || snapshot.intuition);
    const typing = !hasActivity && !original;
    setShowTyping(typing);
    setTypingIdentity(typing ? { name: snapshot.prompt_name || 'Chatter', imageUrl: snapshot.prompt_image_url ?? null } : null);
    if (!hasActivity) return;
    suppressNextMessageAutoScrollRef.current = true;
    setMessages(previous => {
      const messages = previous.filter(message => message.id !== tempId && message.id !== snapshot.regenerate_message_id);
      return [...messages, { id: tempId, role: 'assistant', content: snapshot.content, reasoning_content: snapshot.reasoning_content || null, tool_status: snapshot.tool_status, intermediate_messages: snapshot.intermediate_messages, work_log: snapshot.work_log,
        created_at: snapshot.created_at, agent_id: snapshot.agent_id, prompt_id: snapshot.prompt_id ?? null,
        prompt_name: snapshot.prompt_name ?? null, prompt_image_url: snapshot.prompt_image_url ?? null,
        streamingIntuition: snapshot.intuition, subagents: snapshot.subagents }];
    });
  };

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
    let request = 0, disposed = false;
    const sync = async () => {
      if (viewChatId === null) return;
      const chatId = viewChatId, currentRequest = ++request;
      const valid = () => !disposed && currentRequest === request && viewChatIdRef.current === chatId;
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
        if (voiceSession?.chatId === chatId && conversationRef.current === voiceSession && workerRevision === voiceSession.workerRevision) {
          const reports = status.conversation_worker_reports_ready ?? (status.conversation_worker_ready ? [status.conversation_worker_ready] : []);
          if (!status.active) voiceSession.delivery = undefined;
          setWorkerReady(reports.filter(report => !report.view_id || report.view_id === desktopView.viewId).map(report => report.worker_id));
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
            if (liveVoice.current?.chatId === chatId && !liveVoice.current.finished) cancelVoiceReply(chatId);
            streams.clear(chatId);
            setShowTyping(false); setTypingIdentity(null); setStreamingState('idle'); setStreamingMsgId(null);
            // A done event may have arrived while history was being fetched.
            if (beforeLoad !== beforeStatus || cached) {
              await loadMessages(chatId, valid);
              if (valid()) restoreRoomStream(chatId);
            }
          }
        }
      } catch { /* Existing live events keep working if status is unavailable. */ }
    };
    void sync();
    const unsubscribe = api.onWebSocketConnect(() => { void sync(); });
    return () => { disposed = true; unsubscribe(); };
  }, [viewChatId, messageCache, cancelVoiceReply, syncLiveVoice, streams, setSending, setShowTyping, setTypingIdentity]);

  // Register global handler for scheduler task_result events
  useEffect(() => {
    return api.onTaskResult((data) => {
      const taskText = cleanNotificationText(data.text);
      if (taskText) {
        showNativeNotification({
          id: `task:${data.chat_id}:${Date.now()}`,
          title: t('chat.desktopNotifications.taskTitle'),
          body: taskText,
          chatId: data.chat_id,
        });
      }
      if (data.chat_id && chatsRef.current.some(chat => chat.id === data.chat_id)) {
        promoteChat(data.chat_id);
      } else if (data.chat_id || data.is_new_chat) {
        // A task can target a chat outside the pages loaded in this client.
        void loadChats();
      }

      if (data.chat_id) messageCache.changed(data.chat_id);
      if (data.chat_id && data.chat_id === viewChatId) {
        // Task belongs to currently open chat — reload messages from DB
        loadMessages(data.chat_id);
      } else if (data.chat_id) {
        incrementUnread(data.chat_id);
      }
    });
  }, [viewChatId, loadChats, t, promoteChat, messageCache]);

  // External clients write into the same backend chat. Refresh the open
  // conversation when their user message and final answer are persisted.
  useEffect(() => api.onChatUpdated((data) => {
    // Known chats need only a local reorder, not a sidebar reset + refetch.
    if (chatsRef.current.some(chat => chat.id === data.chat_id)) {
      promoteChat(data.chat_id);
    } else {
      // Preserve discovery of new/external chats not loaded in this client yet.
      void loadChats();
    }
    messageCache.changed(data.chat_id);
    if (data.chat_id === viewChatId) {
      void loadMessages(data.chat_id);
    } else if (data.phase === 'assistant') {
      incrementUnread(data.chat_id);
    }
  }), [viewChatId, loadChats, promoteChat, messageCache]);

  useEffect(() => api.onBackendRestored(() => {
    void loadChats();
    void loadModelConfiguration();
    const chatId = viewChatIdRef.current;
    if (chatId !== null) void loadMessages(chatId).then(() => restoreRoomStream(chatId));
  }), [loadChats, loadMessages, loadModelConfiguration]);

  const selectChat = useCallback(async (chatId: number) => {
    if (appearanceShell?.scope !== 'workspace') setShellOpen(false);
    if (appearanceShell) setShellView('conversation');
    const selectionScope = libraryScopeRef.current, selectionEpoch = libraryEpochRef.current;
    const version = ++chatSelectionVersionRef.current;
    setViewChatId(chatId);
    if (libraryOpen) closeChatLibrary();
    try {
      const metadata = await api.getChatFolders(getCurrentChatFilters(),undefined,chatId);
      if(!metadata.active_chat)throw new api.ApiError(404,'chat_not_found');
      if (selectionScope === libraryScopeRef.current && selectionEpoch === libraryEpochRef.current && chatSelectionVersionRef.current === version)
        setChats(previous=>{const item=metadata.active_chat!;return previous.some(chat=>chat.id===item.id)?previous.map(chat=>chat.id===item.id?{...chat,...item}:chat):[item,...previous];});
    } catch (error) {
      if (error instanceof api.ApiError && (error.status === 404 || error.status === 403)) {
        workspace.removeTab(chatId);
        if (chatSelectionVersionRef.current === version) setViewChatId(null);
      }
    }
  }, [appearanceShell, setViewChatId, libraryOpen, closeChatLibrary, getCurrentChatFilters, setChats,
    libraryScopeRef, libraryEpochRef, workspace.removeTab]);

  const {
    editingMsgId, editingDraft, editingWidth, openReasoningId, openToolCallsId,
    switchingVariantId, variantSwitchBusyRef, forking,
    handleDeleteMessage, handleStartEdit, handleSaveEdit, handleCancelEdit,
    handleForkFromMessage, handleActivateVariant, handleCopyMessage, handleDownloadDocx, handleSendToTelegram,
    handleDeleteAttachment, handleDownloadImage, handleDeleteImage, handleToggleReasoning, handleToggleToolCalls,
  } = useChatMessageActions({
    desktopView, viewChatIdRef, userId: user?.id, sending, ttsPlayingId,
    history,
    viewer: dialogs.viewer, closeMsgMenu, loadChats, selectChat,
  });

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
      selectChat(res.chat_id);
      if (draft !== undefined) {
        setInput(draft);
        settingsDialog.set(null);
      }
      void refreshChatListMetadata();
    } catch (err) {
      console.error('Failed to create chat:', err);
    }
  };

  const resolveImageUrl = useCallback((url: string, thumbnailWidth?: number) => (
    api.resolveAuthenticatedAssetUrl(url, { width: thumbnailWidth })
  ), []);

  const handleOpenEmailAttachment = useCallback((attachment: EmailAttachment) => {
    if (attachment.mime_type.toLowerCase().startsWith('image/')) {
      openMessageImage(resolveImageUrl(attachment.url));
      return;
    }

    const existingAttachment = messagesRef.current
      .flatMap(message => message.attachments || [])
      .find(candidate => candidate.url === attachment.url);

    const encodedFilename = attachment.url.split('/').pop()?.split(/[?#]/)[0] || attachment.name;
    let filename = encodedFilename;
    try {
      filename = decodeURIComponent(encodedFilename);
    } catch {
      // Keep the encoded filename when the URL contains malformed escaping.
    }

    openAttachment({
      ...attachment,
      filename: existingAttachment?.filename || filename,
      extracted_text: existingAttachment?.extracted_text || '',
    });
  }, [resolveImageUrl, openMessageImage, openAttachment]);

  const { handleDesktopRequest, confirmationArrivalRef, pendingCards } = useChatConfirmations({
    viewChatId, setViewChatId, handleOpenEmailAttachment,
  });

  const handleIncomingDesktopAction = React.useEffectEvent((action: api.DesktopActionPayload) => {
    if (action.action === 'suggest_chat_layout' && action.value) {
      try {
        const value = action.value as ChatLayoutProposal;
        if (typeof value.proposal_id !== 'string') return;
        const profile = parseChatLayoutProfile(value.profile);
        if (!confirmationArrivalRef.current.has(value.proposal_id)) {
          confirmationArrivalRef.current.set(value.proposal_id, confirmationArrivalRef.current.size);
        }
        setLayoutProposals(items => items.some(item => item.proposal_id === value.proposal_id)
          ? items : [...items, { proposal_id: value.proposal_id, profile }]);
      } catch { /* Ignore invalid payloads from an incompatible server. */ }
      return;
    }
    if (action.action === 'suggest_widget' && action.value) {
      const value = action.value as WidgetProposal;
      if (typeof value.proposal_id !== 'string' || typeof value.projectId !== 'string' || typeof value.version !== 'string' || typeof value.scope !== 'string') return;
      if (!confirmationArrivalRef.current.has(value.proposal_id)) confirmationArrivalRef.current.set(value.proposal_id, confirmationArrivalRef.current.size);
      setWidgetProposals(items => [...items.filter(item => item.projectId !== value.projectId || item.scope !== value.scope), value]);
      return;
    }
    if(action.action==='suggest_appearance'&&action.value){
      try{
        const value=action.value as AppearanceProposal, profile=parseAppearanceProfile(value.profile);
        if(typeof value.proposal_id!=='string')return;
        if(!confirmationArrivalRef.current.has(value.proposal_id))confirmationArrivalRef.current.set(value.proposal_id,confirmationArrivalRef.current.size);
        setAppearanceProposals(items=>items.some(item=>item.proposal_id===value.proposal_id)?items:[...items,{proposal_id:value.proposal_id,profile,local_draft:value.local_draft}]);
      }catch{ /* Ignore invalid proposals from an incompatible server. */ }
      return;
    }
    if (action.action === 'suggest_macro' && action.value) {
      const val = action.value as { title?: string; description?: string; commands?: string[] };
      if (val.title && val.commands?.length) {
        setPendingMacros(prev => [...prev, { title: val.title!, description: val.description, commands: val.commands! }]);
      }
    }
    if (action.action === 'chat_title_update' && action.value) {
      const val = action.value as { chat_id?: number; title?: string };
      if (val.chat_id && val.title) {
        setChats(prev => prev.map(c =>
          c.id === val.chat_id ? { ...c, title: val.title! } : c
        ));
      }
    }
    handleDesktopRequest(action);
  });

  useEffect(() => api.onDesktopAction(action => handleIncomingDesktopAction(action)), []);

  useEffect(() => api.onMapUpdate((data) => {
    openTool('map');
    dispatchMapData(data);
  }), []);

  // Manual agent trigger now runs server-side (POST /room/run): the server
  // streams room_agent_* events to every room reader, so the initiator's UI
  // is driven by the same onRoomEvent handler as everyone else's.
  const runRoomAgentSequence = useCallback(async (agentIds: number[]) => {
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
  }, [viewChatId, t, setSending]);

  // Keep one subscription per mounted view. React routes events to the last committed chat and callbacks.
  const onRoomEvent = React.useEffectEvent((event: api.RoomEvent) => {
    if (event.type === 'chat_pending_messages_changed') return;
    if (event.type === 'chat_conversation_worker_ready' || event.type === 'chat_conversation_worker_consumed'
        || event.type === 'chat_conversation_worker_delivery' || event.type === 'chat_conversation_worker_delivery_failed') {
      const session = conversationRef.current;
      if (event.type === 'chat_conversation_worker_ready') {
        console.info('[conversation-worker] ready received', {
          chatId: event.chat_id, workerId: event.worker_id,
          activeChatId: session?.chatId, viewId: desktopView.viewId, reportViewId: event.view_id,
          ownerMatches: event.owner_user_id === user?.id,
        });
      }
      if (!session || session.chatId !== event.chat_id) return;
      session.workerRevision++;
      if (event.type === 'chat_conversation_worker_ready') {
        if (event.owner_user_id !== user?.id || (event.view_id && event.view_id !== desktopView.viewId)) return;
        setWorkerReady(ids => ids.includes(event.worker_id) ? ids : [...ids, event.worker_id]);
      } else if (event.type === 'chat_conversation_worker_consumed' || event.type === 'chat_conversation_worker_delivery_failed') {
        if (session.delivery?.workerId === event.worker_id) session.delivery = undefined;
        setWorkerReady(ids => ids.filter(id => id !== event.worker_id));
      } else if (event.view_id === desktopView.viewId && session.delivery?.requestId === event.voice_request_id) {
        if (event.status === 'missing') {
          session.delivery = undefined;
          setWorkerReady(ids => ids.filter(id => id !== event.worker_id));
        }
        if (event.status !== 'started' && voiceRequests.current.get(event.chat_id)?.id === event.voice_request_id)
          voiceRequests.current.delete(event.chat_id);
      }
      return;
    }
    // The newspaper reader's temporary chat is invisible to the main UI: no
    // unread badges, no native notifications, no stream bookkeeping. The
    // reader consumes its events through api.subscribeRoomEvents().
    if (api.isNewspaperChat(event.chat_id)) return;
    // Run before the active-chat guard: messages in background rooms count too.
    if (
      event.type === 'chat_user_message_saved'
      || event.type === 'room_user_message'
      || (event.type === 'chat_agent_done' && event.result?.message_id)
    ) {
      promoteChat(event.chat_id);
    }
    clearSendWatchdog(event.chat_id);
    const frame = streams.track(event);
    if (!frame) return;
    const { stream, regeneration, snapshot: accumulatedStream, failedSnapshot } = frame;

    if (event.type === 'chat_queue_done') {
      const session = conversationRef.current;
      if (session?.chatId === event.chat_id && session.delivery) {
        session.delivery = undefined;
        setWorkerReady(ids => [...ids]);
      }
      voiceRequests.current.delete(event.chat_id);
      if (liveVoice.current?.chatId === event.chat_id && !liveVoice.current.finished) cancelVoiceReply(event.chat_id);
    } else if (event.type === 'chat_agent_error' && (
      (event.stream_id && liveVoice.current?.reply.streamId === event.stream_id)
      || matchesVoiceOrigin(event, user?.id, desktopView.viewId, voiceRequests.current.get(event.chat_id)?.id)
      || (event.error === 'connection_lost' && event.is_voice && event.view_id === desktopView.viewId
        && event.voice_request_id && event.voice_request_id === voiceRequests.current.get(event.chat_id)?.id)
    )) {
      cancelVoiceReply(event.chat_id);
    }
    if (event.type === 'chat_agent_done' && event.result?.preferred_model_reset) {
      setPreferredModel(null);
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

    updateChatCache(messageCache, event, user?.id, variantSwitchBusyRef.current);
    if (event.chat_id !== viewChatIdRef.current) {
      // Background run finished in another chat: light the unread badge
      // (same as scheduled tasks) and push a native notification with the
      // bot's reply preview. Aborted runs with nothing saved are ignored.
      if (event.type === 'chat_agent_done') {
        const res = event.result ?? {};
        if (!(res.aborted && !res.message_id)) {
          incrementUnread(event.chat_id);
          if (res.message_id) notifyAssistantResponse(res.message_id, event.chat_id, res.reply_text ?? '');
        }
      }
      return;
    }
    if (accumulatedStream && event.stream_id === accumulatedStream.stream_id
      && (event.type === 'chat_agent_start' || Number.isSafeInteger(event.sequence))) {
      syncLiveVoice(event.chat_id, accumulatedStream);
    }
    switch (event.type) {
      case 'room_members_updated': {
        // Someone joined or left — refresh the room (members + shared agents).
        void api.getChatRoom(event.chat_id)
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
          userId: user?.id, viewId: desktopView.viewId, pending: pendingUserMessageIdByChatRef.current,
          stream, variantSwitchBusy: variantSwitchBusyRef.current, callChatId: conversationRef.current?.chatId,
          onVoiceMessage: id => captureSendOrigin(id, conversationCaptionRef.current), setMessages,
        });
        break;
      case 'chat_agent_start': {
        if (!stream) break;
        // Show the "typing" dots first; the assistant bubble is created lazily
        // on the first piece of streamed activity. During regeneration the old
        // bubble owns this waiting state while its text contracts.
        setShowTyping(!regeneration);
        setTypingIdentity(regeneration ? null : { name: stream.promptName, imageUrl: stream.promptImageUrl });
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
        if (event.type === 'chat_intuition' && (!event.snapshot || event.stream_id !== stream.streamId)) break;
        if (event.type === 'chat_agent_token') setStreamingState('content');
        if (event.type === 'chat_agent_reasoning') setStreamingState(state => state === 'idle' ? 'reasoning' : state);
        setShowTyping(false);
        setTypingIdentity(null);
        setMessages(prev => applyStreamActivity(prev, stream, event, accumulatedStream, regeneration));
        break;
      }
      case 'chat_desktop_action': {
        if (event.action === 'execute_macro' && event.value?.commands) {
          (window as any).electronAPI?.executeCommands(event.value.commands).catch(console.error);
        }
        handleIncomingDesktopAction(event as any);
        break;
      }
      case 'chat_display_state': {
        applyAvatarState(event as any);
        break;
      }
      case 'chat_map_update': {
        openTool('map');
        dispatchMapData(event as any);
        break;
      }
      case 'chat_dice_roll': {
        finishDiceRoll(event.roll);
        break;
      }
      case 'chat_agent_done': {
        const tempId = stream?.tempId;
        const res = event.result ?? {};
        if (res.aborted && liveVoice.current && liveVoice.current.reply.streamId === event.stream_id) cancelVoiceReply(event.chat_id);
        // Stopped by a participant with nothing saved — drop the temp
        // bubble instead of replacing it with an empty id=0 message.
        if (res.aborted && !res.message_id) {
          if (tempId !== undefined) {
            setMessages((prev) => res.connection_error
              ? prev.map(message => message.id === tempId ? interruptedMessage(message, res.connection_error) : message)
              : prev.filter((message) => message.id !== tempId));
          }
          if (regeneration) {
            setMessages(prev => prev.some(message => message.id === regeneration.id) ? prev : [...prev, regeneration]);
          }
          setStreamingState('done');
          setStreamingMsgId(null);
          setShowTyping(false);
          break;
        }
        const finalMessage = completedChatMessage(event, messageCache);
        messageCache.accept(event.chat_id, finalMessage);
        const request = voiceRequests.current.get(event.chat_id);
        const voiceKey = event.stream_id ?? `${res.message_id}:${finalMessage.variant_index}`;
        if (!res.aborted && request && res.message_id && typeof res.final_reply_text === 'string'
          && matchesVoiceOrigin(event, user?.id, desktopView.viewId, request.id) && !request.completed.has(voiceKey)) {
          request.completed.add(voiceKey);
          const currentVoice = liveVoice.current;
          if (event.stream_id && (event.voice_request_id || currentVoice?.reply.streamId === event.stream_id)) {
            if (currentVoice && currentVoice.reply.streamId !== event.stream_id && !currentVoice.finished) currentVoice.reply.stop();
            const reply = currentVoice?.reply.streamId === event.stream_id ? currentVoice.reply
              : createVoiceReply(event.chat_id, event.stream_id);
            liveVoice.current = { chatId: event.chat_id, reply, finished: true };
            const intermediates = Array.isArray(res.intermediate_messages) ? res.intermediate_messages.filter((text: unknown): text is string => typeof text === 'string') : [];
            void reply.finish(finalMessage.id, res.speech_text ?? res.final_reply_text, res.speech_intermediates ?? intermediates, finalMessage.content).then(audio => {
              if (!audio || !composerMountedRef.current || messageCacheRef.current !== messageCache) return;
              const sameVariant = (message: api.Message) => message.id === finalMessage.id
                && (message.variant_index ?? 0) === finalMessage.variant_index && message.content === finalMessage.content;
              const cached = messageCache.read(event.chat_id)?.messages.find(sameVariant);
              if (cached) messageCache.accept(event.chat_id, { ...cached, audio });
              if (viewChatIdRef.current === event.chat_id) setMessages(prev => prev.map(message => sameVariant(message) ? { ...message, audio } : message));
            }).catch(error => console.warn('[TTS] live speech save failed', error));
          } else if (res.final_reply_text.trim()) {
            legacyVoiceMessage.current = { chatId: event.chat_id, messageId: finalMessage.id };
            ttsSpeak(finalMessage.id, res.final_reply_text);
          }
        }
        setMessages((prev) => {
          const withoutTemp = tempId === undefined ? prev : prev.filter((message) => message.id !== tempId);
          return withoutTemp.some((message) => message.id === finalMessage.id)
            ? withoutTemp.map((message) => message.id === finalMessage.id ? finalMessage : message)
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
        if (res.message_id) notifyAssistantResponse(res.message_id, event.chat_id, finalMessage.content);
        refreshContextTokens(event.chat_id);
        break;
      }
      case 'chat_agent_error': {
        if (library.clearPendingActivity(event.chat_id)) void loadChats();
        const updating = event.error === 'server_update_in_progress';
        const error = updating ? t('chat.desktopConnection.updating') : event.message ?? t('chat.room.agentError', { error: event.error });
        if (stream) {
          setMessages((prev) => {
            const existing = prev.find(message => message.id === stream.tempId);
            const partial: ChatPageMessage = interruptedMessage({ ...(existing ?? {
              id: stream.tempId, role: 'assistant', content: failedSnapshot?.content ?? '',
              reasoning_content: failedSnapshot?.reasoning_content ?? null,
              work_log: failedSnapshot?.work_log, intermediate_messages: failedSnapshot?.intermediate_messages,
              created_at: failedSnapshot?.created_at ?? Math.floor(Date.now() / 1000),
              prompt_name: stream.promptName, prompt_image_url: stream.promptImageUrl,
            }) }, error);
            return existing ? prev.map(message => message.id === stream.tempId ? partial : message) : [...prev, partial];
          });
        }
        if (regeneration) {
          setMessages(prev => prev.some(message => message.id === regeneration.id) ? prev : [...prev, regeneration]);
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
  useEffect(() => api.subscribeRoomEvents(event => onRoomEvent(event)), []);

  const composer = {
    t, desktopView, userId: user?.id, inputDraft, attachments, manualVoiceRef, textareaRef, sending,
    roomCreated, preferredModel, diceMode, currentAvatarStateRef, notifyIfUpdating,
  };
  const {
    handleSend, questionnaires, handleRegenerate, regenHintMsgId, handleOpenRegenHint, handleCloseRegenHint,
  } = useChatSend({
    ...composer, delivery, library, messages, streams, switchingVariantId, composerScope, expectedTypingIdentity,
    captureSendOrigin, startDiceRollAnimation: diceRollEnabled ? startDiceRollAnimation : undefined,
    voicePreviewRef, conversationCaptionRef, voiceRequests, cancelVoiceReply,
  });
  const {
    queueProps, canFollowUp, canQueue, handleKeyDown, sendFollowup, submitComposer, focusComposer,
  } = useChatFollowups({
    ...composer, composerScopeRef, composerMountedRef, confirmationComposer, activeReply, handleSend,
  });

  const {
    conversationRef, setWorkerReady, handleVoiceAction, cancelRecording,
    isRecording, isTranscribing, voiceRequesting, voiceError, voiceTranscript, voicePartial, voicePreview,
    conversationActive, conversationMuted, callStatus, conversationStatus, voiceQueue, conversationBar, voiceControls,
  } = useChatVoice({
    t, desktopView, composerScopeRef, composerMountedRef, manualVoiceRef, confirmationComposer, setInput,
    handleSend, sending, roomCreated, roomLoading, preferredModel, diceMode, currentAvatarStateRef,
    streams, ttsPlayback, audibleVoice, liveVoice, voiceRequests, cancelVoiceReply,
  });

  const performLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };
  const toggleNotifications = () => {
    void window.electronAPI.setNotificationsEnabled(!notificationsEnabled)
      .then(setNotificationsEnabledState)
      .catch(() => toast.error(t('settings.toasts.saveSettingFailed')));
  };

  const handleStartRename = (chatId: number) => {
    const chat = chats.find(c => c.id === chatId);
    setRenamingChatId(chatId);
    renamingTitle.set(chat?.title || '');
    closeChatMenu();
  };

  const handleStartDelete = (chatId: number) => {
    dialogs.confirm.set({ kind: 'deleteChat', chatId });
    closeChatMenu();
  };

  function onSidebarChatRemoved(chatId: number) {
    workspace.removeTab(chatId);
    if (viewChatIdRef.current === chatId) {
      setViewChatId(null);
      setMessages([]);
      setShellView('home');
    }
  }

  const handleLeaveRoomFromSidebar = (chatId: number) => removeSidebarChat(chatId, true);
  const handleToggleBotHidden = (chatId: number) => setSidebarBotHidden(chatId, !chats.find(chat => chat.id === chatId)?.bot_hidden);

  const prevMsgCountRef = useRef(0);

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
  }, [messages, historyReady]);

  // ── PixelAvatar: system reactions + IPC bridge ────────────────────────────

  // Listen for avatar state from Electron main process (IPC)
  useEffect(() => {
    const unsub = window.electronAPI?.onAvatarState?.((payload) => {
      applyAvatarState(payload as SetDisplayStatePayload);
    });
    return () => unsub?.();
  }, [applyAvatarState]);

  // Listen for external tool open requests (bot / IPC)
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ toolId?: string }>).detail;
      openTool(detail?.toolId);
    };
    window.addEventListener('chatter:open-tool', handler);
    return () => window.removeEventListener('chatter:open-tool', handler);
  }, []);

  const lastAssistantId = messages.at(-1)?.role === 'assistant' ? messages.at(-1)!.id : null;
  const liveAvatarMessageId = [...messages].reverse().find(message => message.role === 'assistant')?.id ?? null;

  const openJoinedRoom = async (chatId: number) => {
    await loadChats();
    await selectChat(chatId);
    setRoomOpen(true);
  };

  const menuMessage = msgMenuId === null ? undefined : messages.find((message) => message.id === msgMenuId);
  const canEditMenuMessage = canEditChatMessage(menuMessage, user?.id);

  const confirmationCards = [
    ...layoutProposals.map(proposal => (
      <ChatLayoutConfirmation key={proposal.proposal_id} proposal={proposal} layouts={layouts}
        onPreview={() => setLayoutPreview({ profile: proposal.profile, proposalId: proposal.proposal_id })}
        onResolved={() => resolveLayoutProposal(proposal.proposal_id)} />
    )),
    // Keep the proposal for cancel/restore, but remove both its native dialog
    // and projected theme card while the user is trying the proposed interface.
    ...widgetProposals.map(proposal => <WidgetConfirmation key={proposal.proposal_id} proposal={proposal}
      onResolved={() => setWidgetProposals(items => items.filter(item => item.proposal_id !== proposal.proposal_id))} />),
    ...appearanceProposals.filter(proposal => proposal.profile.id !== appearancePreview?.id)
      .map(proposal=><AppearanceConfirmation key={proposal.proposal_id} proposal={proposal} onResolved={()=>setAppearanceProposals(items=>items.filter(item=>item.proposal_id!==proposal.proposal_id))}/>),
    ...pendingCards,
  ];
  const pendingConfirmationIds = confirmationCards.map(confirmationCardId).join('\n');
  useEffect(() => {
    if (confirmationComposer.comment && !pendingConfirmationIds.split('\n').includes(confirmationComposer.comment.id)) confirmationComposer.cancel();
  }, [pendingConfirmationIds, confirmationComposer.comment?.id, confirmationComposer.busy]);

  const shellReturnButton = appearanceShell ? (
    <button type="button" className={s.roomTrigger} onClick={returnToAppearanceShell}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m12 19-7-7 7-7M5 12h14" />
      </svg>
      {t('appearance.shellReturn')}
    </button>
  ) : null;
  const menuChat = contextMenuChatId === null ? undefined : chats.find(chat => chat.id === contextMenuChatId);
  const openSearchResult = (result: api.ChatSearchResult) => {
    setChats(prev => prev.some(chat => chat.id === result.chat_id)
      ? prev
      : [{ id: result.chat_id, title: result.chat_title, created_at: result.created_at, folder_id: result.folder_id ?? null }, ...prev]);
    pendingMessageJumpRef.current = {
      chatId: result.chat_id,
      messageId: result.message_id,
      query: searchQuery.trim(),
    };
    setHighlightedMessageId(null);
    if (result.chat_id === viewChatId) {
      if (libraryOpen) closeChatLibrary();
      void loadMessages(result.chat_id);
    } else void selectChat(result.chat_id);
    search.clear();
  };
  const chatMenu = chatAnchor && (
    <ChatActionsMenu key={chatAnchor.id} anchor={chatAnchor} chat={menuChat} folders={chatFolders}
      busy={libraryBusy} onRename={handleStartRename} onExport={handleExportChat}
      onMove={moveSidebarChat} onToggleHidden={handleToggleBotHidden}
      onLeave={handleLeaveRoomFromSidebar} onDelete={handleStartDelete} />
  );
  const chatSidebar = (
    <ChatSidebar key="chat-list" ref={chatSidebarRef}
      width={sidebarWidth} scope={`${api.API_BASE}:${user?.id ?? ''}:sidebar`}
      libraryOpen={tabsEnabled ? libraryOpen : undefined}
      onCloseLibrary={closeChatLibrary} shellReturnButton={shellReturnButton}
      onNewChat={() => void handleCreateChat()}
      searchDraft={search.searchDraft} onSearchChange={search.change} onClearSearch={search.clear}
      renderFilters={() => <ChatSidebarFilters filters={search.filters} onChange={search.updateFilters} chatFilterOptions={chatFilterOptions} />}
      onCreateFolder={createSidebarFolder} libraryBusy={libraryBusy}
      userName={user?.name || user?.username || ''} onSettings={() => settingsDialog.set({})} preloadSettings={preloadChatSettings}
      notificationsEnabled={notificationsEnabled} onToggleNotifications={toggleNotifications}
      onLogout={() => dialogs.confirm.set({ kind: 'logout' })} menu={chatMenu}
    >
      {search.active ? (
        <ChatSearchResults viewChatId={viewChatId} results={searchResults} loading={searchLoading} onSelect={openSearchResult} />
      ) : (
        <ChatSidebarList {...library.list} viewChatId={viewChatId} contextMenuChatId={contextMenuChatId}
          renamingChatId={renamingChatId} renamingTitle={renamingTitle} setRenamingChatId={setRenamingChatId}
          getUnread={getUnread} prefetchChat={prefetchChat} selectChat={selectChat} handleKebabClick={handleKebabClick} />
      )}
    </ChatSidebar>
  );

  const toolsTrigger = layout.tools === 'header'
    ? <ToolsHeaderButton className={s.chatFindTrigger} onOpen={() => setRoomOpen(false)} />
    : null;

  const nativeConfirmationRequired = confirmationBridge.cards.some(card => !card.customizable
    && confirmationCards.some(item => confirmationCardId(item) === card.id));
  const customConfirmationRendering = Boolean(appearanceShell && shellOpen && shellHandlesConfirmations && !nativeConfirmationRequired);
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
          <div className={s.emptyState}>
            {toolsTrigger && <div className={s.emptyToolsTrigger}>{toolsTrigger}</div>}
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon-placeholder)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <p className={s.emptyStateText}>{t('chat.empty.selectOrCreate')}</p>
          </div>
        ) : (
          <>
            <AnimatePresence>
              {chatFind.open && <ChatFindBar find={chatFind} />}
            </AnimatePresence>
            <div className={s.chatTopBar}>
                <div className={s.headerIdentity}><h1 key={viewChatId} className={s.chatTitle} title={viewChatTitle}>{viewChatTitle || t('chat.sidebar.chats')}</h1><div className={s.headerWidgetSpace} data-widget-dock="top"/></div>
              <ChatModelControls key={viewChatId} {...modelControls} showTokens={showTokens} />
              <div className={s.chatTopActions}>
              {toolsTrigger}
              <button
                type="button"
                className={`${s.chatFindTrigger} ${chatFind.open ? s.chatFindTriggerActive : ''}`}
                onClick={chatFind.show}
                title={t('chat.find.open')}
                aria-label={t('chat.find.open')}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.8-3.8" />
                </svg>
              </button>
              <button
                type="button"
                className={`${s.roomTrigger} ${roomOpen ? s.roomTriggerActive : ''} ${!roomCreated ? s.roomTriggerEmpty : ''}`}
                onClick={() => {
                  if (!roomOpen) setToolsPanelState({ isOpen: false });
                  setRoomOpen(!roomOpen);
                }}
                title={t(!roomCreated ? 'chat.room.createRoom' : 'chat.room.open')}
              >
                {!roomCreated ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
                    <circle cx="9" cy="7" r="4" />
                  </svg>
                ) : (
                  <>
                    <span className={s.roomAvatarStack} aria-hidden="true">
                      <span className={`${s.roomAvatar} ${s.roomAvatarHuman}`}>{(user?.name || user?.username || 'Y').trim().charAt(0).toUpperCase()}</span>
                      {otherRoomHumans.slice(0, 3).map((member) => (
                        <span key={`member-${member.user_id}`} className={`${s.roomAvatar} ${s.roomAvatarHuman}`}>{(member.name || 'U').trim().charAt(0).toUpperCase()}</span>
                      ))}
                      {roomCharacters.slice(0, 3).map((participant) => (
                        <span key={participant.id} className={`${s.roomAvatar} ${getRoomAvatarClass(participant.id)}`}>{getRoomInitial(participant.name)}</span>
                      ))}
                    </span>
                    <span className={s.roomTriggerText}>{t('chat.room.participantCount', { count: otherRoomHumans.length + roomCharacters.length + 1 })}</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points={roomOpen ? '18 15 12 9 6 15' : '9 18 15 12 9 6'} />
                    </svg>
                  </>
                )}
              </button>
              <MemoryPopover chatId={viewChatId} compactTrigger preferredModel={preferredModel} />
              {showTokens && layout.headerDetails === 'full' && (
                <ChatContextUsage contextTokens={contextTokens} locale={locale} />
              )}
              </div>
            </div>
            {/* Room turn controls */}
            {roomCreated && controllableRoomAgents.length > 0 && <div className={s.roomTurnBar}>
              {roomMode === 'manual' ? (
                <>
                  <span className={s.roomTurnLabel}>{t('chat.room.whoRespondsNext')}</span>
                  <div className={s.roomTurnParticipants}>
                    {controllableRoomAgents.map((participant) => (
                      <button
                        key={participant.id}
                        type="button"
                        className={`${s.roomTurnParticipant} ${nextRoomParticipant === participant.id ? s.roomTurnParticipantActive : ''}`}
                        onClick={() => void updateRoomSettings({ next_agent_id: participant.id })}
                      >
                        <span className={`${s.roomTurnAvatar} ${getRoomAvatarClass(participant.id)}`}>{getRoomInitial(participant.name)}</span>
                        <span>{participant.name}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={s.roomActionButton}
                    disabled={sending}
                    onClick={() => void runRoomAgentSequence([
                      controllableRoomAgents.some((participant) => participant.id === nextRoomParticipant)
                        ? nextRoomParticipant!
                        : controllableRoomAgents[0].id,
                    ])}
                  >
                    {t('chat.room.reply')}
                  </button>
                </>
              ) : (
                <>
                  <span className={s.roomTurnLabel}>{t('chat.room.roundOrder')}</span>
                  <div className={s.roomRoundOrder}>
                    {controllableRoomAgents.map((participant, index) => (
                      <React.Fragment key={participant.id}>
                        {index > 0 && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 18 6-6-6-6" /></svg>}
                        <span><b>{index + 1}</b> {participant.name}</span>
                      </React.Fragment>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={s.roomActionButton}
                    disabled={sending}
                    onClick={() => void runRoomAgentSequence(controllableRoomAgents.map((participant) => participant.id))}
                  >
                    {t('chat.room.startSequence')}
                  </button>
                </>
              )}
            </div>}

            <ChatMessagesScroll
              ref={messagesScrollRef}
              className={s.messages}
              contentClassName={s.messagesContent}
              resetKey={viewChatId}
              virtualize
              onReachStart={!loadingMessages && !loadingOlderMessages && !olderMessagesError
                && (hiddenMessagesCount > 0 || hasMoreMessages) ? showMoreHidden : undefined}
              positionScope={`${api.API_BASE}:${user?.id ?? ''}`}
              ready={historyReady}
            >
              {loadingMessages && (
                <div className={s.loadingRow}>{t('chat.messages.loading')}</div>
              )}
              {!loadingMessages && (loadingOlderMessages || olderMessagesError) && (
                <div className={`${s.loadingRow} ${s.historyStatus}`} role="status" aria-live="polite">
                  {olderMessagesError ? <>
                    <span>{t('chat.messages.loadOlderFailed')}</span>
                    <button className={s.loadOlderBtn} onClick={() => { void loadOlderMessages(); }}>
                      {t('common.tryAgain')}
                    </button>
                  </> : t('chat.messages.loading')}
                </div>
              )}
              {visibleMessages.map((msg, index) => (
                <VirtualMessage
                  key={msg.id}
                  id={msg.id}
                  revision={msg}
                  keepMounted={msg.id === streamingMsgId || msg.id === liveAvatarMessageId || msg.id === editingMsgId
                    || msg.id === regenHintMsgId || msg.id === msgMenuId
                    || msg.id === openReasoningId || msg.id === openToolCallsId
                    || msg.id === switchingVariantId || msg.id === ttsPlayingId
                    || Boolean(msg.images?.length || msg.attachments?.length || msg.questionnaire_response)
                    || /(?:`{3,}|~{3,})[ \t]*(?:interactive|jsx|tsx|html|questionnaire|chart|diagram)\b/i.test(msg.content)}
                >
                {startsMessageDay(msg.created_at, visibleMessages[index - 1]?.created_at) && (
                  <div className={s.messageDay} role="separator" aria-label={messageDate(msg.created_at, locale)}>
                    <time dateTime={new Date(msg.created_at * 1000).toISOString()} title={fullMessageDate(msg.created_at, locale)}>{messageDate(msg.created_at, locale)}</time>
                  </div>
                )}
                {contextSummary && msg.id === contextSummaryInsertMessageId && (
                  <section className={s.contextSummaryCard} aria-label={t('chat.contextSummary.title')}>
                    <div className={s.contextSummaryHeader}>
                      <span>{t('chat.contextSummary.title')}</span>
                      <span className={s.contextSummaryMeta}>
                        {t('chat.contextSummary.meta', {
                          count: contextSummary.source_message_count,
                          model: contextSummary.model_name || t('chat.model.automatic'),
                        })}
                      </span>
                    </div>
                    <div className={s.contextSummaryContent}>{contextSummary.content}</div>
                  </section>
                )}
                <MessageItem
                  msg={msg}
                  questionnaires={msg.role === 'assistant' && msg.content?.includes('questionnaire') ? questionnaires : undefined}
                  authorName={msg.role === 'user' && msg.user_id && msg.user_id !== user?.id
                    ? (roomMembers.find((member) => member.user_id === msg.user_id)?.name || `#${msg.user_id}`)
                    : undefined}
                  isOwnUser={msg.role !== 'user' || !msg.user_id || msg.user_id === user?.id}
                  userPersonaImageUrl={effectivePersonaImageUrl}
                  isLastAssistant={msg.id === lastAssistantId}
                  isLiveAvatar={msg.id === liveAvatarMessageId}
                  avatarState={currentAvatarStateRef.current}
                  chatId={viewChatId}
                  canRegenerate={canRegenerateMessage(msg)}
                  isTtsPlaying={ttsPlayingId === msg.id}
                  isReasoningOpen={openReasoningId === msg.id}
                  isToolCallsOpen={openToolCallsId === msg.id}
                  isGenerating={msg.id === streamingMsgId && sending}
                  isRegenHintOpen={regenHintMsgId === msg.id}
                  isEditing={editingMsgId === msg.id}
                  isRegenerating={sending && viewChatId !== null && streams.regenerating.get(viewChatId)?.id === msg.id}
                  searchHighlightQuery={
                    chatFind.messageId === msg.id
                      ? chatFind.query
                      : highlightedMessageId === msg.id
                        ? highlightedMessageQuery
                        : ''
                  }
                  streamingState={msg.id === streamingMsgId ? streamingState : 'idle'}
                  editingDraft={editingDraft}
                  editingWidth={editingMsgId === msg.id ? editingWidth : undefined}
                  sending={sending}
                  showTokens={showTokens}
                  resolveImageUrl={resolveImageUrl}
                  onSetMessages={setMessages}
                  onMessageLink={openMessageLink}
                  onSetViewerImageSrc={openMessageImage}
                  onOpenAttachment={openAttachment}
                  onDownloadImage={handleDownloadImage}
                  onToggleReasoning={handleToggleReasoning}
                  onToggleToolCalls={handleToggleToolCalls}
                  onRegenerate={handleRegenerate}
                  onCopyMessage={handleCopyMessage}
                  onOpenRegenHint={handleOpenRegenHint}
                  onCloseRegenHint={handleCloseRegenHint}
                  onRegenerateWithHint={handleRegenerate}
                  onActivateVariant={handleActivateVariant}
                  variantSwitching={switchingVariantId === msg.id}
                  onMsgKebabClick={handleMsgKebabClick}
                  onSaveEdit={handleSaveEdit}
                  onCancelEdit={handleCancelEdit}
                  onDeleteAttachment={handleDeleteAttachment}
                  onDeleteImage={requestImageDelete}
                />
                </VirtualMessage>
              ))}
              {showTyping && (
                <div className={`${s.messageGroup} ${s.messageGroupAssistant}`}>
                  <div className={s.messageLayout}>
                    <MessageAvatar
                      visible={typingIdentity !== null}
                      imageUrl={typingIdentity?.imageUrl ? resolveImageUrl(typingIdentity.imageUrl, 128) : null}
                      pixelated={!typingIdentity?.imageUrl}
                      live={liveAvatarMessageId === null}
                      thinking={sending && !typingIdentity?.imageUrl}
                      chatId={viewChatId}
                      state={currentAvatarStateRef.current}
                      alt={typingIdentity?.name || 'Chatter'}
                    />
                    <div className={s.messageColumn}>
                      <div className={s.metaRow}><span className={s.messageIdentity}><span className={s.assistantName}>{typingIdentity?.name || 'Chatter'}</span><span>{streamingState === 'reasoning' ? t('chat.message.reasoning') : t('chat.message.typing')}</span></span></div>
                      <div className={s.bubble}>
                        <div className={`${s.typingDots} ${streamingState === 'reasoning' ? s.typingDotsStreaming : ''}`}>
                          <span className={s.dot} />
                          <span className={s.dot} />
                          <span className={s.dot} />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {/* Suggest Macro cards */}
              {pendingMacros.map((macro, macroIdx) => (
                <div key={macroIdx} className={s.suggestMacroCard}>
                  <div className={s.suggestMacroHeader}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="16 18 22 12 16 6" />
                      <polyline points="8 6 2 12 8 18" />
                    </svg>
                    <span className={s.suggestMacroTitle}>{t('chat.macro.title')}</span>
                    <button
                      className={s.suggestMacroClose}
                      onClick={() => setPendingMacros(prev => prev.filter((_, i) => i !== macroIdx))}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                      </svg>
                    </button>
                  </div>
                  <div className={s.suggestMacroName}>{macro.title}</div>
                  {macro.description && (
                    <div className={s.suggestMacroDesc}>{macro.description}</div>
                  )}
                  <div className={s.suggestMacroCommands}>
                    {macro.commands.map((cmd: string, i: number) => (
                      <code key={i} className={s.suggestMacroCmd}>{cmd}</code>
                    ))}
                  </div>
                  <div className={s.suggestMacroActions}>
                    <button
                      className={s.suggestMacroSaveBtn}
                      onClick={async () => {
                        try {
                          await api.apiFetch('/api/v1/macros', {
                            method: 'POST',
                            body: JSON.stringify({
                              title: macro.title,
                              description: macro.description || '',
                              commands: macro.commands,
                              enabled: true,
                              pinned: false,
                            }),
                          });
                          toast.success(t('chat.toasts.macroSaved'));
                          setPendingMacros(prev => prev.filter((_, i) => i !== macroIdx));
                        } catch {
                          toast.error(t('chat.toasts.macroSaveFailed'));
                        }
                      }}
                    >
                      {t('chat.macro.save')}
                    </button>
                    <button
                      className={s.suggestMacroDismissBtn}
                      onClick={() => setPendingMacros(prev => prev.filter((_, i) => i !== macroIdx))}
                    >
                      {t('common.reject')}
                    </button>
                  </div>
                </div>
              ))}
            </ChatMessagesScroll>

            <AnimatePresence>
              {messageAnchor && menuMessage && (
                <MessageActionsMenu key={messageAnchor.id} anchor={messageAnchor}
                  telegramLinked={Boolean(user?.telegram_linked)} canFork={otherRoomHumans.length === 0} forking={forking}
                  canEdit={canEditMenuMessage} hasQuestionnaireResponse={!!menuMessage.questionnaire_response}
                  onCopy={handleCopyMessage} onDownload={handleDownloadDocx} onSendToTelegram={handleSendToTelegram}
                  onFork={handleForkFromMessage} onEdit={handleStartEdit} onDelete={handleDeleteMessage}
                  onClose={closeMsgMenu} />
              )}
            </AnimatePresence>

            <ChatComposer
              mode={layout.composer}
              drop={composerDrop}
              conversationActive={conversationActive}
              attachments={attachments.previews}
              confirmations={{
                items: confirmationCards, order: confirmationArrivalRef.current, composer: confirmationComposer,
                request: shellConfirmationRequest, custom: customConfirmationRendering,
                bridge: hasWidgets || (appearanceShell && shellHandlesConfirmations) ? confirmationBridge.api : undefined,
              }}
            >
              {!roomCreated && !confirmationComposer.comment && (
                <ChatFollowupQueue {...voiceQueue} {...queueProps} />
              )}
              {conversationActive && !confirmationComposer.comment ? (
                <ChatConversationBar {...conversationBar} captionRef={conversationCaptionRef} />
              ) : (
                <>
                  <ChatComposerTools
                    chatId={viewChatId} allowImages={attachments.modal.maxTotalImageBytes > 0} onAttach={() => setShowAttachModal(true)}
                    dice={diceRollEnabled ? { mode: diceMode, status: diceStatus, rolling: diceStatus === 'rolling', value: diceValue, onCycle: cycleDiceMode } : undefined}
                  />
                  <ChatComposerInput
                    draft={inputDraft} textareaRef={textareaRef} voicePreview={voicePreview} voicePreviewRef={voicePreviewRef}
                    confirmation={confirmationComposer} hasConfirmations={!!confirmationCards.length}
                    hasAttachments={hasAttachments} sending={sending} canFollowUp={canFollowUp} canQueue={canQueue}
                    onKeyDown={handleKeyDown} onPaste={attachments.handlePaste}
                    onQueue={() => { void sendFollowup('next'); focusComposer(); }}
                    onStop={() => { cancelVoiceReply(viewChatId); api.stopRoomStream(viewChatId); }}
                    onSubmit={() => { submitComposer(); focusComposer(); }}
                  />
                  <ChatVoiceControls {...voiceControls} />
                </>
              )}
            </ChatComposer>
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

  const shellConfirmationsJSON = JSON.stringify(confirmationCards.map(card => confirmationBridge.cards.find(item => item.id === confirmationCardId(card)) ?? ({
    id: confirmationCardId(card), title: card.props.title ?? card.props.proposal?.profile?.name ?? t('common.confirm'),
    summary: card.props.summary ?? '', ready: false, revision: 0, busy: false, customizable: true, content: [], fields: [], actions: [],
  })));
  const shellConfirmations = useMemo<AppearanceShellState['confirmations']>(() => JSON.parse(shellConfirmationsJSON), [shellConfirmationsJSON]);
  const themeEffectsBridge=useThemeEffectsBridge(themeSettings.state.scopeId,appearanceShell?.assets,ttsPlayback.status==='playing'||ttsPlayback.status==='loading');
  const toolSurfaces=useThemeToolSurfaces(JSON.stringify([api.API_BASE,user?.id??null]),viewChatId,(!!appearanceShell&&shellOpen)||hasWidgets,t);
  const shellState = useMemo<AppearanceShellState>(() => {
    const palette = appearanceProfile?.[appearanceTheme];
    const conversationReady = !!viewChatId && messagesChatIdRef.current === viewChatId && !loadingMessages;
    const canCompose = conversationReady && !conversationActive && !sending && !preparingAttachments && !confirmationComposer.comment;
    const voiceStatus = conversationActive ? 'idle' : voiceRequesting ? 'requesting' : isRecording ? 'recording' : isTranscribing ? 'transcribing' : 'idle';
    const tokens = conversationReady ? contextTokens : null;
    return {
      scopeId: themeSettings.state.scopeId,
      themeEffects: themeEffectsBridge.preferences, themeAudio: themeEffectsBridge.audio,
      ...shellLibrary,
      view: shellView, conversation: { viewId: desktopView.viewId, chatId: viewChatId }, activeChatId: viewChatId,
      messages: workspaceContent && messagesChatIdRef.current === viewChatId ? messages.map(message => ({
        id: message.id, role: message.role, createdAt: message.created_at,
        agentId:message.agent_id??null,agentName:message.prompt_name??null,
        authorId:message.role==='user'?message.user_id??null:null,
        authorName:message.role==='user'?(roomMembers.find(member=>member.user_id===message.user_id)?.name??(message.user_id===user?.id?user?.name:null)??null):null,
        isOwn:message.role==='user'&&(!message.user_id||message.user_id===user?.id),
        timelineIndex: message.timeline_index ?? null, archived: Boolean(message.archived),
        info: appearanceMessageInfo(message),
        ...appearanceMessageContent(message, sending && message.id === streamingMsgId,
          name => t(`toolActivity.names.${name}`, { defaultValue: name })),
        variantIndex: message.variant_index ?? 0, variantCount: message.variant_count ?? 1,
        ...(canEditChatMessage(message, user?.id) && !message.questionnaire_response ? { editableContent: message.content } : {}),
        actions: appearanceMessageActions(message, { sending, forking, switchingVariant: switchingVariantId !== null,
          canEdit: canEditChatMessage(message, user?.id), canRegenerate: canRegenerateMessage(message),
          canRegenerateSpeech: isServerSpeechModel(getTtsSettings().modelId) && Boolean(message.audio?.url) && ttsPlayback.messageId !== message.id,
          canFork: otherRoomHumans.length === 0, canTelegram: Boolean(user?.telegram_linked) }),
      })) : [],
      speech: messagesChatIdRef.current === viewChatId && messages.some(message => message.id === ttsPlayback.messageId) ? ttsPlayback : { messageId: null, status: 'idle' },
      models: shellModels,
      context: { showTokens, limit: contextLimit, tokens: tokens?.current_context_tokens ?? null,
        source:tokens?.context_source??null,measurementStale:tokens?.context_measurement_stale??false,
        summary:workspaceContent?appearanceContextSummary(tokens?.context_summary,t('chat.contextSummary.title')):null,
        cachePercent: tokens && tokens.latest_prompt_tokens > 0 ? Math.max(0, Math.min(100, Math.round(tokens.latest_cache_hit_tokens / tokens.latest_prompt_tokens * 100))) : null,
        messagesTokens: tokens?.messages_tokens ?? null, reasoningTokens: tokens?.reasoning_tokens ?? null,
        systemPromptTokens: tokens?.system_prompt_tokens ?? null, activeMessages: tokens?.active_messages ?? null, archivedMessages: tokens?.archived_messages ?? null,
        latest: tokens ? { modelName: tokens.latest_model_name, promptTokens: tokens.latest_prompt_tokens, completionTokens: tokens.latest_completion_tokens,
          totalTokens: tokens.latest_total_tokens, cacheHitTokens: tokens.latest_cache_hit_tokens, cacheMissTokens: tokens.latest_cache_miss_tokens, reasoningTokens: tokens.latest_reasoning_tokens } : null },
      voice: { status: voiceStatus, canStart: Boolean(canCompose && voiceStatus === 'idle'), error: voiceError,
        call: { status: callStatus, label: conversationStatus, muted: conversationMuted,
          canStart: Boolean(canCompose && voiceStatus === 'idle' && !roomCreated && !roomLoading) },
        partialText: voicePartial,
        transcript: voiceTranscript?.epoch === composerScopeRef.current.epoch ? { id: voiceTranscript.id, text: voiceTranscript.text } : null },
      dice: { enabled: diceRollEnabled, mode: diceMode, value: diceValue, status: diceStatus, canControl: true },
      settings: themeSettings.state,tools:toolSurfaces.state,
      room: viewChatId && !roomLoading ? publicChatRoom(room, viewChatId, user?.id) : undefined,
      confirmations: shellConfirmations,
      messagesLoading: loadingMessages || messagesChatIdRef.current !== viewChatId,
      hasOlderMessages: hasMoreMessages, olderMessagesLoading: loadingOlderMessages,
      sending,
      canSend: Boolean(canCompose && voiceStatus === 'idle'),
      attachmentCount: shellComposer.items.length,
      composer: shellComposer,
      locale, dark: appearanceTheme === 'dark',
      palette: {
        background: palette?.background ?? '#101722', text: palette?.text ?? '#e4ebf3',
        accent: palette?.accent ?? '#7da6cf', surface: palette?.surface ?? palette?.background ?? '#101722',
      },
      labels: {
        newChat: t('chat.sidebar.newChat'), allChats: t('chatWorkspace.allChats'),
        settings: t('settings.title'), search: t('chat.sidebar.searchPlaceholder'),
        loadMore: t('appearance.shellLoadMore'), loading: t('common.loading'),
        empty: t('chat.sidebar.nothingFound'),
        workLog: t('workLog.title'), reasoning: t('chat.message.reasoning'),
        download: t('common.download'), image: t('chat.image.photoAlt'), imageLoadFailed: t('messageImages.loadFailed'),
        copy: t('common.copy'), downloadDocx: t('chat.sidebar.downloadDocx'), sendTelegram: t('chat.message.sendTelegram'),
        save: t('common.save'), cancel: t('common.cancel'),
        fork: t('chat.message.createBranch'), edit: t('common.edit'), delete: t('common.delete'),
        regenerate: t('chat.message.regenerate'), regenerateHint: t('chat.message.regenerateWithHint'),
        speak: t('chat.message.speak'), regenerateSpeech: t('chat.message.regenerateSpeech'), pauseSpeech: t('appearance.pauseSpeech'), resumeSpeech: t('appearance.resumeSpeech'),
        stopSpeech: t('chat.message.stopSpeaking'), reviewConfirmation: t('appearance.reviewConfirmation'),
        previousVariant: t('chat.message.previousVariant'), nextVariant: t('chat.message.nextVariant'),
        renameChat: t('chat.sidebar.rename'), moveChat: t('chat.sidebar.folders.moveTo'),
        hideFromBot: t('chat.sidebar.hideFromBot'), showInBot: t('chat.sidebar.showInBot'), leaveChat: t('chat.room.leaveRoom'),
        createFolder: t('chat.sidebar.folders.create'), renameFolder: t('chat.sidebar.folders.rename'), deleteFolder: t('chat.sidebar.folders.delete'),
        unfiled: t('chat.sidebar.folders.unfiled'),
      },
    };
  }, [shellLibrary, viewChatId, locale, appearanceProfile, appearanceTheme, shellView, t,
    desktopView.viewId, workspaceContent, workspaceContent ? messages : null, loadingMessages, hasMoreMessages, loadingOlderMessages, sending,
    preparingAttachments, shellComposer, confirmationComposer.comment, ttsPlayback, shellConfirmations,
    user?.id, user?.name, user?.telegram_linked,
    room, roomLoading, otherRoomHumans.length, forking, switchingVariantId, streamingMsgId,
    shellModels, contextLimit,
    diceRollEnabled, diceMode, diceValue, diceStatus, contextTokens, showTokens, voiceRequesting, isRecording, isTranscribing, voiceError, voiceTranscript, voicePartial, conversationActive, conversationMuted, callStatus, conversationStatus, composerScope, themeSettings.state,toolSurfaces.state,themeEffectsBridge.preferences,themeEffectsBridge.audio]);
  const hasExternalWidget = hasWidgets && widgets.data?.instances.some(instance => !instance.collapsed
    && (instance.placement === 'desktop' || instance.placement === 'tray' || instance.placement === 'taskbar'));
  useNativeWidgetSpeechPublisher(desktopView.scope, shellState, viewId === 'main' && Boolean(user && hasExternalWidget));
  const handleShellAction = (action: AppearanceShellAction, fromWidget = false) => {
    const workspaceActions = fromWidget || appearanceShell?.scope === 'workspace';
    if (fromWidget && !appearanceShell && action.type === 'home') action = { type: 'openLibrary' };
    if(action.type==='focusView'){desktopView.focus();return;}
    if(action.type==='toolAction'){if((fromWidget || appearanceShell)&&canRunAppearanceAction(shellState,action))void toolSurfaces.handle(action).catch(error=>toast.error(error.message));return;}
    if(action.type==='themeAudio'||action.type==='themePreferences'){if((fromWidget || appearanceShell)&&canRunAppearanceAction(shellState,action))themeEffectsBridge.handle(action);return;}
    if (action.type === 'settingsAction') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action)) void themeSettings.handle(action);
      return;
    }
    if (action.type === 'setDiceMode') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action)) changeDiceMode(action.mode);
      return;
    }
    if (action.type === 'selectModel') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action)) void selectPreferredModel(action.id);
      return;
    }
    if (action.type === 'selectReasoning') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action)) void selectReasoningLevel(action.level);
      return;
    }
    if (action.type === 'voiceAction') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current || !canRunAppearanceAction(shellState, action)) return;
      handleVoiceAction(action);
      return;
    }
    if (action.type === 'chatMenuAction' || action.type === 'folderMenuAction') {
      if ((!fromWidget && !appearanceShell) || !canRunAppearanceAction(shellState, action)) return;
      if (action.type === 'chatMenuAction') {
        if (!chats.some(chat => chat.id === action.id)) return;
        if (action.action === 'rename') void renameSidebarChat(action.id, action.title!);
        else if (action.action === 'downloadDocx') void handleExportChat(action.id);
        else if (action.action === 'move') void moveSidebarChat(action.id, action.folderId!);
        else if (action.action === 'setBotHidden') void setSidebarBotHidden(action.id, action.hidden!);
        else if (action.confirmed) void removeSidebarChat(action.id, action.action === 'leave');
      } else if (action.action === 'create') void createSidebarFolder(action.name!);
      else if (action.action === 'rename') void renameSidebarFolder(action.id!, action.name!);
      else if (action.confirmed) void deleteSidebarFolder(action.id!);
    } else if (action.type === 'pasteAttachments') {
      if (workspaceActions && action.chatId === viewChatIdRef.current
          && canRunAppearanceAction(shellState, action)) void chooseComposerAttachments(action.files);
    } else if (action.type === 'composerAction') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current
          || composerBusyRef.current || !canRunAppearanceAction(shellState, action)) return;
      attachments.handleComposerAction(action);
    } else if (action.type === 'contentAction') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current
          || messagesChatIdRef.current !== action.chatId || !canRunAppearanceAction(shellState, action)) return;
      const original = messagesRef.current.find(message => message.id === action.messageId && (message.variant_index ?? 0) === action.variantIndex);
      const displayed = shellState.messages.find(message => message.id === action.messageId && message.variantIndex === action.variantIndex);
      if (!original || !displayed) return;
      const references = appearanceContentReferences({ ...displayed, ...appearanceMessageContent(original, displayed.streaming, name => name) });
      const run = async () => {
        if ((action.action === 'openImage' || action.action === 'downloadImage') && action.url
            && allowedAppearanceImage(action.url) && references.images.has(action.url)) {
          const source = resolveImageUrl(action.url);
          if (action.action === 'openImage') openMessageImage(source, original.images?.some(image => image.url === action.url) ? original.id : undefined,
            original.images?.some(image => image.url === action.url) ? action.url : undefined);
          else await handleDownloadImage(source);
        } else if ((action.action === 'openAttachment' || action.action === 'downloadAttachment') && action.index !== undefined) {
          const file = original.attachments?.[action.index];
          if (!file) return;
          if (action.action === 'openAttachment') handleOpenEmailAttachment(file);
          else await handleDownloadImage(resolveImageUrl(file.url));
        } else if (action.action === 'openLink' && action.url && references.links.has(action.url)) {
          const link = parseMessageLink(action.url);
          if (link) await openMessageLink(link);
          else if (/^https?:\/\//i.test(action.url)) window.open(action.url, '_blank', 'noopener,noreferrer');
        } else if (action.action === 'copyText' && action.text && references.texts.some(text => text.includes(action.text!))) {
          await window.electronAPI.writeClipboardText(action.text);
        }
      };
      void run().catch(error => toast.error(error.message));
    } else if (action.type === 'confirmationPresentation') {
      setShellHandlesConfirmations(action.custom);
    } else if (action.type === 'confirmationAction' || action.type === 'confirmationField') {
      if (!canRunAppearanceAction(shellState, action)) return;
      if (action.type === 'confirmationField') {
        try { confirmationBridge.api.change(action.id, action.fieldId, action.value); }
        catch (error: any) { toast.error(error.message); }
      } else void confirmationBridge.api.execute(action.id, action.actionId, action.revision, action.comment).catch(error => toast.error(error.message));
    } else if (action.type === 'reviewConfirmation') {
      if (!canRunAppearanceAction(shellState, action)) return;
      setShellConfirmationRequest({ id: action.id });
      setShellOpen(false);
    } else if (action.type === 'speechAction') {
      if (action.chatId !== viewChatIdRef.current || !canRunAppearanceAction(shellState, action)) return;
      const result = action.action === 'pause' ? ttsPause() : action.action === 'resume' ? ttsResume() : ttsStop();
      void result.catch(error => toast.error(error.message));
    } else if (action.type === 'messageAction') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current
          || messagesChatIdRef.current !== action.chatId || !canRunAppearanceAction(shellState, action)) return;
      const message = messagesRef.current.find(message => message.id === action.messageId);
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
        else if (action.action === 'edit' && typeof action.text === 'string') await handleSaveEdit(message.id, action.text);
        else if ((action.action === 'edit' && action.nativeEditor) || action.action === 'regenerateHint') {
          setShellOpen(false);
          if (action.action === 'edit') handleStartEdit(message.id);
          else handleOpenRegenHint(message.id);
          requestAnimationFrame(() => messagesScrollRef.current?.scrollToMessage(message.id));
        } else if (action.action === 'regenerate') {
          await handleRegenerate(message.id, action.hint);
        } else if (action.action === 'activateVariant') await handleActivateVariant(message.id, action.index!);
        else if (action.action === 'speak' || action.action === 'regenerateSpeech') {
          if (action.action === 'regenerateSpeech' && (!isServerSpeechModel(getTtsSettings().modelId) || !message.audio?.url)) return;
          if (action.action === 'speak' && ttsPlayback.messageId === message.id) { if (ttsPlayback.status === 'paused') await ttsResume(); return; }
          const text = messageSpeechText(message);
          ttsSpeak(message.id, text, text !== message.content && !message.audio?.source_text ? null : message.audio,
            (id, audio) => { if (viewChatIdRef.current === action.chatId) setMessages(previous => previous.map(item => item.id === id && (item.variant_index ?? 0) === action.variantIndex ? { ...item, audio } : item)); },
            { regenerate: action.action === 'regenerateSpeech', messageContent: message.content, onError: () => toast.error(t('chat.message.speechFailed')) });
        }
      };
      void run().catch(error => toast.error(error.message)).finally(() => shellMessageActionsPending.current.delete(pendingKey));
    } else if (action.type === 'home') {
      setShellView('home');
      setShellOpen(true);
    } else if (action.type === 'openChat') {
      setShellView('conversation');
      const result = searchResults.find(result => result.chat_id === action.id);
      if (result) setChats(previous => previous.some(chat => chat.id === result.chat_id) ? previous : [
        { id: result.chat_id, title: result.chat_title, folder_id: result.folder_id, created_at: result.created_at },
        ...previous,
      ]);
      void selectChat(action.id);
    } else if (action.type === 'sendMessage') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current
          || !shellState.canSend || shellSendPending.current) return;
      shellSendPending.current = true;
      void handleSend(action.text).finally(() => { shellSendPending.current = false; });
    } else if (action.type === 'stopGeneration') {
      if (action.chatId === viewChatIdRef.current) {
        cancelVoiceReply(action.chatId);
        api.stopRoomStream(action.chatId);
      }
    } else if (action.type === 'loadOlderMessages') {
      if (action.chatId === viewChatIdRef.current) void loadOlderMessages();
    } else if (action.type === 'openConversation') { setShellOpen(false); if (fromWidget && libraryOpen) closeChatLibrary(); }
    else if (action.type === 'attachFiles') { void chooseComposerAttachments(); }
    else if (action.type === 'newChat') void handleCreateChat();
    else if (action.type === 'loadMore') void loadChatSection(action.folderId);
    else if (action.type === 'search') {
      search.searchFromShell(action.query, action.filters);
    }
    else if (action.type === 'openSettings') {
      const target = action.sectionId ? nativeSettingsTarget(action.sectionId, action.target, user?.is_admin === 1 || user?.role === 'admin', key => t(key)) : null;
      if (action.sectionId && !target) return;
      settingsDialog.set(target ?? {});
    }
    else if (action.type === 'openLibrary') {
      setShellOpen(false);
      chatSidebarRef.current?.expand();
      if (tabsEnabled) setLibraryOpen(true);
    }
  };
  const readShellDocument = async (request: AppearanceBridgeRequest, context: import('../../main/theme-ai-types').ThemeRequestContext, surface: 'shell' | 'widget' = 'shell') => {
    if (request.method === 'service' || request.method === 'ai') return readRuntimeRequest(request, context, shellState.activeChatId, surface);
    if (request.method === 'settings') return themeSettings.request(request,context.onProgress);
    if (messagesChatIdRef.current !== request.chatId || viewChatIdRef.current !== request.chatId || !canReadAppearanceDocument(shellState, request))
      throw new Error('attachment_scope_changed');
    const message = messagesRef.current.find(message => message.id === request.messageId && (message.variant_index ?? 0) === request.variantIndex);
    const file = message?.attachments?.[request.index];
    if (!file || file.url !== request.url) throw new Error('attachment_scope_changed');
    if (!allowedAppearanceImage(file.url)) throw new Error('attachment_source_unavailable');
    const source = resolveImageUrl(file.url);
    return request.method === 'renderAttachmentPage' ? renderAttachmentPage(file, source, request.page!, request.width!) : readAttachmentPreview(file, source);
  };
  const shellVisible = Boolean(appearanceShell && shellOpen && !dialogs.blocksShell && !libraryOpen
    && !nativeConfirmationRequired && (shellHandlesConfirmations || !confirmationCards.some(card =>
      card.type !== AppearanceConfirmation && card.type !== WidgetConfirmation && card.type !== ChatLayoutConfirmation)));

  useEffect(() => {
    if (shellVisible && conversationRef.current) cancelRecording();
  }, [shellVisible, cancelRecording]);

  const widgetView = shellVisible ? shellView : viewChatId && !libraryOpen ? 'conversation' : 'home';
  const widgetState = useMemo<AppearanceShellState>(() =>
    widgetView === shellState.view ? shellState : { ...shellState, view: widgetView }, [shellState, widgetView]);

  return (
    <div className={s.layout} data-chat-view={viewId} onPointerDownCapture={desktopView.focus} onFocusCapture={desktopView.focus} data-shell-open={shellVisible} data-layout-side={layout.chatSide} data-layout-column={layout.column}
      data-layout-density={layout.chatList} data-layout-messages={layout.messages}
      data-layout-custom={Boolean(activeLayout || layoutPreview)}
    >
      {createPortal(<WidgetsHost loadWidgets={false} bridge={{
        state: widgetState,
        onAction: action => handleShellAction(action, true),
        onRequest: (request, context) => readShellDocument(request, context, 'widget'),
        onCancelRequest: themeSettings.cancelRequest,
        onRequestComplete: request => { if (request.method === 'settings') themeSettings.completeRequest(request.requestId); },
        resolvePendingImage,
      }} />, document.body)}
      {appearanceShell && (
        <AppearanceShell key={`${api.API_BASE}:${user?.id}`} shell={appearanceShell} state={appearanceShell.scope !== 'workspace'
          ? { ...shellState, messages: [], voice: shellState.voice && { ...shellState.voice, call: undefined },
              context: shellState.context && { ...shellState.context, summary: null } }
          : shellState}
          theme={appearanceProfile?{id:appearanceProfile.id,name:appearanceProfile.name,revision:appearanceProfile.revision}:undefined}
          onRetry={()=>setShellOpen(true)}
          visible={shellVisible} onAction={handleShellAction} onClose={() => setShellOpen(false)}
          onReadDocument={readShellDocument} resolvePendingImage={resolvePendingImage} onVisibility={themeEffectsBridge.setVisible}
          onCancelRequest={themeSettings.cancelRequest}
          onRequestComplete={request => { if (request.method === 'settings') themeSettings.completeRequest(request.requestId); }}
          onFailure={retained => {
            if(!retained)setShellOpen(false);
          }} />
      )}
      {tabsEnabled && <div className={s.chatLibraryBackdrop} data-open={libraryOpen} onPointerDown={closeChatLibrary} />}
      {/* The keys preserve mounted chat, folder and tool state when the sides swap. */}
      {layout.chatSide === 'right'
        ? [toolsSidebar, conversation, roomSidebar, chatSidebar]
        : [chatSidebar, conversation, roomSidebar, toolsSidebar]}
      <ChatDialogs
        dialogs={dialogs}
        resolveImageUrl={resolveImageUrl}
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
