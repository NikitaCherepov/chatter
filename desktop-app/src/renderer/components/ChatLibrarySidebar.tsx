import { useEffect, useEffectEvent, useState, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import * as api from '../lib/api';
import { useChatDraft, type useDesktopChatView } from '../lib/desktop-chat-view';
import type { useAuth } from '../lib/auth';
import type { useChatLibrary } from '../lib/use-chat-library';
import type { useChatHistory } from '../lib/use-chat-history';
import type { useUnreadChats } from '../lib/useUnreadChats';
import { preloadChatSettings, type useChatDialogs } from './ChatDialogs';
import { ChatActionsMenu, type useChatContextMenus } from './ChatContextMenus';
import { ChatSidebar, type ChatSidebarHandle } from './ChatSidebar';
import { ChatSidebarList } from './ChatSidebarList';
import { ChatSearchResults, ChatSidebarFilters } from './ChatSidebarSearch';

type Props = {
  ref: Ref<ChatSidebarHandle>;
  sidebarWidth: number;
  desktopView: ReturnType<typeof useDesktopChatView>;
  user: ReturnType<typeof useAuth>['user'];
  library: ReturnType<typeof useChatLibrary>;
  history: ReturnType<typeof useChatHistory>;
  getUnread: ReturnType<typeof useUnreadChats>['getUnread'];
  pendingCounts?: ReadonlyMap<number, number>;
  approvalButton?: ReactNode;
  menus: ReturnType<typeof useChatContextMenus>;
  dialogs: ReturnType<typeof useChatDialogs>;
  selectChat: (chatId: number, options?: { keepLibraryOpen?: boolean }) => Promise<void>;
  handleCreateChat: () => Promise<void>;
  libraryOpen?: boolean;
  closeChatLibrary: () => void;
  shellReturnButton: ReactNode;
  openBeside?: (id: number) => void;
  jumpToPane?: (id: number, messageId: number, query: string) => boolean;
};

function useChatNotifications({ isWorkspaceFocused }: Props['desktopView'], selectChat: Props['selectChat']) {
  const open = useEffectEvent((chatId: number) => void selectChat(chatId));
  const { t } = useTranslation();
  const [notificationsEnabled, setNotificationsEnabledState] = useState(true);
  useEffect(() => {
    void window.electronAPI
      .getNotificationsEnabled()
      .then(setNotificationsEnabledState)
      .catch(() => undefined);
    void window.electronAPI.setNotificationLabels({
      open: t('chat.desktopNotifications.openChatter'),
      notifications: t('chat.desktopNotifications.notifications'),
      quit: t('chat.desktopNotifications.quit'),
      searchVerification: t('chat.desktopNotifications.searchVerification'),
    });
    const removeEnabled = window.electronAPI.onNotificationsEnabledChanged(
      setNotificationsEnabledState,
    );
    const removeOpenChat = window.electronAPI.onNotificationOpenChat(({ chatId }) => {
      if (!Number.isFinite(chatId) || !isWorkspaceFocused()) return;
      open(chatId);
    });
    return () => {
      removeEnabled();
      removeOpenChat();
    };
  }, [t, isWorkspaceFocused]);
  const toggleNotifications = () => {
    void window.electronAPI
      .setNotificationsEnabled(!notificationsEnabled)
      .then(setNotificationsEnabledState)
      .catch(() => toast.error(t('settings.toasts.saveSettingFailed')));
  };
  return { notificationsEnabled, toggleNotifications };
}

export function ChatLibrarySidebar({
  ref,
  sidebarWidth,
  desktopView,
  user,
  library,
  history,
  getUnread,
  pendingCounts,
  approvalButton,
  menus,
  dialogs,
  selectChat,
  handleCreateChat,
  libraryOpen,
  closeChatLibrary,
  shellReturnButton,
  openBeside,
  jumpToPane,
}: Props) {
  useEffect(() => {
    const idle = window.requestIdleCallback(() => void preloadChatSettings());
    return () => window.cancelIdleCallback(idle);
  }, []);

  const viewChatId = desktopView.chatId;
  const { chatAnchor, closeChatMenu, handleKebabClick } = menus;
  const { settings: settingsDialog } = dialogs;
  const { pendingMessageJumpRef, setHighlightedMessageId, prefetchChat, loadMessages } = history;
  const {
    setChats,
    search,
    chatFilterOptions,
    removeSidebarChat,
    setSidebarBotHidden,
    handleExportChat,
    createSidebarFolder,
  } = library;
  const { chats, chatFolders, libraryBusy, moveSidebarChat } = library.list;
  const { query: searchQuery, loading: searchLoading, results: searchResults } = search;
  const contextMenuChatId = chatAnchor?.id ?? null;
  const [renamingChatId, setRenamingChatId] = useState<number | null>(null);
  const renamingTitle = useChatDraft();
  const { notificationsEnabled, toggleNotifications } = useChatNotifications(desktopView, selectChat);

  const handleStartRename = (chatId: number) => {
    const chat = chats.find((c) => c.id === chatId);
    setRenamingChatId(chatId);
    renamingTitle.set(chat?.title || '');
    closeChatMenu();
  };

  const handleStartDelete = (chatId: number) => {
    dialogs.confirm.set({ kind: 'deleteChat', chatId });
    closeChatMenu();
  };
  const handleLeaveRoomFromSidebar = (chatId: number) => removeSidebarChat(chatId, true);
  const handleToggleBotHidden = (chatId: number) =>
    setSidebarBotHidden(chatId, !chats.find((chat) => chat.id === chatId)?.bot_hidden);

  const menuChat =
    contextMenuChatId === null ? undefined : chats.find((chat) => chat.id === contextMenuChatId);
  const openSearchResult = (result: api.ChatSearchResult) => {
    setChats((prev) =>
      prev.some((chat) => chat.id === result.chat_id)
        ? prev
        : [
            {
              id: result.chat_id,
              title: result.chat_title,
              created_at: result.created_at,
              folder_id: result.folder_id ?? null,
            },
            ...prev,
          ],
    );
    if (result.chat_id !== viewChatId && jumpToPane?.(result.chat_id, result.message_id, searchQuery.trim())) return;
    pendingMessageJumpRef.current = {
      chatId: result.chat_id,
      messageId: result.message_id,
      query: searchQuery.trim(),
    };
    setHighlightedMessageId(null);
    if (result.chat_id === viewChatId) void loadMessages(result.chat_id);
    else void selectChat(result.chat_id, { keepLibraryOpen: true });
  };
  const chatMenu = chatAnchor && (
    <ChatActionsMenu
      key={chatAnchor.id}
      anchor={chatAnchor}
      chat={menuChat}
      folders={chatFolders}
      busy={libraryBusy}
      onRename={handleStartRename}
      onSplit={openBeside && chatAnchor.id !== viewChatId ? id => { closeChatMenu(); openBeside(id); } : undefined}
      onExport={handleExportChat}
      onMove={moveSidebarChat}
      onToggleHidden={handleToggleBotHidden}
      onLeave={handleLeaveRoomFromSidebar}
      onDelete={handleStartDelete}
    />
  );
  return (
    <ChatSidebar
      ref={ref}
      width={sidebarWidth}
      scope={`${api.API_BASE}:${user?.id ?? ''}:sidebar`}
      libraryOpen={libraryOpen}
      onCloseLibrary={closeChatLibrary}
      shellReturnButton={shellReturnButton}
      onNewChat={() => void handleCreateChat()}
      searchDraft={search.searchDraft}
      onSearchChange={search.change}
      onClearSearch={search.clear}
      renderFilters={() => (
        <ChatSidebarFilters
          filters={search.filters}
          onChange={search.updateFilters}
          chatFilterOptions={chatFilterOptions}
        />
      )}
      onCreateFolder={createSidebarFolder}
      libraryBusy={libraryBusy}
      userName={user?.name || user?.username || ''}
      onSettings={() => settingsDialog.set({})}
      preloadSettings={preloadChatSettings}
      notificationsEnabled={notificationsEnabled}
      approvalButton={approvalButton}
      onToggleNotifications={toggleNotifications}
      onLogout={() => dialogs.confirm.set({ kind: 'logout' })}
      menu={chatMenu}
    >
      {search.active ? (
        <ChatSearchResults
          viewChatId={viewChatId}
          results={searchResults}
          loading={searchLoading}
          onSelect={openSearchResult}
        />
      ) : (
        <ChatSidebarList
          {...library.list}
          viewChatId={viewChatId}
          contextMenuChatId={contextMenuChatId}
          renamingChatId={renamingChatId}
          renamingTitle={renamingTitle}
          setRenamingChatId={setRenamingChatId}
          getUnread={getUnread}
          pendingCounts={pendingCounts}
          prefetchChat={prefetchChat}
          selectChat={selectChat}
          handleKebabClick={handleKebabClick}
        />
      )}
    </ChatSidebar>
  );
}
