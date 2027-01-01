import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { AppearanceShellState } from '../../main/appearance-shell-types';
import type { useDesktopChatView } from './desktop-chat-view';
import * as api from './api';
import { accountScope } from './storage-identity';
import { useChatSearch } from './use-chat-search';
import { promoteChatInFolder } from './chat-list-order';
import {
  loadChatSidebar,
  sectionKey,
  CHAT_LIST_PAGE_SIZE,
  type ChatSectionKey,
  type ChatSectionPages,
} from './chat-sidebar-service';
import { activityDay, moveActivityCount } from './chat-date-groups';
import { generateChatDocxBlob } from './markdownToDocx';

type ShellLibrary = Pick<
  AppearanceShellState,
  'chats' | 'folders' | 'library' | 'sections' | 'query' | 'loading'
>;

type Options = {
  userId?: number;
  desktopView: Pick<ReturnType<typeof useDesktopChatView>, 'initialize'>;
  viewChatIdRef: RefObject<number | null>;
  chatSelectionVersionRef: RefObject<number>;
  closeChatMenu: () => void;
  onChatRemoved: (id: number) => void;
};

/** One source of sidebar data for native lists, the tabs drawer, shells and widgets. */
export function useChatLibrary({
  userId,
  desktopView,
  viewChatIdRef,
  chatSelectionVersionRef,
  closeChatMenu,
  onChatRemoved,
}: Options) {
  const { t } = useTranslation();
  const search = useChatSearch(userId);
  const { getCurrentChatFilters, setResults: setSearchResults, active: searching } = search;
  const [chats, setChats] = useState<api.ChatInfo[]>([]);
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const [activityDays, setActivityDays] = useState<Record<string, number> | undefined>();
  const activityRevisionRef = useRef(0);
  const pendingActivityRef = useRef(new Map<number, api.ChatInfo>());
  const [activityRefresh, setActivityRefresh] = useState(0);
  const promoteChat = useCallback((chatId: number, confirmed = true) => {
    const now = Math.floor(Date.now() / 1000);
    const chat = chatsRef.current.find((item) => item.id === chatId);
    if (!chat) return;
    if (confirmed) {
      pendingActivityRef.current.delete(chatId);
      setActivityRefresh((value) => value + 1);
    } else if (!pendingActivityRef.current.has(chatId))
      pendingActivityRef.current.set(chatId, chat);
    activityRevisionRef.current++;
    if (chat.folder_id === null) {
      const from = activityDay(chat.updated_at || chat.created_at);
      const to = activityDay(now);
      setActivityDays((current) => (current ? moveActivityCount(current, from, to) : current));
    }
    const next = promoteChatInFolder(
      chatsRef.current.map((item) =>
        item.id === chatId ? { ...item, updated_at: Math.max(item.updated_at || 0, now) } : item,
      ),
      chatId,
    );
    chatsRef.current = next;
    setChats(next);
  }, []);

  const [loadingChats, setLoadingChats] = useState(false);
  const [sectionPaging, setSectionPaging] = useState<ChatSectionPages>({});
  const sectionPagingRef = useRef<ChatSectionPages>({});
  const chatListGenerationRef = useRef(0);
  const chatListScopeRef = useRef<string | null>(null);
  const [chatFolders, setChatFolders] = useState<api.ChatFolder[]>([]);
  const [unfiledChatCount, setUnfiledChatCount] = useState(0);
  const [expandedFolders, setExpandedFolders] = useState<Record<number, boolean>>(() => {
    try {
      const raw = localStorage.getItem('chatter_expanded_folders:' + accountScope(userId));
      return raw ? (JSON.parse(raw) as Record<number, boolean>) : {};
    } catch {
      return {};
    }
  });
  const [chatFilterOptions, setChatFilterOptions] = useState<
    Awaited<ReturnType<typeof api.getChatFilterOptions>>
  >({ prompts: [], models: [] });

  const libraryScope = JSON.stringify([api.API_BASE, userId ?? null, getCurrentChatFilters()]);
  const libraryScopeRef = useRef<string | null>(libraryScope);
  const libraryMountedRef = useRef(true);
  const libraryEpochRef = useRef(0);
  if (libraryScopeRef.current !== libraryScope) libraryEpochRef.current++;
  libraryScopeRef.current = libraryScope;
  const libraryPending = useRef<{ scope: string; epoch: number; operation: string } | null>(null);
  const [libraryStatus, setLibraryStatus] = useState<{
    scope: string;
    epoch: number;
    busy: boolean;
    operation: string | null;
    error: string | null;
  }>({ scope: libraryScope, epoch: 0, busy: false, operation: null, error: null });
  const libraryReadyRef = useRef(false);
  const libraryReloadRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    libraryMountedRef.current = true;
    return () => {
      libraryEpochRef.current++;
      libraryMountedRef.current = false;
    };
  }, []);
  const runLibraryMutation = useCallback(
    async (
      operation: string,
      perform: (current: () => boolean) => Promise<void | boolean>,
      failure = t('auth.error.generic'),
    ) => {
      const scope = libraryScopeRef.current;
      if (
        !scope ||
        !libraryMountedRef.current ||
        !libraryReadyRef.current ||
        libraryPending.current
      )
        return false;
      const token = { scope, epoch: libraryEpochRef.current, operation };
      libraryPending.current = token;
      setLibraryStatus({ ...token, busy: true, error: null });
      const current = () =>
        libraryMountedRef.current &&
        libraryScopeRef.current === scope &&
        libraryEpochRef.current === token.epoch &&
        libraryPending.current === token;
      let error: string | null = null;
      try {
        const result = await perform(current);
        return current() && result !== false;
      } catch (reason) {
        if (current()) {
          error =
            reason instanceof Error && reason.message === 'chat_empty'
              ? t('chat.toasts.emptyChat')
              : failure;
          toast.error(error);
        }
        return false;
      } finally {
        const sameScope = current();
        if (libraryPending.current === token) {
          libraryPending.current = null;
          if (libraryMountedRef.current && libraryScopeRef.current !== null)
            setLibraryStatus({
              scope: libraryScopeRef.current,
              epoch: libraryEpochRef.current,
              busy: false,
              operation: sameScope ? operation : null,
              error: sameScope ? error : null,
            });
          // A mutation may finish after the user changed filters/accounts. Reconcile using
          // the current loader; never replay the obsolete callback's filters or credentials.
          if (!sameScope && libraryMountedRef.current) void libraryReloadRef.current?.();
        }
      }
    },
    [t],
  );

  const updateSectionPaging = useCallback((next: ChatSectionPages) => {
    sectionPagingRef.current = next;
    setSectionPaging(next);
  }, []);

  libraryReadyRef.current =
    !loadingChats &&
    !Object.values(sectionPaging).some((section) => section?.loading) &&
    chatListScopeRef.current === libraryScope;
  const libraryBusy = !libraryReadyRef.current || Boolean(libraryPending.current);

  const loadChats = useCallback(async () => {
    const generation = ++chatListGenerationRef.current;
    const selectionVersion = chatSelectionVersionRef.current;
    const filters = getCurrentChatFilters();
    const scope = JSON.stringify([api.API_BASE, userId ?? null, filters]);
    const sameScope = chatListScopeRef.current === scope;
    const previous = sameScope ? sectionPagingRef.current : {};
    chatListScopeRef.current = scope;
    if (!sameScope) {
      setChats([]);
      setChatFolders([]);
      setUnfiledChatCount(0);
      setActivityDays(undefined);
      updateSectionPaging({});
    } else {
      // Pause section pagination while its loaded prefix is being refreshed.
      const refreshing = { ...sectionPagingRef.current };
      for (const key of Object.keys(refreshing) as ChatSectionKey[])
        refreshing[key] = { ...refreshing[key]!, loading: true };
      updateSectionPaging(refreshing);
    }
    setLoadingChats(true);
    try {
      const activityRevision = activityRevisionRef.current;
      const [snapshot, filterOptions] = await Promise.all([
        loadChatSidebar(
          api,
          filters,
          previous,
          () => generation === chatListGenerationRef.current,
          viewChatIdRef.current,
        ),
        api.getChatFilterOptions().catch(() => null),
      ]);
      if (!snapshot || generation !== chatListGenerationRef.current) return;
      setChats(snapshot.chats);
      setChatFolders(snapshot.folders);
      setUnfiledChatCount(snapshot.unfiled_count);
      if (activityRevision === activityRevisionRef.current && pendingActivityRef.current.size === 0)
        setActivityDays(snapshot.unfiled_activity_days);
      if (filterOptions) setChatFilterOptions(filterOptions);
      updateSectionPaging(snapshot.paging);
      if (selectionVersion === chatSelectionVersionRef.current)
        desktopView.initialize(snapshot.chats[0]?.id ?? null);
    } catch (err) {
      console.error('Failed to load chats:', err);
      if (generation === chatListGenerationRef.current) {
        // Old section requests were invalidated by this refresh; let them be retried.
        const paging = { ...sectionPagingRef.current };
        for (const key of Object.keys(paging) as ChatSectionKey[])
          paging[key] = { ...paging[key]!, loading: false };
        updateSectionPaging(paging);
      }
    } finally {
      if (generation === chatListGenerationRef.current) setLoadingChats(false);
    }
  }, [getCurrentChatFilters, updateSectionPaging, userId, desktopView.initialize]);
  libraryReloadRef.current = loadChats;

  const loadChatSection = useCallback(
    async (folderId: number | null) => {
      if (searching || libraryPending.current) return;
      const key = sectionKey(folderId);
      const current = sectionPagingRef.current[key];
      if (!current || current.loading || !current.hasMore) return;
      const generation = chatListGenerationRef.current;
      const requestOffset = current.offset;
      updateSectionPaging({
        ...sectionPagingRef.current,
        [key]: { ...current, loading: true },
      });
      try {
        const res = await api.getChats(CHAT_LIST_PAGE_SIZE, requestOffset, {
          ...getCurrentChatFilters(),
          folderId,
        });
        if (generation !== chatListGenerationRef.current) return;
        if (res.chats.length > 0) {
          setChats((prev) => {
            const seen = new Set(prev.map((chat) => chat.id));
            const next = res.chats
              .filter((chat) => !seen.has(chat.id))
              .map((chat) => ({ ...chat, folder_id: chat.folder_id ?? null }));
            return [...prev, ...next];
          });
        }
        const nextOffset = requestOffset + res.chats.length;
        const total = Number.isFinite(res.total) ? res.total : current.total;
        updateSectionPaging({
          ...sectionPagingRef.current,
          [key]: {
            offset: nextOffset,
            total,
            hasMore: Number.isFinite(res.total)
              ? nextOffset < total
              : res.chats.length === CHAT_LIST_PAGE_SIZE,
            loading: false,
          },
        });
      } catch (err) {
        console.error('Failed to load chat folder:', err);
        if (generation === chatListGenerationRef.current) {
          const latest = sectionPagingRef.current[key];
          if (latest)
            updateSectionPaging({
              ...sectionPagingRef.current,
              [key]: { ...latest, loading: false },
            });
        }
      }
    },
    [getCurrentChatFilters, searching, updateSectionPaging],
  );

  const refreshChatListMetadata = useCallback(async () => {
    const generation = chatListGenerationRef.current;
    try {
      const activityRevision = activityRevisionRef.current;
      const folderRes = await api.getChatFolders(getCurrentChatFilters());
      if (generation !== chatListGenerationRef.current) return;
      if (activityRevision === activityRevisionRef.current && pendingActivityRef.current.size === 0)
        setActivityDays(folderRes.unfiled_activity_days);
      setChatFolders(
        folderRes.folders.map((folder) => ({
          ...folder,
          chat_count: Number.isFinite(folder.chat_count) ? folder.chat_count : 0,
        })),
      );
      setUnfiledChatCount(Number.isFinite(folderRes.unfiled_count) ? folderRes.unfiled_count : 0);

      const nextPaging = { ...sectionPagingRef.current };
      const knownKeys = new Set<ChatSectionKey>(['unfiled']);
      for (const folder of folderRes.folders) {
        const key = sectionKey(folder.id);
        knownKeys.add(key);
        const total = Math.max(0, Number(folder.chat_count) || 0);
        const current = nextPaging[key] ?? { offset: 0, total, hasMore: total > 0, loading: false };
        nextPaging[key] = { ...current, total, hasMore: current.offset < total };
      }
      for (const key of Object.keys(nextPaging) as ChatSectionKey[]) {
        if (!knownKeys.has(key)) delete nextPaging[key];
      }
      const unfiledTotal = Math.max(0, Number(folderRes.unfiled_count) || 0);
      const currentUnfiled = nextPaging.unfiled ?? {
        offset: 0,
        total: unfiledTotal,
        hasMore: unfiledTotal > 0,
        loading: false,
      };
      nextPaging.unfiled = {
        ...currentUnfiled,
        total: unfiledTotal,
        hasMore: currentUnfiled.offset < unfiledTotal,
      };
      updateSectionPaging(nextPaging);
    } catch (err) {
      console.error('Failed to refresh chat list metadata:', err);
    }
  }, [getCurrentChatFilters, updateSectionPaging]);

  useEffect(() => {
    void loadChats();
    return () => {
      chatListGenerationRef.current++;
    };
  }, [loadChats]);
  useEffect(() => {
    if (activityRefresh > 0) void refreshChatListMetadata();
  }, [activityRefresh, refreshChatListMetadata]);

  const rollbackActivity = useCallback(
    (chatId: number) => {
      const previous = pendingActivityRef.current.get(chatId);
      pendingActivityRef.current.delete(chatId);
      if (previous) {
        activityRevisionRef.current++;
        const now = Math.floor(Date.now() / 1000);
        if (previous.folder_id === null)
          setActivityDays((current) =>
            current
              ? moveActivityCount(
                  current,
                  activityDay(now),
                  activityDay(previous.updated_at || previous.created_at),
                )
              : current,
          );
        void loadChats();
      }
    },
    [loadChats],
  );

  const addCreatedChat = (res: Awaited<ReturnType<typeof api.createChat>>) => {
    const hasActiveFilters = Object.values(getCurrentChatFilters()).some(
      (value) => value !== undefined && value !== false,
    );
    if (!hasActiveFilters) {
      const createdChat: api.ChatInfo = res.chat ?? {
        id: res.chat_id,
        is_owner: true,
        bot_hidden: false,
        title: t('chat.sidebar.newChat'),
        folder_id: null,
        created_at: Math.floor(Date.now() / 1000),
      };
      setChats((current) =>
        current.some((chat) => chat.id === createdChat.id) ? current : [createdChat, ...current],
      );
      setUnfiledChatCount((current) => current + 1);
      const paging = sectionPagingRef.current.unfiled;
      if (paging) {
        updateSectionPaging({
          ...sectionPagingRef.current,
          unfiled: {
            ...paging,
            offset: paging.offset + 1,
            total: paging.total + 1,
            hasMore: paging.offset + 1 < paging.total + 1,
          },
        });
      }
    }
  };

  const renameSidebarChat = useCallback(
    (chatId: number, value: string) =>
      runLibraryMutation(`chat:${chatId}:rename`, async (current) => {
        const title = value.trim().slice(0, 120);
        if (!title || !chats.some((chat) => chat.id === chatId)) return false;
        await api.renameChat(chatId, title);
        if (!current()) return;
        setChats((previous) =>
          previous.map((chat) => (chat.id === chatId ? { ...chat, title } : chat)),
        );
        setSearchResults((previous) =>
          previous.map((result) =>
            result.chat_id === chatId ? { ...result, chat_title: title } : result,
          ),
        );
      }),
    [chats, runLibraryMutation, setSearchResults],
  );

  const removeSidebarChat = (chatId: number, leave: boolean) =>
    runLibraryMutation(`chat:${chatId}:${leave ? 'leave' : 'delete'}`, async (current) => {
      const chat = chats.find((chat) => chat.id === chatId);
      if (!chat || (leave ? chat.is_owner !== false : chat.is_owner === false)) return false;
      closeChatMenu();
      if (leave) await api.leaveRoom(chatId);
      else await api.deleteChat(chatId);
      if (!current()) return;
      setSearchResults((previous) => previous.filter((result) => result.chat_id !== chatId));
      const key = sectionKey(chat.folder_id);
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      if (chat.folder_id === null) {
        setUnfiledChatCount((count) => Math.max(0, count - 1));
      } else {
        setChatFolders((folders) =>
          folders.map((folder) =>
            folder.id === chat.folder_id
              ? { ...folder, chat_count: Math.max(0, folder.chat_count - 1) }
              : folder,
          ),
        );
      }
      const paging = sectionPagingRef.current[key];
      if (paging) {
        const offset = Math.max(0, paging.offset - 1);
        const total = Math.max(0, paging.total - 1);
        updateSectionPaging({
          ...sectionPagingRef.current,
          [key]: { ...paging, offset, total, hasMore: offset < total },
        });
      }
      onChatRemoved(chatId);
      void refreshChatListMetadata();
    });

  const setSidebarBotHidden = (chatId: number, hidden: boolean) =>
    runLibraryMutation(`chat:${chatId}:setBotHidden`, async (current) => {
      const chat = chats.find((chat) => chat.id === chatId);
      if (!chat) return false;
      closeChatMenu();
      const previous = Boolean(chat.bot_hidden);
      if (previous === hidden) return;
      setChats((chats) =>
        chats.map((chat) => (chat.id === chatId ? { ...chat, bot_hidden: hidden } : chat)),
      );
      try {
        await api.setChatBotHidden(chatId, hidden);
      } catch (error) {
        if (current())
          setChats((chats) =>
            chats.map((chat) => (chat.id === chatId ? { ...chat, bot_hidden: previous } : chat)),
          );
        throw error;
      }
    });

  const handleExportChat = (chatId: number) =>
    runLibraryMutation(
      `chat:${chatId}:downloadDocx`,
      async (current) => {
        closeChatMenu();
        const chat = chats.find((chat) => chat.id === chatId);
        if (!chat) return false;
        const chatName = chat.title || t('chat.export.defaultTitle');
        const res = await api.getMessages(chatId, 10000);
        if (!current()) return false;
        if (!res.messages.length) throw new Error('chat_empty');
        const blob = await generateChatDocxBlob(res.messages, chatName);
        const buffer = await blob.arrayBuffer();
        if (!current()) return false;
        const d = new Date();
        const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const safeName = chatName.replace(/[/\\?%*:|"<>]/g, '_').slice(0, 60);
        const result = await window.electronAPI?.saveFile(`${safeName} ${dateStr}.docx`, buffer);
        if (current() && result && !result.canceled) toast.success(t('chat.toasts.chatSaved'));
        return !result?.canceled;
      },
      t('chat.toasts.chatExportFailed'),
    );

  const createSidebarFolder = (value: string) =>
    runLibraryMutation('folder:create', async (current) => {
      const name = value.trim().slice(0, 80);
      if (!name) return false;
      const { folder } = await api.createChatFolder(name);
      if (!current()) return;
      setChatFolders((previous) => [...previous, folder]);
      updateSectionPaging({
        ...sectionPagingRef.current,
        [sectionKey(folder.id)]: { offset: 0, total: 0, hasMore: false, loading: false },
      });
      setExpandedFolders((previous) => ({ ...previous, [folder.id]: true }));
    });
  const renameSidebarFolder = useCallback(
    (folderId: number, value: string) =>
      runLibraryMutation(`folder:${folderId}:rename`, async (current) => {
        const name = value.trim().slice(0, 80);
        const previousName = chatFolders.find((folder) => folder.id === folderId)?.name;
        if (!name || previousName === undefined) return false;
        setChatFolders((previous) =>
          previous.map((folder) => (folder.id === folderId ? { ...folder, name } : folder)),
        );
        try {
          await api.renameChatFolder(folderId, name);
        } catch (error) {
          if (current())
            setChatFolders((previous) =>
              previous.map((folder) =>
                folder.id === folderId ? { ...folder, name: previousName } : folder,
              ),
            );
          throw error;
        }
      }),
    [chatFolders, runLibraryMutation],
  );

  const deleteSidebarFolder = useCallback(
    (folderId: number) =>
      runLibraryMutation(`folder:${folderId}:delete`, async (current) => {
        if (!chatFolders.some((folder) => folder.id === folderId)) return false;
        const previousFolders = chatFolders;
        const deletedFolderCount =
          chatFolders.find((folder) => folder.id === folderId)?.chat_count || 0;
        const previousMembers = new Set(
          chats.filter((chat) => chat.folder_id === folderId).map((chat) => chat.id),
        );
        setChatFolders((current) => current.filter((folder) => folder.id !== folderId));
        setUnfiledChatCount((current) => current + deletedFolderCount);
        setChats((current) =>
          current.map((chat) =>
            chat.folder_id === folderId ? { ...chat, folder_id: null } : chat,
          ),
        );
        try {
          await api.deleteChatFolder(folderId);
          if (current()) await loadChats();
        } catch (error) {
          if (current()) {
            setChatFolders(previousFolders);
            setUnfiledChatCount((count) => Math.max(0, count - deletedFolderCount));
            setChats((chats) =>
              chats.map((chat) =>
                previousMembers.has(chat.id) ? { ...chat, folder_id: folderId } : chat,
              ),
            );
            await loadChats();
          }
          throw error;
        }
      }),
    [chatFolders, chats, loadChats, runLibraryMutation],
  );

  const moveSidebarChat = useCallback(
    (chatId: number, folderId: number | null) =>
      runLibraryMutation(`chat:${chatId}:move`, async (current) => {
        if (
          !chats.some((chat) => chat.id === chatId) ||
          (folderId !== null && !chatFolders.some((folder) => folder.id === folderId))
        )
          return false;
        const previousFolderId = chats.find((chat) => chat.id === chatId)?.folder_id ?? null;
        if (previousFolderId === folderId) {
          closeChatMenu();
          return;
        }
        const adjustCounts = (from: number | null, to: number | null) => {
          setChatFolders((current) =>
            current.map((folder) => {
              if (folder.id === from)
                return { ...folder, chat_count: Math.max(0, folder.chat_count - 1) };
              if (folder.id === to) return { ...folder, chat_count: folder.chat_count + 1 };
              return folder;
            }),
          );
          if (from === null) setUnfiledChatCount((current) => Math.max(0, current - 1));
          if (to === null) setUnfiledChatCount((current) => current + 1);
        };
        const previousPaging = sectionPagingRef.current;
        const sourceKey = sectionKey(previousFolderId);
        const targetKey = sectionKey(folderId);
        const nextPaging = { ...previousPaging };
        const sourcePaging = nextPaging[sourceKey];
        if (sourcePaging) {
          const total = Math.max(0, sourcePaging.total - 1);
          const offset = Math.max(0, sourcePaging.offset - 1);
          nextPaging[sourceKey] = { ...sourcePaging, total, offset, hasMore: offset < total };
        }
        const targetPaging = nextPaging[targetKey];
        if (targetPaging) {
          const total = targetPaging.total + 1;
          nextPaging[targetKey] = { ...targetPaging, total, hasMore: targetPaging.offset < total };
        }
        updateSectionPaging(nextPaging);
        adjustCounts(previousFolderId, folderId);
        setChats((current) =>
          current.map((chat) => (chat.id === chatId ? { ...chat, folder_id: folderId } : chat)),
        );
        if (folderId !== null) setExpandedFolders((current) => ({ ...current, [folderId]: true }));
        closeChatMenu();
        try {
          await api.moveChatToFolder(chatId, folderId);
          if (current()) {
            setSearchResults((previous) =>
              previous.map((result) =>
                result.chat_id === chatId ? { ...result, folder_id: folderId } : result,
              ),
            );
            void refreshChatListMetadata();
          }
        } catch (error) {
          if (current()) {
            updateSectionPaging(previousPaging);
            adjustCounts(folderId, previousFolderId);
            setChats((chats) =>
              chats.map((chat) =>
                chat.id === chatId ? { ...chat, folder_id: previousFolderId } : chat,
              ),
            );
          }
          throw error;
        }
      }),
    [
      chatFolders,
      chats,
      closeChatMenu,
      refreshChatListMetadata,
      runLibraryMutation,
      setSearchResults,
      updateSectionPaging,
    ],
  );

  const currentStatus =
    libraryStatus.scope === libraryScope && libraryStatus.epoch === libraryEpochRef.current;
  const operation = currentStatus ? libraryStatus.operation : null;
  const error = currentStatus ? libraryStatus.error : null;
  const { query, results, loading, filters } = search;
  // Streaming changes the conversation frequently. Rebuild the shell's library only on list changes.
  const shellLibrary = useMemo<ShellLibrary>(() => {
    const visibleChats: api.ChatInfo[] = searching
      ? [
          ...new Map(
            results.map((result) => [
              result.chat_id,
              {
                id: result.chat_id,
                title: result.chat_title,
                folder_id: result.folder_id,
                created_at: result.created_at,
              },
            ]),
          ).values(),
        ]
      : chats;
    const knownChats = searching ? new Map(chats.map((chat) => [chat.id, chat])) : null;
    const section = (folderId: number | null) => {
      const paging = sectionPaging[sectionKey(folderId)];
      return {
        folderId,
        total: paging?.total ?? 0,
        loaded: paging?.offset ?? 0,
        hasMore: paging?.hasMore ?? false,
        loading: paging?.loading ?? false,
      };
    };
    return {
      query,
      loading: searching ? loading : loadingChats,
      chats: visibleChats.map((chat) => {
        const known = knownChats ? knownChats.get(chat.id) : chat;
        const isOwner = typeof known?.is_owner === 'boolean' ? known.is_owner : null;
        return {
          id: chat.id,
          title: chat.title || t('chat.sidebar.newChat'),
          folderId: chat.folder_id,
          updatedAt: chat.updated_at || chat.created_at,
          isOwner,
          botHidden: Boolean(known?.bot_hidden),
          actions:
            isOwner === null
              ? []
              : ['rename', 'downloadDocx', 'move', 'setBotHidden', isOwner ? 'delete' : 'leave'],
        };
      }),
      folders: chatFolders.map((folder) => ({
        id: folder.id,
        name: folder.name,
        count: folder.chat_count,
        actions: ['rename', 'delete'],
      })),
      library: {
        busy: libraryBusy,
        operation,
        error,
        filters,
        filterOptions: chatFilterOptions,
        canCreateFolder: Boolean(userId),
        limits: { chatTitle: 120, folderName: 80 },
      },
      sections: [...chatFolders.map((folder) => section(folder.id)), section(null)],
    };
  }, [
    chats,
    chatFolders,
    sectionPaging,
    loadingChats,
    searching,
    query,
    results,
    loading,
    filters,
    libraryBusy,
    operation,
    error,
    chatFilterOptions,
    userId,
    t,
  ]);

  return {
    setChats,
    chatsRef,
    libraryScopeRef,
    libraryEpochRef,
    loadChats,
    refreshChatListMetadata,
    search,
    chatFilterOptions,
    getCurrentChatFilters,
    shellLibrary,
    promoteChat,
    rollbackActivity,
    addCreatedChat,
    clearPendingActivity: (id: number) => pendingActivityRef.current.delete(id),
    removeSidebarChat,
    setSidebarBotHidden,
    handleExportChat,
    createSidebarFolder,
    list: {
      chats,
      chatFolders,
      sectionPaging,
      activityDays,
      unfiledChatCount,
      loadingChats,
      libraryBusy,
      expandedFolders,
      setExpandedFolders,
      loadChatSection,
      renameSidebarChat,
      renameSidebarFolder,
      deleteSidebarFolder,
      moveSidebarChat,
    },
  };
}
