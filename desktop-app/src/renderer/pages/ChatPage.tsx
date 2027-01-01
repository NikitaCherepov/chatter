import { instanceKey } from '../lib/storage-identity';
import { startPractice, WindowPractice, type Practice } from '../components/WindowPractice';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AppearanceShell, useCurrentAppearance, useAppearanceShellTheme } from '../components/AppearanceShell';
import { useChatDesktopActions, type ChatLayoutPreview } from '../components/ChatConfirmations/useChatDesktopActions';
import { ExtensionUpdates } from '../components/ExtensionUpdates';
import { ChatDialogs } from '../components/ChatDialogs';
import { ChatVideoWallpaper } from '../components/VideoWallpaper';
import { createEffectActions, NativeEffectActions } from '../lib/native-effect-actions';
import { ChatLibrarySidebar } from '../components/ChatLibrarySidebar';
import { ChatRoomSidebar } from '../components/ChatRoomSidebar';
import type { ChatSidebarHandle } from '../components/ChatSidebar';
import { ChatWorkspaceBar, ChatWorkspaceTabs } from '../components/ChatWorkspaceTabs';
import { confirmationCardId, ConfirmationQueue } from '../components/ConfirmationCard';
import { ChatApprovalBadge } from '../components/ChatConfirmations/ChatApprovalBadge';
import { useConfirmationComposer } from '../lib/useConfirmationComposer';
import { lazyView } from '../components/LazyView';
import { useRendererRecovery } from '../components/RendererRecovery';
import { ToolsPanel, ToolsHeaderButton, ToolsToolbar } from '../components/ToolsPanel';
import { createToolHosts, ToolPane } from '../components/ToolPane';
import { toolKind, type ToolKind } from '../../main/tool-surfaces-types';
import { detachTool, getToolLayout, getToolsPanelState, setToolLayout, setToolsPanelState } from '../lib/tools';
import { usePaneWidgets, WidgetPane } from '../components/WidgetPane';
import { themeWidgetCatalog, useThemeWidgetLibrary } from '../lib/theme-widget-slots';
import { WidgetsHost } from '../components/WidgetsHost';
import * as api from '../lib/api';
import { getAppearancePreview, setShellHidden, subscribeAppearancePreview } from '../lib/appearance-runtime';
import { useAuth } from '../lib/auth';
import { CHAT_LAYOUT_SIDEBAR_WIDTH, DEFAULT_CHAT_LAYOUT, type ChatLayoutProfile } from '../lib/chat-layout-schema';
import { useChatLayouts } from '../lib/chat-layout-service';
import { WorkspaceMenu } from '../components/WorkspaceMenu';
import { useChatWorkspace, widgetGeometry, type WorkspacePreset } from '../lib/chat-workspace';
import { nativeSettingsTarget } from '../lib/settings-catalog';
import { useChatConnection } from '../lib/use-chat-connection';
import { useChatLibrary } from '../lib/use-chat-library';
import { useModelCatalog } from '../lib/use-chat-models';
import { useChatShellActions } from '../lib/use-chat-shell-actions';
import { useChatShellState } from '../lib/use-chat-shell-state';
import { useThemeSettings } from '../lib/use-theme-settings';
import { useWakeWordListener } from '../lib/useChatVoice';
import { useConfirmationBridge } from '../lib/useConfirmationBridge';
import { useUnreadChats } from '../lib/useUnreadChats';
import { OPEN_WIDGET_SETTINGS_EVENT } from '../lib/widget-arrangement';
import { WidgetEffectsProvider } from '../lib/widget-effects';
import { useWidgets } from '../lib/widgets';
import s from './ChatPage.module.scss';
import { DetachedWindow, useDetachedWindows } from '../components/DetachedWindow';
import { ChatContent, CompanionChat, useChatSession, useSessionView } from './ChatSession';
import { ChatMessageCache } from '../lib/chat-message-cache';
import { RoomStreamState } from '../lib/room-stream-state';
import { createChatAtom } from '../lib/desktop-chat-view';
import { DesktopRuntime } from '../lib/desktop-runtime';
import { DesktopContext } from '../components/DesktopLayer';
import { DesktopBackground } from '../components/DesktopBackground';
import { ChatWindowDrag, ChatWindows } from '../components/ChatWindows';
import { OpenActivity, type ActivityPin } from '../components/ActivityPaneContext';
import { WindowChoices, type WidgetDropPoint } from '../components/ChatWindowPicker';
import { isTabPane, availablePlacements } from '../lib/chat-windows';
import { onBrowserPlacement, preferredTabEdge } from '../lib/browser-placement';
import { activityIds, isActivity, isTerminal, isWidgetPane, type WidgetPaneId, closeMainPane, dockPane, MAX_PANES, panes, removePane, withMainPane, type PaneId, type Placement, type WindowChoice } from '../lib/chat-windows';


const BrowserPane = lazyView(() => import('../components/BrowserPane').then(m => m.BrowserPane));
const TerminalPane = lazyView(() => import('../components/TerminalPane').then(m => m.TerminalPane));
const ActivityPane = lazyView(() => import('../components/ActivityPane').then(m => m.ActivityPane));
const ChatLayoutEditor = lazyView(() =>
  import('../components/ChatLayoutPanel').then(m => m.ChatLayoutEditor),
);
const ChatLayoutPreviewBar = lazyView(() =>
  import('../components/ChatLayoutPanel').then(m => m.ChatLayoutPreviewBar),
);

// Temporary for testing effects.tsx. Set to false to isolate previews again.
const ENABLE_PREVIEW_EFFECT_SDK = import.meta.env.DEV;

export function ChatPage({ viewId = 'main' }: { viewId?: string } = {}) {
  const { user } = useAuth();
  const key = JSON.stringify([instanceKey(), user?.id ?? null, viewId]);
  return <DesktopChatPage key={key} viewId={viewId} />;
}

function DesktopChatPage({ viewId }: { viewId: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const { connection, notifyIfUpdating } = useChatConnection();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const account = [instanceKey(), user?.id ?? null];

  const appearanceProfile = useCurrentAppearance();
  const appearancePreview = useSyncExternalStore(subscribeAppearancePreview, getAppearancePreview);
  const appearanceTheme = useAppearanceShellTheme();
  const appearanceShell = appearanceProfile?.shell;
  const recovery = useRendererRecovery();
  const widgetsEnabled = recovery.ready && !recovery.safeMode;
  const widgets = useWidgets(widgetsEnabled);
  const paneWidgets = usePaneWidgets(widgetsEnabled ? widgets.data : undefined);
  const themeWidgets = useMemo(() => widgetsEnabled && user?.id && !appearancePreview && appearanceShell
    ? themeWidgetCatalog(paneWidgets.values()) : undefined,
    [paneWidgets, widgetsEnabled, user?.id, appearancePreview, appearanceShell]);
  const hasWidgets = widgetsEnabled && !!widgets.data?.instances.length;
  const [layoutEditor, setLayoutEditor] = useState<ChatLayoutProfile>();
  const [shellRequested, setShellOpen] = useState(Boolean(appearanceShell));
  const shellOpen = shellRequested && !layoutEditor;
  const shellHidden = Boolean(appearanceShell && !shellOpen);
  useLayoutEffect(() => {
    if (!shellHidden) return;
    setShellHidden(true);
    return () => setShellHidden(false);
  }, [shellHidden]);
  const [shellHandlesConfirmations, setShellHandlesConfirmations] = useState(false);
  const [shellConfirmationRequest, setShellConfirmationRequest] = useState<{ id: string } | null>(null);
  const confirmationBridge = useConfirmationBridge();
  const [shellView, setShellView] = useState<'home' | 'conversation'>('home');
  useEffect(() => {
    setShellOpen(Boolean(appearanceShell));
    setShellView('home');
  }, [appearanceProfile?.id, appearanceProfile?.revision, appearancePreview, user?.id, api.API_BASE]);

  const layouts = useChatLayouts();
  const [layoutPreview, setLayoutPreview] = useState<ChatLayoutPreview>();
  const activeLayout = layouts.state?.profiles.find(profile => profile.id === layouts.state?.activeId);
  const currentLayout = layoutEditor ?? layoutPreview?.profile ?? activeLayout;
  const layout = currentLayout ?? DEFAULT_CHAT_LAYOUT;
  const sidebarWidth = currentLayout?.sidebarWidth ?? CHAT_LAYOUT_SIDEBAR_WIDTH.default;
  const showTokens = user?.ui_settings?.show_tokens !== false;
  useWakeWordListener(t);
  const primary = useSessionView(JSON.stringify(account), viewId, Boolean(appearanceShell && shellOpen));
  const { desktopView, dialogs, menus, composerMountedRef, viewChatIdRef, chatSelectionVersionRef } = primary;
  const { settings: settingsDialog, openMessageImage } = dialogs;
  const { chatId: viewChatId, select: setViewChatId } = desktopView;
  const { closeChatMenu } = menus;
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
  const onStorageError = useCallback(() => { toast.error(t('workspace.storageError')); }, [t]);
  const [lesson, setLesson] = useState<Practice>();
  const practice = lesson?.scope === workspaceKey ? lesson : undefined;
  const workspace = useChatWorkspace(workspaceKey, viewChatId, chats, tabsEnabled, onStorageError, !!practice);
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

  const unread = useUnreadChats();
  const { getUnread } = unread;
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!appearancePreview) return;
    settingsDialog.set(null);
    setLibraryOpen(false);
    setShellView('home');
    setShellOpen(Boolean(appearancePreview.shell));
  }, [appearancePreview?.id, Boolean(appearancePreview), settingsDialog]);
  useEffect(() => {
    const open = (event: Event) => {
      if (!desktopView.isWorkspaceFocused()) return;
      const target = nativeSettingsTarget('widgets', undefined, user?.is_admin === 1 || user?.role === 'admin', t);
      if (!target) return;
      const { projectId } = (event as CustomEvent<{ projectId?: string }>).detail ?? {};
      settingsDialog.set({ ...target, widgetProjectId: projectId });
    };
    window.addEventListener(OPEN_WIDGET_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_WIDGET_SETTINGS_EVENT, open);
  }, [settingsDialog, desktopView.isWorkspaceFocused, user?.is_admin, user?.role, t]);
  const catalog = useModelCatalog(desktopView.scope, user?.plan === 'pro', composerMountedRef);
  const { setWindows } = workspace;
  const detached = useDetachedWindows();
  const externalWindows = detached.windows;
  const [toolHosts] = useState(createToolHosts);
  // A chat can only have one stream consumer in this workspace.
  const windows = useMemo(() => viewChatId ? withMainPane(removePane(workspace.windows, viewChatId)) : workspace.windows,
    [workspace.windows, viewChatId]);
  const openIds = useMemo(() => panes(windows), [windows]);
  const [maximized, maximize] = useState<PaneId | null>(null);
  const vacant = openIds.includes('empty');
  const hasMain = openIds.includes('main');
  const full = !vacant && openIds.length >= MAX_PANES;
  const [activities] = useState(() => new Map(activityIds.map(id => [id, createChatAtom<ActivityPin | undefined>(undefined)])));
  const [focus] = useState(() => createChatAtom<number | null>(null));
  const setFocusedChat = focus.set;
  const outsideChat = practice && detached.ids.find((id): id is number => typeof id === 'number' && !practice.detached.includes(id));
  const twoChats = !!viewChatId && openIds.some(id => typeof id === 'number');
  const step = practice?.returned && twoChats ? 5 : outsideChat ? 4 : !viewChatId ? -1
    : twoChats ? practice?.resized ? 3 : 2 : vacant ? 1 : 0;
  useEffect(() => {
    const start = (event: Event) => {
      if (event.defaultPrevented || practice || !desktopView.isWorkspaceFocused()) return;
      event.preventDefault();
      const settings = settingsDialog.read();
      const resume = (event as CustomEvent<() => void>).detail;
      setLesson({
        scope: workspaceKey, main: viewChatId, maximized, panel: getToolsPanelState(), shell: shellRequested, detached: detached.ids,
        before: { windows, tabs: workspace.tabs, tools: workspace.tools },
        resume: settings ? () => settingsDialog.set({ section: 'learning' }) : resume,
      });
      settingsDialog.set(null);
      maximize(null);
      setShellOpen(false);
      if (!hasMain || (!twoChats && !vacant && windows !== 'main')) setWindows(() => 'main');
    };
    window.addEventListener(startPractice, start);
    return () => window.removeEventListener(startPractice, start);
  }, [workspaceKey, practice, desktopView.isWorkspaceFocused, settingsDialog, viewChatId, maximized,
    shellRequested, detached.ids, windows, workspace.tabs, workspace.tools, hasMain, twoChats, vacant, setWindows]);
  const finishPractice = (restore: boolean) => {
    if (!practice) return;
    if (restore) {
      for (const id of detached.ids) if (typeof id === 'number' && !practice.detached.includes(id)) detached.close(id);
      // Return the existing browser host to the sidebar before the pane unmounts.
      if (openIds.includes('browser') && !panes(practice.before.windows).includes('browser'))
        setToolLayout('browser', { mode: 'sidebar', chatId: null });
      const panel = getToolsPanelState();
      if (openIds.includes('browser') || panel.openTools[0] === 'browser') {
        const previous = practice.panel.openTools.filter(id => panel.openTools.includes(id));
        setToolsPanelState({ isOpen: practice.panel.isOpen,
          openTools: [...previous, ...panel.openTools.filter(id => !previous.includes(id))] });
      }
      workspace.restore(practice.before);
      setViewChatId(practice.main);
      setFocusedChat(null);
      maximize(practice.maximized);
    }
    setLesson(undefined);
    setShellOpen(practice.shell);
    practice.resume();
  };
  const focusChat = (target: EventTarget) => {
    if (!(target instanceof Element)) return;
    const pane = target.closest<HTMLElement>('[data-chat-pane]')?.dataset.chatPane;
    if (pane === 'main') setFocusedChat(null);
    else if (pane && Number(pane) > 0) setFocusedChat(Number(pane));
  };
  const closePane = useCallback((id: Exclude<PaneId, 'main'>) => {
    maximize(null);
    if (isActivity(id)) activities.get(id)?.set(undefined);
    if (typeof id === 'number') setFocusedChat(current => current === id ? null : current);
    setWindows(tree => removePane(tree, id));
  }, [setWindows, activities, setFocusedChat]);
  useEffect(() => {
    if (viewChatId && workspace.windows !== windows) {
      setWindows(tree => withMainPane(removePane(tree, viewChatId)));
      setFocusedChat(null);
    }
    // Keep a visible main composer for approvals when the current chat is removed.
    if (!viewChatId && desktopView.initialized) {
      const next = openIds.find(id => typeof id === 'number');
      if (next) setViewChatId(next);
      else if (vacant && hasMain) closePane('empty');
    }
  }, [viewChatId, workspace.windows, windows, closePane, openIds, vacant, hasMain, setWindows, setFocusedChat, setViewChatId, desktopView.initialized]);
  useEffect(() => {
    // Closing a native window bypasses the in-pane close button.
    for (const [id, pin] of activities) {
      if (!openIds.includes(id) && !externalWindows.has(id)) pin.set(undefined);
    }
  }, [openIds, detached.ids, activities, externalWindows]);
  useEffect(() => {
    if (!widgetsEnabled || !widgets.data) return;
    for (const id of openIds) {
      if (isWidgetPane(id) && (!paneWidgets.has(id) || paneWidgets.get(id)?.instance.collapsed)) {
        closePane(id);
      }
    }
  }, [openIds, paneWidgets, widgetsEnabled, widgets.data, closePane]);
  const releaseWidget = (id: WidgetPaneId, patch?: object, dropPoint?: WidgetDropPoint) => {
    const item = paneWidgets.get(id);
    if (!item) return;
    if (openIds.includes(id)) closePane(id);
    if (patch) void widgets.command('layout', { id: item.instance.id, patch, dropAtCursor: !!dropPoint, dropPoint }).catch(() => toast.error(t('common.error')));
  };
  const [creatingPane, setCreatingPane] = useState(false);
  const dock = (id: PaneId, { target, edge }: Placement) => {
    if (id === viewChatId) id = 'main';
    if (id === 'empty' || (id === target && typeof windows === 'object')) return;
    if (!id || (typeof id === 'number' && (!Number.isSafeInteger(id) || id <= 0))) return;
    if (full && !openIds.includes(id) && edge !== 'fill') {
      toast.info(t('chatWindows.limit'));
      return;
    }
    detached.close(id);
    if (!viewChatId && typeof id === 'number') {
      void selectChat(id);
      if (target === 'main') return;
      id = 'main';
    }
    maximize(null);
    setWindows(tree => dockPane(tree, id, target, edge, !viewChatId));
    if (typeof id === 'number') setFocusedChat(id);
    if (libraryOpen) closeChatLibrary();
  };

  const [jumps] = useState(() => new Map<number, ReturnType<typeof useChatSession>['history']['jumpToCurrentChatMessage']>());
  const layoutRef = useRef<HTMLDivElement>(null);
  useEffect(() => onBrowserPlacement(request => {
    if (viewId !== 'main') return;
    if (Number.isSafeInteger(request.followChatId)) {
      const selector = `[data-browser-follow="${request.followChatId}"]`;
      const follows = (doc: Document) => Array.from(doc.querySelectorAll(selector)).some(el => el.checkVisibility({ visibilityProperty: true }));
      request.following = follows(document) || [...externalWindows].some(([id, { child }]) =>
        isActivity(id) && !child.closed && follows(child.document));
      return;
    }
    const slots = availablePlacements(windows);
    request.available = [...slots.keys()];
    const id = request.tabId && Number.isSafeInteger(request.tabId) ? `web:${request.tabId}` as const : null;
    if (!id || openIds.includes(id) || externalWindows.has(id)) return;
    const zone = request.edge ?? preferredTabEdge(request.available);
    const placement = slots.get(zone);
    if (!placement) return;
    const next = dockPane(windows, id, placement.target, placement.edge);
    if (!panes(next).includes(id)) return;
    request.available = [...availablePlacements(next).keys()];
    setWindows(tree => tree === windows ? next : dockPane(tree, id, placement.target, placement.edge));
    maximize(null);
    request.accepted = true;
  }), [viewId, windows, openIds, setWindows, externalWindows]);
  const openActivity = useCallback((chatId: number, messageId?: number, action?: ActivityPin['action']) => {
    const visible = [...openIds, ...detached.ids].filter(isActivity);
    const id = visible.find(key => activities.get(key)?.read()?.chatId === chatId)
      ?? visible.find(key => !activities.get(key)?.read()) ?? visible[0] ?? activityIds[0];
    externalWindows.get(id)?.child.focus();
    if (!visible.length) {
      if (full) return void toast.info(t('chatWindows.limit'));
      setWindows(tree => vacant ? dockPane(tree, id, 'empty', 'fill') : dockPane(tree, id, 'workspace', 'right'));
    }
    maximize(null);
    activities.get(id)!.set({ chatId, messageId, action });
    requestAnimationFrame(() => layoutRef.current?.querySelector('[data-chat-pane="' + id + '"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }, [openIds, detached.ids, externalWindows, vacant, full, setWindows, t, activities]);
  const jumpToPane = useCallback((chatId: number, messageId?: number, query?: string) => {
    const child = externalWindows.get(chatId)?.child;
    if (child) {
      child.focus();
      if (messageId !== undefined) jumps.get(chatId)?.(messageId, () => toast.error(t('chat.messageLinks.messageUnavailable')), query);
      return true;
    }
    if (!jumps.has(chatId)) return false;
    maximize(null);
    requestAnimationFrame(() => {
      const id = chatId === viewChatIdRef.current ? 'main' : chatId;
      const node = layoutRef.current?.querySelector<HTMLElement>('[data-chat-pane="' + id + '"]');
      node?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (messageId !== undefined) {
        jumps.get(chatId)?.(messageId, () => toast.error(t('chat.messageLinks.messageUnavailable')), query);
      } else {
        node?.querySelector<HTMLElement>('[data-chat-composer-dock] textarea')?.focus({ preventScroll: true });
      }
    });
    return true;
  }, [jumps, t, viewChatIdRef, externalWindows]);

  const selectChat = useCallback(async (chatId: number, { keepLibraryOpen = false } = {}) => {
    setFocusedChat(openIds.includes(chatId) ? chatId : null);
    if (appearanceShell?.scope !== 'workspace') setShellOpen(false);
    if (appearanceShell) setShellView('conversation');
    if ((externalWindows.has(chatId) || openIds.includes(chatId)) && jumpToPane(chatId)) {
      if (libraryOpen && !keepLibraryOpen) closeChatLibrary();
      return;
    }
    maximize(null);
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
        workspace.forgetChat(chatId);
        if (chatSelectionVersionRef.current === version) setViewChatId(null);
      }
    }
  }, [openIds, jumpToPane, externalWindows, appearanceShell, setViewChatId, libraryOpen, closeChatLibrary, getCurrentChatFilters, setChats,
    libraryScopeRef, libraryEpochRef, workspace.forgetChat]);
  // The page is keyed by server, account and view. Moving a chat must preserve live buffers.
  const [messageCache] = useState(() => new ChatMessageCache(queryClient, [api.API_BASE, user?.id ?? null]));
  const [streams] = useState(() => new RoomStreamState(messageCache));
  const services = {
    messageCache, streams, jumps, jumpToPane,
    library, catalog, unread, connection, notifyIfUpdating, selectChat, removeTab: workspace.forgetChat,
    handleIncomingDesktopAction: (action: api.DesktopActionPayload) => handleIncomingDesktopAction(action),
  };
  const session = useChatSession(primary, { ...services, ownsChat: id => !openIds.includes(id) && !externalWindows.has(id) });
  const { history, send, ttsPlayback, dice, voice, delivery, sending, messageActions, confirmationComposer,
    roomOpen, setRoomOpen, roomState, roomSidebarProps, roomInvites, attachments, resolvePendingImage,
    handleDownloadImage, handleDeleteImage, chatPromptKey, setInput, cancelVoiceReply, diceRollEnabled, composerScopeRef } = session;
  const { messagesRef, setMessages } = history;
  const closeWorkspaceTab = (chatId: number) => {
    workspace.removeTab(chatId);
    if (chatId !== viewChatId) return;
    const index = workspace.tabs.findIndex(tab => tab.id === chatId);
    const neighbor = [...workspace.tabs.slice(index + 1), ...workspace.tabs.slice(0, index).reverse()]
      .find(tab => !openIds.includes(tab.id) && !externalWindows.has(tab.id));
    if (neighbor) {
      void selectChat(neighbor.id);
    } else {
      chatSelectionVersionRef.current++;
      setViewChatId(null);
    }
  };

  const closeWindow = (id: PaneId) => {
    if (id !== 'main') return closePane(id);
    if (!viewChatId) return;
    maximize(null);
    setRoomOpen(false);
    if (tabsEnabled && windows === 'main') return closeWorkspaceTab(viewChatId);
    const closed = closeMainPane(windows);
    if (tabsEnabled) workspace.removeTab(viewChatId);
    chatSelectionVersionRef.current++;
    setWindows(() => closed.tree);
    setViewChatId(closed.next);
  };

  const detach = (id: PaneId, title: string, point?: { x: number; y: number }) => {
    if (isWidgetPane(id)) return releaseWidget(id, { placement: 'desktop' }, point);
    if (toolKind(id)) {
      void detachTool(id, title, getToolLayout(id).chatId ?? viewChatId, point)
        .catch(error => toast.error(error?.message || t('common.error')));
      return;
    }
    if (!detached.open(id, windows, viewChatId, title, point)) return;
    if (typeof id === 'number') closeWindow(id === viewChatId ? 'main' : id);
    else if (openIds.includes(id)) {
      maximize(null);
      setWindows(tree => removePane(tree, id));
    }
  };
  const returnPane = (id: PaneId) => {
    const origin = externalWindows.get(id);
    if (!origin) return;
    window.focus();
    if (full && (viewChatId || !hasMain)) return void toast.info(t('chatWindows.limit'));
    detached.close(id);
    if (practice && id === outsideChat && practice.resized) setLesson({ ...practice, returned: true });
    // Restore the exact split only while the remaining workspace still matches.
    const left = origin.mainId === id ? closeMainPane(origin.tree)
      : { next: origin.mainId, tree: removePane(origin.tree, id) };
    if (viewChatId === left.next && JSON.stringify(windows) === JSON.stringify(left.tree)) {
      maximize(null);
      setWindows(() => origin.tree);
      if (origin.mainId === id) void selectChat(id);
      else if (typeof id === 'number') setFocusedChat(id);
    } else if (!viewChatId && hasMain && typeof id === 'number') void selectChat(id);
    else dock(id, vacant ? { target: 'empty', edge: 'fill' }
      : !viewChatId && hasMain ? { target: 'main', edge: 'fill' }
      : { target: 'workspace', edge: 'right' });
  };

  // Only an explicit library choice fills the free half. Background navigation stays in the main view.
  const chooseChat = useCallback(async (id: number, options?: { keepLibraryOpen?: boolean }) => {
    if (externalWindows.has(id)) return selectChat(id, options);
    if (!hasMain && full) return void toast.info(t('chatWindows.limit'));
    // Keep an editor alive in the collapsed panel when switching back to a conversation.
    const leaving = maximized && !openIds.includes(maximized) ? maximized : windows;
    if (toolKind(leaving)) setToolLayout(leaving, { mode: 'sidebar', chatId: null });
    if (!vacant || !viewChatId || id === viewChatId || openIds.includes(id)) return selectChat(id, options);
    setFocusedChat(id);
    maximize(null);
    setWindows(tree => dockPane(tree, id, 'empty', 'fill'));
    if (libraryOpen && !options?.keepLibraryOpen) closeChatLibrary();
  }, [vacant, viewChatId, openIds, externalWindows, selectChat, setWindows, libraryOpen, closeChatLibrary, maximized, windows, hasMain, full, t]);

  const handleCreateChat = async (draft?: string, placement?: Placement) => {
    if (!hasMain && full) return void toast.info(t('chatWindows.limit'));
    if (appearanceShell?.scope !== 'workspace') setShellOpen(false);
    try {
      const res = await api.createChat();
      library.addCreatedChat(res);
      if (placement) {
        dock(res.chat_id, placement);
      } else if (draft === undefined) {
        void chooseChat(res.chat_id);
      } else {
        void selectChat(res.chat_id);
        setInput(draft);
        settingsDialog.set(null);
      }
      void refreshChatListMetadata();
    } catch (err) {
      console.error('Failed to create chat:', err);
      toast.error(t('chatWindows.createFailed'));
    }
  };

  const addWindow = async (choice: WindowChoice, placement: Placement) => {
    if (toolKind(choice)) {
      if (full && !openIds.includes(choice) && placement.edge !== 'fill') return void toast.info(t('chatWindows.limit'));
      if (getToolLayout(choice).mode === 'external') {
        try { await window.electronAPI.dockToolWindow(choice); }
        catch (error) {
          toast.error(error instanceof Error ? error.message : t('common.error'));
          return;
        }
      }
      setToolsPanelState({ isOpen: false });
    }
    if (choice !== 'new') return dock(choice, placement);
    if (creatingPane) return;
    setCreatingPane(true);
    void handleCreateChat(undefined, placement).finally(() => setCreatingPane(false));
  };

  const dockTool = (id: ToolKind | WidgetPaneId) => addWindow(id, vacant
    ? { target: 'empty', edge: 'fill' }
    : !viewChatId && hasMain ? { target: 'main', edge: 'fill' } : { target: 'workspace', edge: 'right' });

  const restoreWorkspace = async (preset: WorkspacePreset) => {
    const ids = panes(preset.windows);
    for (const id of ids) {
      if (toolKind(id) && getToolLayout(id).mode === 'external') await window.electronAPI.dockToolWindow(id);
    }
    const current = widgetGeometry(widgets.data?.instances);
    const available = preset.widgets.filter(saved => current.some(item => item.id === saved.id));
    const order = current.filter(item => available.some(saved => saved.id === item.id));
    const reorder = order.some((item, index) => available[index]?.id !== item.id);
    // Use the existing layout command, without installing widgets or moving native desktop surfaces.
    for (let index = available.length - 1; index >= 0; index--) {
      const item = available[index];
      const next = available[index + 1];
      if (!reorder && JSON.stringify(item) === JSON.stringify(order[index])) continue;
      await widgets.command('layout', { id: item.id, patch: { ...item, beforeId: reorder ? next?.id : undefined } });
    }
    if (ids.some(id => isWidgetPane(id) && (!paneWidgets.has(id) || paneWidgets.get(id)?.instance.collapsed))) {
      toast.info(t('workspace.unavailable'));
    }
    for (const id of [preset.mainId, ...ids]) if (id !== null) detached.close(id);
    for (const [id, pin] of activities) if (!externalWindows.has(id)) pin.set(undefined);
    chatSelectionVersionRef.current++;
    setFocusedChat(null);
    setRoomOpen(false);
    setToolsPanelState({ isOpen: false });
    setShellOpen(false);
    setLibraryOpen(false);
    maximize(null);
    workspace.restore(preset);
    setViewChatId(preset.mainId);
  };

  const expandTool = useCallback((id: ToolKind) => {
    setToolsPanelState({ isOpen: false });
    maximize(id);
  }, []);

  const {
    handleIncomingDesktopAction, handleOpenEmailAttachment, cardsFor, pendingCounts, globalCards,
    hasPendingRequests, macrosFor, resolveLayoutProposal,
    appearanceEditorDraft, setAppearanceEditorDraft,
  } = useChatDesktopActions({
    desktopView, userId: user?.id, dialogs, messagesRef, setChats, layouts, setLayoutPreview,
    appearancePreview, fallbackChatId: (hasMain && viewChatId) || openIds.find(id => typeof id === 'number')
      || detached.ids.find(id => typeof id === 'number') || null,
  });
  const confirmationCards = hasMain && viewChatId ? cardsFor(viewChatId) : [];
  const globalComposer = useConfirmationComposer(null);
  const [approvalsMinimized, setApprovalsMinimized] = useState(false);
  const minimizeApprovals = useCallback(() => setApprovalsMinimized(true), []);
  // A polling widget must not steal focus again while the user has deferred the queue.
  useEffect(() => {
    if (!globalCards.length) setApprovalsMinimized(false);
  }, [globalCards.length]);
  const approvalButton = approvalsMinimized && globalCards.length > 0
    ? <ChatApprovalBadge count={globalCards.length} onOpen={() => setApprovalsMinimized(false)} />
    : null;

  const performLogout = () => {
    logout();
    if (!window.electronAPI.localSession) navigate('/login', { replace: true });
  };
  function onSidebarChatRemoved(chatId: number) {
    detached.close(chatId);
    for (const activity of activities.values()) if (activity.read()?.chatId === chatId) activity.set(undefined);
    closePane(chatId);
    workspace.forgetChat(chatId);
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
      approvalButton={!tabsEnabled || libraryOpen ? approvalButton : null}
      openBeside={viewChatId || !hasMain ? (vacant ? chooseChat : id => dock(id, { target: hasMain ? 'main' : 'workspace', edge: 'right' })) : undefined}
      jumpToPane={jumpToPane}
      sidebarWidth={sidebarWidth} desktopView={desktopView} user={user} library={library}
      history={history} getUnread={getUnread} pendingCounts={pendingCounts} menus={menus} dialogs={dialogs} selectChat={chooseChat}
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
    t, user, desktopView, library, history, voice, models: session.models, dice, attachments, messageActions,
    ttsPlayback, themeSettings, confirmationBridge, dialogs, libraryOpen,
  };
  const shell = useChatShellState({
    ...shellBindings, locale, appearanceProfile, appearanceTheme, shellOpen, shellView,
    shellHandlesConfirmations, widgets, hasWidgets, delivery, roomState,
    confirmationComposer, confirmationCards, hasPendingRequests, nativeConfirmationRequired,
    sending, showTokens, diceRollEnabled, composerEpoch: composerScopeRef.current.epoch,
  });
  const { appearanceState, widgetState, shellVisible, themeEffectsBridge } = shell;
  const { library: widgetLibrary, handle: handleWidgetAction } =
    useThemeWidgetLibrary(widgets, themeWidgets && appearanceState.scopeId);
  const { handleShellAction, readShellDocument, completeShellRequest } = useChatShellActions({
    ...shellBindings, shell, appearanceShell, viewChatIdRef, setShellOpen, setShellView,
    setShellHandlesConfirmations, setShellConfirmationRequest, chatSidebarRef, tabsEnabled,
    setLibraryOpen, closeChatLibrary, selectChat, handleCreateChat, handleOpenEmailAttachment,
    cancelVoiceReply, send,
  });

  const allowEffects = !appearancePreview || (ENABLE_PREVIEW_EFFECT_SDK && !appearancePreview.shell);
  const effectScope = widgetsEnabled && user?.id ? JSON.stringify(account) : null;
  function closeSettings() {
    if (!settingsDialog.read()) return;
    if (appearanceEditorDraft) setAppearanceEditorDraft(undefined);
    settingsDialog.set(null);
    void queryClient.invalidateQueries({ queryKey: chatPromptKey.slice(0, 3) });
  }
  const navigation = useRef({ handleShellAction, closeSettings });
  navigation.current = { handleShellAction, closeSettings };
  const desktopRuntime = useMemo(() => new DesktopRuntime(), [workspaceKey]);
  const effectActions = useMemo(() => effectScope
    ? createEffectActions(effectScope, action => navigation.current.handleShellAction(action, true), widgetState,
        () => navigation.current.closeSettings())
    : null, [effectScope]);
  useLayoutEffect(() => effectActions?.update(widgetState), [effectActions, widgetState]);

  function openLayoutEditor(profile: ChatLayoutProfile) {
    setLayoutEditor(profile);
    setAppearanceEditorDraft(undefined);
    settingsDialog.set(null);
    void queryClient.invalidateQueries({ queryKey: chatPromptKey.slice(0, 3) });
  }

  const dialogProps: Pick<ComponentProps<typeof ChatDialogs>, 'settings' | 'onDeleteChat' | 'onLogout'> = {
    onLogout: performLogout,
    onDeleteChat: chatId => removeSidebarChat(chatId, false),
    settings: {
       chatLayouts: layouts,
       modelCatalog: catalog,
       initialAppearanceDraft: appearanceEditorDraft,
       onEditLayout: openLayoutEditor,
       onAppearancePreview: profile => {
         setAppearanceEditorDraft(profile);
         setShellView('home');
         settingsDialog.set(null);
         setShellOpen(true);
       },
       onClose: closeSettings,
       onAccountChanged: loadChats,
       onAskMcpHelp: handleCreateChat,
       onOpenStorageMessage: async (chatId, messageId) => {
         settingsDialog.set(null);
         await history.openMessageLink({ kind: 'chat', chatId, messageId });
       },
       onChatCreated: async chatId => {
         await loadChats();
         await selectChat(chatId);
       },
       onAuthInvalidated: performLogout,
    },
  };
  const companion = (id: number, close: (id: number) => void) => <CompanionChat chatId={id} owner={desktopView.controller}
    confirmations={{ items: cardsFor(id) }} macros={macrosFor(id)}
    libraryJump={history.pendingMessageJumpRef}
    title={chats.find(chat => chat.id === id)?.title} services={{ ...services, openOtherChat: history.openMessageLink }}
    close={close} layout={layout} dialogProps={dialogProps} />;

  const conversation = (
    <div key="conversation" className={s.main}>
        {appearanceShell && (
          <div className={s.shellNavigation}>
            {shellReturnButton}
          </div>
        )}
        {(tabsEnabled || layout.tools === 'toolbar') && (
          <ChatWorkspaceBar>
            {tabsEnabled && !libraryOpen && approvalButton}
            {tabsEnabled && (
              <ChatWorkspaceTabs tabs={workspace.tabs} activeId={viewChatId} pendingCounts={pendingCounts}
                libraryOpen={libraryOpen} libraryTrigger={libraryTrigger}
                onToggleLibrary={() => setLibraryOpen(open => !open)}
                onSelect={id => void chooseChat(id)} onClose={closeWorkspaceTab}
                onPin={workspace.togglePin} />
            )}
            {layout.tools === 'toolbar' && (
              <ToolsToolbar favorites={workspace.tools} onFavorite={workspace.setFavorite}
                activeChatId={viewChatId} onOpen={() => setRoomOpen(false)} />
            )}
          </ChatWorkspaceBar>
        )}
        {layoutPreview && !layoutEditor && (
          <ChatLayoutPreviewBar key={layoutPreview.proposalId ?? layoutPreview.profile.id} profile={layoutPreview.profile}
            layouts={layouts} fromSettings={!layoutPreview.proposalId}
            onClose={() => {
              if (!layoutPreview.proposalId) openLayoutEditor(layoutPreview.profile);
              setLayoutPreview(undefined);
            }}
            onApply={() => {
              if (layoutPreview.proposalId) resolveLayoutProposal(layoutPreview.proposalId);
              else setLayoutPreview(undefined);
            }}
          />
        )}
      {practice && <WindowPractice step={step} finish={finishPractice}
        browserLesson={!full && !openIds.includes('browser') && getToolLayout('browser').mode === 'sidebar'} />}
      <ChatWindows tree={windows} mainId={viewChatId} practice={!!practice} update={change => {
        if (practice && step === 2) {
          const next = change(windows);
          if (next !== windows && panes(next).join() === openIds.join()) setLesson({ ...practice, resized: true });
          setWindows(() => next);
          return;
        }
        setWindows(change);
      }} close={closeWindow}
        maximized={maximized && (toolKind(maximized) || openIds.includes(maximized)) ? maximized : null} maximize={maximize}
        renderPane={id => isWidgetPane(id) ? <WidgetPane id={id} scope={widgets.scope} toolsTrigger={!hasMain ? toolsTrigger : null} />
          : isTabPane(id) ? <BrowserPane tabId={Number(id.slice(4))}
              onReturn={() => externalWindows.has(id) ? detached.close(id) : closePane(id)} />
          : isTerminal(id) ? <TerminalPane /> : isActivity(id)
          ? <ActivityPane focus={focus} chats={chats} selection={activities.get(id)!}
              visibleChats={openIds} mainId={viewChatId} streams={streams} cache={messageCache} />
          : toolKind(id)
          ? <ToolPane id={id} host={toolHosts.get(id)!} close={closePane} restore={maximize} focus={focus} mainId={viewChatId}
              onDock={openIds.includes(id) ? undefined : () => dockTool(id)}
              toolsTrigger={id === (maximized ?? (!hasMain ? openIds.find(toolKind) : null)) ? toolsTrigger : null} />
          : companion(id, closePane)}>
        <ChatContent session={session} layout={layout} title={viewChatTitle} toolsTrigger={toolsTrigger}
          macros={macrosFor(viewChatId)}
          confirmations={{
            items: confirmationCards,
            request: shellConfirmationRequest, custom: customConfirmationRendering,
            bridge: hasWidgets || (appearanceShell && shellHandlesConfirmations) ? confirmationBridge.api : undefined,
          }} />
      </ChatWindows>
    </div>
  );

  const roomSidebar = <ChatRoomSidebar key="room" open={roomOpen} onJoin={openJoinedRoom} {...roomSidebarProps} />;

  const toolsSidebar = (
    <ToolsPanel key="tools" hosts={toolHosts} placement={layout.tools} side={layout.chatSide === 'right' ? 'left' : 'right'}
      plan={user?.plan || 'free'} isAdmin={user?.is_admin || 0} activeChatId={viewChatId}
      onImageClick={openMessageImage} onChatSelect={selectChat} />
  );

  return <OpenActivity.Provider value={openActivity}>
    {detached.ids.map(id => {
      if (typeof id !== 'number') return null;
      const child = externalWindows.get(id)?.child;
      return child && !child.closed && <DetachedWindow key={id} guide={id === outsideChat} child={child} id={id} layout={layout}
        title={chats.find(chat => chat.id === id)?.title} dock={() => returnPane(id)}>
        {companion(id, detached.close)}
      </DetachedWindow>;
    })}
    <WindowChoices.Provider value={{ chats, detached: detached.ids, detach, mainId: viewChatId, openIds,
      widgets: paneWidgets, releaseWidget, addWindow, dockTool, expandTool, creatingPane,
      external: id => {
        const entry = externalWindows.get(id);
        return entry && !entry.child.closed ? { child: entry.child, title: entry.title, dock: () => returnPane(id) } : undefined;
      },
    }}>
    <DesktopContext.Provider value={desktopRuntime}>
    <NativeEffectActions.Provider value={allowEffects && !shellVisible ? effectActions : null}>
    <WidgetEffectsProvider snapshot={widgetsEnabled ? widgets.data : undefined} scope={widgets.scope} actions={effectActions}>
    <ChatWindowDrag dock={dock} addWindow={addWindow}>
    <div ref={layoutRef} className={s.layout} data-chat-view={viewId}
      onPointerDownCapture={event => {
        desktopView.focus();
        focusChat(event.target);
        if (!shellVisible && library.search.active && event.target instanceof Element && !event.target.closest('[data-chat-search]')) {
          library.search.clear();
        }
      }}
      onFocusCapture={event => { desktopView.focus(); focusChat(event.target); }}
      onInputCapture={openIds.some(id => typeof id === 'number') ? event => focusChat(event.target) : undefined}
      data-shell-open={shellVisible} data-layout-side={layout.chatSide} data-layout-column={layout.column}
      data-layout-density={layout.chatList} data-layout-messages={layout.messages}
      data-layout-custom={Boolean(currentLayout)}
    >
      <WorkspaceMenu workspace={workspace} mainId={viewChatId} widgets={widgets} restore={restoreWorkspace} />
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
          localAssetAccount={user?.id && !appearancePreview ? JSON.stringify(account) : undefined}
          state={{ ...appearanceState, widgets: themeWidgets, widgetLibrary }}
          theme={appearanceProfile ? {
            id: appearanceProfile.id,
            name: appearanceProfile.name,
            revision: appearanceProfile.revision,
          } : undefined}
          onRetry={() => setShellOpen(true)}
          visible={shellVisible} onClose={() => setShellOpen(false)}
          onAction={action => action.type === 'widgetAction' ? void handleWidgetAction(action) : handleShellAction(action)}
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
      <DesktopBackground scope={viewId === 'main' ? effectScope : null} shell={shellVisible}>
        <ChatVideoWallpaper overlay="WindowOverlay" widgetsOnly={shellVisible} />
      </DesktopBackground>
      {viewId === 'main' && widgetsEnabled && user && widgets.data &&
        <ExtensionUpdates widgets={widgets.data} userId={user.id} open={settingsDialog.set} />}
      <ChatDialogs
        dialogs={dialogs}
        resolveImageUrl={api.resolveImageUrl}
        onDownload={handleDownloadImage}
        {...dialogProps}
        onDeleteImage={handleDeleteImage}
        attachments={attachments.modal}
        roomInvites={roomInvites}
      />
    </div>
    {shellVisible && approvalButton && createPortal(
      <div className={s.shellApprovals} data-native-overlay>{approvalButton}</div>, document.body,
    )}
    <ConfirmationQueue items={globalCards} composer={globalComposer}
      dialog={{ minimized: approvalsMinimized, minimize: minimizeApprovals }} />
    {layoutEditor && <ChatLayoutEditor key={layoutEditor.id} layouts={layouts} draft={layoutEditor}
      onChange={setLayoutEditor} onClose={layoutProfileId => {
        setLayoutEditor(undefined);
        if (!settingsDialog.read()) settingsDialog.set({ section: 'chatLayout', layoutProfileId });
      }} />}
    </ChatWindowDrag>
    </WidgetEffectsProvider>
    </NativeEffectActions.Provider>
    </DesktopContext.Provider>
    </WindowChoices.Provider>
  </OpenActivity.Provider>;
}
