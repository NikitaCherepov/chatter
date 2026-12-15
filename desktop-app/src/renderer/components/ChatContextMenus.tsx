import { useChatWindow } from '../lib/chat-window-context';
import { useState, useCallback, useEffect, type MouseEvent, type CSSProperties } from 'react';
import { useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { ChatFolder, ChatInfo } from '../lib/api';
import { PopoverSurface } from './PopoverSurface';
import { FolderIcon } from './ChatSidebar';
import { AnimatedCollapse } from './AnimatedDisclosure';
import s from '../pages/ChatPage.module.scss';

type Anchor = { id: number; x: number; y: number };
type Menu = Anchor & { kind: 'chat' | 'message' };
type Action = (id: number) => void;

export function useChatContextMenus(chatId: number | null) {
  const { document } = useChatWindow();
  const [menu, setMenu] = useState<Menu | null>(null);
  const closeChatMenu = useCallback(() => setMenu(current => current?.kind === 'chat' ? null : current), []);
  const closeMsgMenu = useCallback(() => setMenu(current => current?.kind === 'message' ? null : current), []);

  useEffect(() => { setMenu(null); }, [chatId]);
  useEffect(() => {
    if (!menu) return;
    const dismiss = () => setMenu(null);
    document.addEventListener('click', dismiss);
    return () => document.removeEventListener('click', dismiss);
  }, [menu]);

  const handleKebabClick = useCallback((event: MouseEvent<HTMLElement>, id: number) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ kind: 'chat', id, x: rect.right, y: rect.bottom });
  }, []);

  const handleMsgKebabClick = useCallback((event: MouseEvent, id: number) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ kind: 'message', id, x: rect.right + 4, y: rect.top });
  }, []);

  return {
    chatAnchor: menu?.kind === 'chat' ? menu : null,
    messageAnchor: menu?.kind === 'message' ? menu : null,
    handleKebabClick, handleMsgKebabClick, closeChatMenu, closeMsgMenu,
  };
}

type ChatMenuProps = {
  anchor: Anchor;
  chat?: ChatInfo;
  folders: ChatFolder[];
  busy: boolean;
  onRename: Action;
  onSplit?: Action;
  onExport: Action;
  onMove: (chatId: number, folderId: number | null) => void;
  onToggleHidden: Action;
  onLeave: Action;
  onDelete: Action;
};

export function ChatActionsMenu({
  anchor, chat, folders, busy, onRename, onExport, onMove, onToggleHidden, onLeave, onDelete, onSplit,
}: ChatMenuProps) {
  const { t } = useTranslation();
  const [moveOpen, setMoveOpen] = useState(false);
  return (
    <PopoverSurface
      className={`${s.contextMenu} ${s.chatActionsMenu}`}
      style={{ '--menu-x': `${anchor.x}px`, '--menu-y': `${anchor.y}px` } as CSSProperties}
      onClick={(e) => e.stopPropagation()}
    >
      <button disabled={busy} className={s.contextMenuItem} onClick={() => onRename(anchor.id)}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
        </svg>
        {t('chat.sidebar.rename')}
      </button>
      {onSplit && <button className={s.contextMenuItem} onClick={() => onSplit(anchor.id)}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" />
        </svg>
        {t('chatWindows.beside')}
      </button>}
      <button disabled={busy} className={s.contextMenuItem} onClick={() => onExport(anchor.id)}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        {t('chat.sidebar.downloadDocx')}
      </button>
      <div className={s.demoMoveMenuGroup}>
        <button
          disabled={busy}
          className={s.contextMenuItem}
          aria-expanded={moveOpen}
          onClick={() => setMoveOpen((value) => !value)}
        >
          <FolderIcon size={14} />
          <span>{t('chat.sidebar.folders.moveTo')}</span>
          <svg className={`${s.demoMoveMenuChevron} ${moveOpen ? s.demoMoveMenuChevronOpen : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
        <AnimatedCollapse open={moveOpen}>
          <div className={s.demoMoveMenuOptions}>
            {folders.map((folder) => (
              <button
                disabled={busy}
                key={folder.id}
                title={folder.name}
                className={chat?.folder_id === folder.id ? s.demoMoveMenuOptionActive : ''}
                onClick={() => void onMove(anchor.id, folder.id)}
              >
                <span>{folder.name}</span>
                {chat?.folder_id === folder.id && <span>✓</span>}
              </button>
            ))}
            <button
              disabled={busy}
              className={chat?.folder_id == null ? s.demoMoveMenuOptionActive : ''}
              onClick={() => void onMove(anchor.id, null)}
            >
              <span>{t('chat.sidebar.folders.unfiled')}</span>
              {chat?.folder_id == null && <span>✓</span>}
            </button>
          </div>
        </AnimatedCollapse>
      </div>
      <button disabled={busy} className={s.contextMenuItem} onClick={() => onToggleHidden(anchor.id)}>
        {chat?.bot_hidden ? (
          <>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            {t('chat.sidebar.showInBot')}
          </>
        ) : (
          <>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
            {t('chat.sidebar.hideFromBot')}
          </>
        )}
      </button>
      {chat?.is_owner === false ? (
        <button disabled={busy} className={`${s.contextMenuItem} ${s.contextMenuItemDanger}`} onClick={() => void onLeave(anchor.id)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <path d="M21 12H9" />
          </svg>
          {t('chat.room.leaveRoom')}
        </button>
      ) : (
        <button disabled={busy} className={`${s.contextMenuItem} ${s.contextMenuItemDanger}`} onClick={() => onDelete(anchor.id)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          </svg>
          {t('common.delete')}
        </button>
      )}
    </PopoverSurface>
  );
}

type MessageMenuProps = {
  anchor: Anchor;
  telegramLinked: boolean;
  canFork: boolean;
  forking: boolean;
  canEdit: boolean;
  hasQuestionnaireResponse: boolean;
  onCopy: Action;
  onDownload: Action;
  onSendToTelegram: Action;
  onFork: Action;
  onEdit: Action;
  onDelete: Action;
  onClose: () => void;
};

export function MessageActionsMenu({
  anchor, telegramLinked, canFork, forking, canEdit, hasQuestionnaireResponse,
  onCopy, onDownload, onSendToTelegram, onFork, onEdit, onDelete, onClose,
}: MessageMenuProps) {
  const { t } = useTranslation();
  const present = useIsPresent();
  const [hovered, setHovered] = useState(false);
  useEffect(() => {
    if (!present || hovered) return;
    const timer = window.setTimeout(onClose, 1000);
    return () => window.clearTimeout(timer);
  }, [present, anchor, hovered, onClose]);

  return (
    <PopoverSurface
      className={s.contextMenu}
      style={{ top: anchor.y, left: anchor.x }}
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button className={s.contextMenuItem} onClick={() => onCopy(anchor.id)}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        {t('common.copy')}
      </button>
      <button className={s.contextMenuItem} onClick={() => onDownload(anchor.id)}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        {t('chat.sidebar.downloadDocx')}
      </button>
      {telegramLinked && (
        <button className={s.contextMenuItem} onClick={() => onSendToTelegram(anchor.id)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="22" y1="2" x2="11" y2="13" />
            <polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
          {t('chat.message.sendTelegram')}
        </button>
      )}
      {canFork && (
        <button className={s.contextMenuItem} onClick={() => onFork(anchor.id)} disabled={forking} title={t('chat.message.branchTitle')}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="6" cy="6" r="2" />
            <circle cx="6" cy="18" r="2" />
            <circle cx="18" cy="6" r="2" />
            <path d="M6 8v8" />
            <path d="M18 8c0 4-4 4-6 6" />
          </svg>
          {t('chat.message.createBranch')}
        </button>
      )}
      {canEdit && !hasQuestionnaireResponse && (
        <button className={s.contextMenuItem} onClick={() => onEdit(anchor.id)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
          </svg>
          {t('common.edit')}
        </button>
      )}
      {canEdit && (
        <button className={`${s.contextMenuItem} ${s.contextMenuItemDanger}`} onClick={() => onDelete(anchor.id)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          </svg>
          {t('common.delete')}
        </button>
      )}
    </PopoverSurface>
  );
}
