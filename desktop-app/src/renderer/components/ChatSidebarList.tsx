import { Loader } from './Loader';
import { ChatApprovalBadge } from './ChatConfirmations/ChatApprovalBadge';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useChatWindow } from '../lib/chat-window-context';
import { accountScope } from '../lib/storage-identity';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import {
  DragOverlay,
  useDndContext,
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from '@dnd-kit/core';
import type { ChatFolder, ChatInfo } from '../lib/api';
import { CHAT_LIST_PAGE_SIZE, type ChatSectionPages } from '../lib/chat-sidebar-service';
import { groupChatsByActivity, activityGroupCounts } from '../lib/chat-date-groups';
import { useChatDraft, type DesktopChatAtom } from '../lib/desktop-chat-view';
import { ChatDraftInput } from './ChatDraft';
import { FolderIcon } from './ChatSidebar';
import { PopoverSurface } from './PopoverSurface';
import { Tooltip } from './Tooltip';
import { VirtualRow } from './VirtualRows';
import { LibraryDrag } from './ChatWindows';
import s from '../pages/ChatPage.module.scss';

const menuIcon = (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
    <circle cx="8" cy="3" r="1.5" />
    <circle cx="8" cy="8" r="1.5" />
    <circle cx="8" cy="13" r="1.5" />
  </svg>
);
const dragIcon = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M8 1.5v13M1.5 8h13" />
    <polyline points="5.7 3.8 8 1.5 10.3 3.8" />
    <polyline points="5.7 12.2 8 14.5 10.3 12.2" />
    <polyline points="3.8 5.7 1.5 8 3.8 10.3" />
    <polyline points="12.2 5.7 14.5 8 12.2 10.3" />
  </svg>
);

function DraggableChat({
  chatId,
  onHoverChat,
  children,
}: {
  chatId: number;
  onHoverChat?: (chatId: number) => void;
  children: (dragHandleProps: React.ButtonHTMLAttributes<HTMLButtonElement>) => React.ReactNode;
}) {
  const { active, attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `demo-chat-${chatId}`,
    data: { chatId },
  });

  // dnd-kit updates every draggable when the active item or drop target changes.
  // Keep the title, tooltip and timestamp mounted without rendering them again.
  const content = useMemo(() => children({ ...attributes, ...listeners }), [children, attributes, listeners]);
  const hoverTimer = useRef<number | undefined>(undefined);
  const cancelHover = () => window.clearTimeout(hoverTimer.current);
  useEffect(() => cancelHover, [chatId, onHoverChat, active]);

  return (
    <div
      ref={setNodeRef}
      data-virtual-row-pinned={isDragging || undefined}
      onPointerEnter={(event) => {
        if (active || !onHoverChat || event.pointerType !== 'mouse' || event.buttons) return;
        const row = event.currentTarget;
        hoverTimer.current = window.setTimeout(() => {
          if (row.matches(':hover') && !row.querySelector('button:hover, input:hover'))
            onHoverChat(chatId);
        }, 180);
      }}
      onPointerLeave={cancelHover}
      onPointerDownCapture={cancelHover}
      onPointerCancel={cancelHover}
      className={`${s.demoDraggableChat} ${isDragging ? s.demoDraggableChatDragging : ''}`}
    >
      {content}
    </div>
  );
}

function SidebarChatOverlay({ chats, children }: { chats: ChatInfo[]; children: (chat: ChatInfo) => React.ReactNode }) {
  const { document } = useChatWindow();
  const { active } = useDndContext();
  const chatId = active?.data.current?.chatId;
  const content = useMemo(() => {
    if (chatId == null) return null;
    const chat = chats.find(item => item.id === chatId);
    return chat ? children(chat) : null;
  }, [chatId, chats, children]);
  // An empty DragOverlay still hides the shared drag source during its drop animation.
  // Keep it mounted on release only for rows dragged from the library.
  if (active && !content) return null;
  // A themed sidebar with backdrop-filter clips even fixed descendants.
  return createPortal(<DragOverlay zIndex={10001} dropAnimation={{ duration: 150, easing: 'ease-out' }}>
    {content}
  </DragOverlay>, document.body);
}

function DroppableFolder({
  folderId,
  children,
}: {
  folderId: number | 'unfiled';
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `demo-folder-${folderId}`,
    data: { folderId },
  });

  return (
    <div
      ref={setNodeRef}
      className={`${s.demoDropTarget} ${folderId === 'unfiled' ? s.demoUnfiledTarget : ''} ${isOver ? s.demoDropTargetOver : ''}`}
    >
      {children}
    </div>
  );
}

function FolderChats({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  const limitTravel = () => {
    const list = ref.current;
    const viewport = list?.closest(`.${s.sidebarContentBody}`);
    if (!list || !viewport) return;
    // Let Motion measure "auto" only as far as the visible bottom of the sidebar.
    const available = viewport.getBoundingClientRect().bottom - list.getBoundingClientRect().top;
    list.style.maxHeight = `${Math.max(0, Math.ceil(available))}px`;
  };

  return (
    <motion.div
      ref={ref}
      className={s.demoFolderChats}
      data-effect-layout
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.15 }}
      onAnimationStart={limitTravel}
      onAnimationComplete={() => ref.current?.style.removeProperty('max-height')}
    >
      {children}
    </motion.div>
  );
}

function ChatSectionSentinel({
  disabled,
  onVisible,
}: {
  disabled: boolean;
  onVisible: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onVisibleRef = useRef(onVisible);
  onVisibleRef.current = onVisible;

  useEffect(() => {
    const element = ref.current;
    if (!element || disabled) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) onVisibleRef.current();
      },
      { rootMargin: '160px 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [disabled]);

  return <div ref={ref} aria-hidden="true" style={{ height: 1 }} />;
}

const formatMessageTime = (ts: number, locale?: string) => {
  const d = new Date(ts * 1000);
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  // Always show the date next to the time — forked/branched chats often
  // carry history from other days. The year is added when it differs.
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const date = d.toLocaleDateString(
    locale,
    sameYear
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' },
  );
  return `${date}, ${time}`;
};

type Props = {
  chats: ChatInfo[];
  chatFolders: ChatFolder[];
  activityDays?: Record<string, number>;
  sectionPaging: ChatSectionPages;
  unfiledChatCount: number;
  loadingChats: boolean;
  libraryBusy: boolean;
  viewChatId: number | null;
  contextMenuChatId: number | null;
  renamingChatId: number | null;
  renamingTitle: DesktopChatAtom<string>;
  setRenamingChatId: (id: number | null) => void;
  expandedFolders: Record<number, boolean>;
  setExpandedFolders: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
  getUnread: (chatId: number) => number;
  pendingCounts?: ReadonlyMap<number, number>;
  prefetchChat: (chatId: number) => void;
  selectChat: (chatId: number) => void;
  handleKebabClick: (event: React.MouseEvent<HTMLElement>, chatId: number) => void;
  loadChatSection: (folderId: number | null) => void;
  renameSidebarChat: (chatId: number, title: string) => Promise<boolean>;
  moveSidebarChat: (chatId: number, folderId: number | null) => void;
  renameSidebarFolder: (folderId: number, name: string) => void;
  deleteSidebarFolder: (folderId: number) => void;
};

// Keep drag, menu and clock updates local. Streaming tokens don't change these props.
export const ChatSidebarList = memo(function ChatSidebarList({
  chats,
  chatFolders,
  activityDays,
  sectionPaging,
  unfiledChatCount,
  loadingChats,
  libraryBusy,
  viewChatId,
  contextMenuChatId,
  renamingChatId,
  renamingTitle,
  setRenamingChatId,
  expandedFolders,
  setExpandedFolders,
  getUnread,
  pendingCounts,
  prefetchChat,
  selectChat,
  handleKebabClick,
  loadChatSection,
  renameSidebarChat,
  moveSidebarChat,
  renameSidebarFolder,
  deleteSidebarFolder,
}: Props) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const formatTime = (timestamp: number) => formatMessageTime(timestamp, locale);
  const [folderMenuId, setFolderMenuId] = useState<number | null>(null);
  const [folderMenuPos, setFolderMenuPos] = useState({ x: 0, y: 0 });
  const [renamingFolderId, setRenamingFolderId] = useState<number | null>(null);
  const renamingFolderName = useChatDraft();

  useEffect(() => {
    if (!folderMenuId) return;
    const closeFolderMenu = () => setFolderMenuId(null);
    window.addEventListener('click', closeFolderMenu);
    return () => window.removeEventListener('click', closeFolderMenu);
  }, [folderMenuId]);

  useEffect(() => {
    if (renamingFolderId && !chatFolders.some((folder) => folder.id === renamingFolderId))
      setRenamingFolderId(null);
    if (folderMenuId && !chatFolders.some((folder) => folder.id === folderMenuId))
      setFolderMenuId(null);
  }, [chatFolders, renamingFolderId, folderMenuId]);

  const handleConfirmRename = async () => {
    const title = renamingTitle.read();
    if (!renamingChatId || !title.trim()) return;
    if (await renameSidebarChat(renamingChatId, title)) {
      setRenamingChatId(null);
      renamingTitle.set('');
    }
  };

  const handleRenameKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleConfirmRename();
    }
    if (e.key === 'Escape') {
      setRenamingChatId(null);
      renamingTitle.set('');
    }
  };

  // Show the first page immediately, even while the folder animates from zero height.
  const renderSidebarChat = (chat: ChatInfo, index: number, nested = false) => (
    <VirtualRow
      key={chat.id}
      id={`chat-${chat.id}`}
      revision={chat}
      estimatedHeight={index >= CHAT_LIST_PAGE_SIZE ? 'auto' : undefined}
      className={getUnread(chat.id) > 0 ? `${s.sidebarVirtualRow} ${s.sidebarVirtualRowUnread}` : s.sidebarVirtualRow}
      keepMounted={
        chat.id === viewChatId ||
        chat.id === renamingChatId ||
        chat.id === contextMenuChatId
      }
    >
      {() => (
        <DraggableChat
          chatId={chat.id}
          onHoverChat={
            chat.id === viewChatId || chat.id === renamingChatId
              ? undefined
              : prefetchChat
          }
        >
          {(dragHandleProps) => (
            <div
              className={`${s.chatItem} ${nested ? s.chatItemNested : ''} ${chat.id === viewChatId ? s.chatItemActive : ''}`}
              data-appearance-part="chat-item" data-appearance-active={chat.id === viewChatId || undefined}
              onClick={() => {
                if (renamingChatId === chat.id) return;
                selectChat(chat.id);
              }}
            >
              <div className={s.chatItemRow}>
                {renamingChatId === chat.id ? (
                  <ChatDraftInput
                    className={s.renameInput}
                    draft={renamingTitle}
                    onKeyDown={handleRenameKeyDown}
                    onBlur={handleConfirmRename}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <Tooltip
                    content={chat.title || t('chat.sidebar.newChat')}
                    delayDuration={600}
                    arrowAtPointer
                  >
                    <div className={s.chatItemTitle} data-appearance-part="chat-title">
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.span
                          key={chat.title || t('chat.sidebar.newChat')}
                          initial={{ opacity: 0, x: 0, filter: 'blur(4px)' }}
                          animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                          exit={{ opacity: 0, x: 0, filter: 'blur(4px)' }}
                          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                          style={{ display: 'inline-block' }}
                        >
                          {chat.title || t('chat.sidebar.newChat')}
                        </motion.span>
                      </AnimatePresence>
                    </div>
                  </Tooltip>
                )}
                {pendingCounts?.has(chat.id) && <ChatApprovalBadge count={pendingCounts.get(chat.id)!} />}
                {getUnread(chat.id) > 0 && (
                  <span className={s.unreadBadge} data-appearance-part="chat-unread">{getUnread(chat.id)}</span>
                )}
                <div className={s.chatItemControls}>
                  <button
                    className={s.kebabBtn} data-appearance-part="chat-action"
                    onClick={(e) => handleKebabClick(e, chat.id)}
                    title={t('common.actions')}
                  >
                    {menuIcon}
                  </button>
                  <button
                    className={s.chatDragHandle} data-appearance-part="chat-action"
                    {...dragHandleProps}
                    onClick={(event) => event.stopPropagation()}
                    title={t('chat.sidebar.folders.dragChat')}
                  >
                    {dragIcon}
                  </button>
                </div>
              </div>
              {renamingChatId !== chat.id && (
                <div className={s.chatItemTime} data-appearance-part="chat-time">
                  {formatTime(chat.updated_at || chat.created_at)}
                </div>
              )}
            </div>
          )}
        </DraggableChat>
      )}
    </VirtualRow>
  );

  const folders = useMemo(() => {
    const byFolder = new Map<number, ChatInfo[]>();
    for (const chat of chats) {
      if (chat.folder_id === null) continue;
      const group = byFolder.get(chat.folder_id) ?? [];
      group.push(chat);
      byFolder.set(chat.folder_id, group);
    }
    return chatFolders.map((folder) => ({ ...folder, chats: byFolder.get(folder.id) ?? [] }));
  }, [chatFolders, chats]);
  const unfiledChats = useMemo(() => chats.filter((chat) => chat.folder_id === null), [chats]);
  const [chatGroupingNow, setChatGroupingNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setChatGroupingNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const unfiledDateGroups = useMemo(
    () => groupChatsByActivity(unfiledChats, chatGroupingNow),
    [unfiledChats, chatGroupingNow],
  );
  const dateGroupCounts = activityDays
    ? activityGroupCounts(activityDays, chatGroupingNow)
    : undefined;

  const foldersKey = 'chatter_expanded_folders:' + accountScope();
  const toggleFolder = (folderId: number) => {
    setExpandedFolders((current) => {
      const next = { ...current, [folderId]: current[folderId] === false };
      try {
        localStorage.setItem(foldersKey, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const startFolderRename = (folderId: number, currentName: string) => {
    setFolderMenuId(null);
    setRenamingFolderId(folderId);
    renamingFolderName.set(currentName);
  };

  const toggleFolderMenu = (event: React.MouseEvent<HTMLButtonElement>, folderId: number) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setFolderMenuPos({ x: rect.right + 4, y: rect.top });
    setFolderMenuId((current) => (current === folderId ? null : folderId));
  };

  const finishFolderRename = async () => {
    if (!renamingFolderId) return;
    const folderId = renamingFolderId,
      name = renamingFolderName.read();
    setRenamingFolderId(null);
    renamingFolderName.set('');
    if (name.trim()) await renameSidebarFolder(folderId, name);
  };

  const handleChatDragEnd = ({ active, over }: DragEndEvent) => {
    const chatId = Number(active.data.current?.chatId);
    const rawFolderId = over?.data.current?.folderId;
    if (!Number.isSafeInteger(chatId) || rawFolderId === undefined) return;
    const folderId = rawFolderId === 'unfiled' ? null : Number(rawFolderId);
    if (folderId !== null && !Number.isSafeInteger(folderId)) return;
    void moveSidebarChat(chatId, folderId);
  };

  return (
    <LibraryDrag onDragEnd={handleChatDragEnd}>
      <div className={s.chatList}>
        {folders.map((folder) => {
          const expanded = expandedFolders[folder.id] !== false;
          return (
            <DroppableFolder folderId={folder.id} key={folder.id}>
              <div className={s.demoFolder}>
                <div className={s.demoFolderHeader} data-appearance-part="folder" data-effect-expanded={expanded} onClick={() => toggleFolder(folder.id)}>
                  <svg
                    className={`${s.demoFolderChevron} ${expanded ? s.demoFolderChevronExpanded : ''}`}
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                  <FolderIcon />
                  {renamingFolderId === folder.id ? (
                    <ChatDraftInput
                      className={s.demoFolderRenameInput}
                      draft={renamingFolderName}
                      onClick={(event) => event.stopPropagation()}
                      onBlur={finishFolderRename}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') finishFolderRename();
                        if (event.key === 'Escape') {
                          setRenamingFolderId(null);
                          renamingFolderName.set('');
                        }
                      }}
                      autoFocus
                    />
                  ) : (
                    <span className={s.demoFolderName}>{folder.name}</span>
                  )}
                  <span className={s.demoFolderCount}>{folder.chat_count}</span>
                  <div className={s.demoFolderActions}>
                    <button
                      className={s.kebabBtn}
                      onClick={(event) => toggleFolderMenu(event, folder.id)}
                      title={t('chat.sidebar.folders.actions')}
                    >
                      {menuIcon}
                    </button>
                    <AnimatePresence>
                      {folderMenuId === folder.id && (
                        <PopoverSurface
                          className={s.contextMenu}
                          style={{ top: folderMenuPos.y, left: folderMenuPos.x }}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <button
                            disabled={libraryBusy}
                            className={s.contextMenuItem}
                            onClick={() => startFolderRename(folder.id, folder.name)}
                          >
                            {t('chat.sidebar.folders.rename')}
                          </button>
                          <button
                            disabled={libraryBusy}
                            className={`${s.contextMenuItem} ${s.contextMenuItemDanger}`}
                            onClick={() => deleteSidebarFolder(folder.id)}
                          >
                            {t('chat.sidebar.folders.delete')}
                          </button>
                        </PopoverSurface>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
                <AnimatePresence initial={false}>
                  {expanded && (
                    <FolderChats>
                      {folder.chats.map((chat, index) => renderSidebarChat(chat, index, true))}
                      {folder.chats.length === 0 && folder.chat_count === 0 && (
                        <div className={s.demoEmptyFolder}>
                          {t('chat.sidebar.folders.dropChat')}
                        </div>
                      )}
                      {sectionPaging[`folder:${folder.id}`]?.loading && (
                        <div className={s.emptyChats}><Loader inline>{t('common.loading')}</Loader></div>
                      )}
                      <ChatSectionSentinel
                        disabled={
                          !sectionPaging[`folder:${folder.id}`]?.hasMore ||
                          Boolean(sectionPaging[`folder:${folder.id}`]?.loading)
                        }
                        onVisible={() => void loadChatSection(folder.id)}
                      />
                    </FolderChats>
                  )}
                </AnimatePresence>
              </div>
            </DroppableFolder>
          );
        })}
        <DroppableFolder folderId="unfiled">
          <div className={s.demoUnfiledDropZone}>
            {unfiledDateGroups.map((group) => (
              <React.Fragment key={group.key}>
                <div className={s.chatDateHeading}>
                  <span>
                    {group.month
                      ? group.month.toLocaleDateString(locale, {
                          month: 'long',
                          ...(group.month.getFullYear() !== chatGroupingNow.getFullYear()
                            ? { year: 'numeric' as const }
                            : {}),
                        })
                      : t(`chat.sidebar.dateGroups.${group.key}`)}
                  </span>
                  {dateGroupCounts && <span>{dateGroupCounts[group.key] ?? 0}</span>}
                </div>
                {group.chats.map((chat, index) => renderSidebarChat(chat, index))}
              </React.Fragment>
            ))}
            {unfiledChats.length === 0 && unfiledChatCount === 0 && (
              <div className={s.demoEmptyUnfiled}>{t('chat.sidebar.folders.dropChat')}</div>
            )}
            {sectionPaging.unfiled?.loading && (
              <div className={s.emptyChats}><Loader inline>{t('common.loading')}</Loader></div>
            )}
            <ChatSectionSentinel
              disabled={!sectionPaging.unfiled?.hasMore || Boolean(sectionPaging.unfiled?.loading)}
              onVisible={() => void loadChatSection(null)}
            />
          </div>
        </DroppableFolder>
        {loadingChats && chats.length === 0 && (
          <div className={s.emptyChats}><Loader inline>{t('common.loading')}</Loader></div>
        )}
        {!loadingChats &&
          chatFolders.reduce((total, folder) => total + folder.chat_count, unfiledChatCount) ===
            0 && <div className={s.emptyChats}>{t('chat.sidebar.noChats')}</div>}
      </div>
      <SidebarChatOverlay chats={chats}>
        {draggingChat => (
          <div
            className={`${s.chatItem} ${draggingChat.folder_id !== null ? s.chatItemNested : ''} ${draggingChat.id === viewChatId ? s.chatItemActive : ''} ${s.demoChatDragOverlay}`}
            data-appearance-part="chat-item" data-appearance-active={draggingChat.id === viewChatId || undefined}
          >
            <div className={s.chatItemRow}>
              <div className={s.chatItemTitle} data-appearance-part="chat-title">
                {draggingChat.title || t('chat.sidebar.newChat')}
              </div>
              {getUnread(draggingChat.id) > 0 && (
                <span className={s.unreadBadge} data-appearance-part="chat-unread">{getUnread(draggingChat.id)}</span>
              )}
              <div className={s.chatItemControls} aria-hidden="true">
                <div className={s.kebabBtn} data-appearance-part="chat-action">{menuIcon}</div>
                <div className={s.chatDragHandle} data-appearance-part="chat-action">{dragIcon}</div>
              </div>
            </div>
            <div className={s.chatItemTime} data-appearance-part="chat-time">{formatTime(draggingChat.updated_at || draggingChat.created_at)}</div>
          </div>
        )}
      </SidebarChatOverlay>
    </LibraryDrag>
  );
});
