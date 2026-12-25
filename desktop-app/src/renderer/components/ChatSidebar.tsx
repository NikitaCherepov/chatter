import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useChatDraft, type DesktopChatAtom } from '../lib/desktop-chat-view';
import { ChatDraft, ChatDraftInput } from './ChatDraft';
import { VirtualRowsContext, useVirtualRows } from './VirtualRows';
import { preloadOnIntent } from './LazyView';
import s from '../pages/ChatPage.module.scss';

export function FolderIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 9C4 7.11438 4 6.17157 4.58579 5.58579C5.17157 5 6.11438 5 8 5H8.34315C9.16065 5 9.5694 5 9.93694 5.15224C10.3045 5.30448 10.5935 5.59351 11.1716 6.17157L11.8284 6.82843C12.4065 7.40649 12.6955 7.69552 13.0631 7.84776C13.4306 8 13.8394 8 14.6569 8H16C17.8856 8 18.8284 8 19.4142 8.58579C20 9.17157 20 10.1144 20 12V15C20 16.8856 20 17.8284 19.4142 18.4142C18.8284 19 17.8856 19 16 19H8C6.11438 19 5.17157 19 4.58579 18.4142C4 17.8284 4 16.8856 4 15V9Z"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}

function FolderAddIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M19 14V12C19 10.1144 19 9.17157 18.4142 8.58579C17.8284 8 16.8856 8 15 8H13.6569C12.8394 8 12.4306 8 12.0631 7.84776C11.6955 7.69552 11.4065 7.40649 10.8284 6.82843L10.1716 6.17157C9.59351 5.59351 9.30448 5.30448 8.93694 5.15224C8.5694 5 8.16065 5 7.34315 5H7C5.11438 5 4.17157 5 3.58579 5.58579C3 6.17157 3 7.11438 3 9V15C3 16.8856 3 17.8284 3.58579 18.4142C4.17157 19 5.11438 19 7 19H14"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path d="M16 19H22M19 16V22" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export type ChatSidebarHandle = { expand: () => void };

type Props = {
  ref: Ref<ChatSidebarHandle>;
  width: number;
  scope: string;
  libraryOpen?: boolean;
  onCloseLibrary: () => void;
  shellReturnButton?: ReactNode;
  onNewChat: () => void;
  searchDraft: DesktopChatAtom<string>;
  onSearchChange: (value: string) => void;
  onClearSearch: () => void;
  renderFilters: () => ReactNode;
  onCreateFolder: (name: string) => Promise<boolean>;
  libraryBusy: boolean;
  userName: string;
  onSettings: () => void;
  preloadSettings: () => void;
  notificationsEnabled: boolean;
  approvalButton?: ReactNode;
  onToggleNotifications: () => void;
  onLogout: () => void;
  menu?: ReactNode;
  children: ReactNode;
};

export function ChatSidebar({
  ref, width, scope, libraryOpen, onCloseLibrary, shellReturnButton, approvalButton,
  onNewChat, searchDraft, onSearchChange, onClearSearch, renderFilters, onCreateFolder, libraryBusy,
  userName, onSettings, preloadSettings, notificationsEnabled, onToggleNotifications, onLogout, menu, children,
}: Props) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const [collapsed, setCollapsed] = useState(false);
  const [panel, setPanel] = useState<'filters' | 'folder' | null>(null);
  const folderName = useChatDraft();
  const search = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const viewport = useVirtualRows(scroller, scope, true);
  const drawer = libraryOpen !== undefined;
  const compact = !drawer && collapsed;
  const toggleLabel = t(drawer ? 'common.close' : compact ? 'chat.sidebar.expand' : 'chat.sidebar.collapse');
  const fade = {
    inert: compact,
    animate: { opacity: compact ? 0 : 1 },
    transition: { duration: reduced ? 0 : 0.15 },
  };

  useImperativeHandle(ref, () => ({ expand: () => setCollapsed(false) }), []);
  useLayoutEffect(() => {
    if (libraryOpen) search.current?.focus({ preventScroll: true });
  }, [libraryOpen]);

  return (
    <motion.aside
      id={drawer ? 'chat-library' : undefined}
      data-chat-library={libraryOpen}
      inert={libraryOpen === false}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (searchDraft.read()) {
          event.stopPropagation();
          onClearSearch();
          return;
        }
        if (!libraryOpen) return;
        event.stopPropagation();
        onCloseLibrary();
      }}
      data-chat-list
      className={`${s.sidebar} ${compact ? s.sidebarCollapsed : ''}`}
      data-appearance-part="sidebar" data-effect-target="chats"
      data-effect-expanded={!compact}
      initial={false}
      animate={{ width: compact ? 65 : width }}
      transition={{ duration: reduced ? 0 : 0.2, ease: 'easeInOut' }}
    >
      <div className={s.sidebarInner} style={drawer ? undefined : { width: width - 1 }}>
        {drawer && shellReturnButton && <div className={s.shellNavigation}>{shellReturnButton}</div>}
        <div className={s.sidebarHeader}>
          <button type="button" className={s.burgerBtn} title={toggleLabel} aria-label={toggleLabel}
            aria-expanded={drawer ? undefined : !compact}
            onClick={() => drawer ? onCloseLibrary() : setCollapsed(value => !value)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d={drawer ? 'm6 6 12 12M18 6 6 18' : 'M3 6h18M3 12h18M3 18h18'} />
            </svg>
          </button>
          <motion.div className={s.sidebarTitleGroup} {...fade}>
            <span className={s.sidebarTitle} data-appearance-part="sidebar-title">{t('chat.sidebar.chats')}</span>
            <button
              data-chat-search
              className={`${s.sidebarActionBtn} ${panel === 'filters' ? s.sidebarActionBtnActive : ''}`}
              onClick={() => setPanel(panel === 'filters' ? null : 'filters')}
              title={t('chat.sidebar.filters.title')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 5h16l-6.2 7.1v5.1l-3.6 1.8v-6.9L4 5z" />
              </svg>
            </button>
          </motion.div>
          <motion.div className={s.sidebarHeaderActions} {...fade}>
            <button
              className={`${s.newChatBtn} ${panel === 'folder' ? s.newChatBtnActive : ''}`}
              onClick={() => {
                if (panel !== 'folder') folderName.set(t('chat.sidebar.folders.new'));
                setPanel(panel === 'folder' ? null : 'folder');
              }}
              title={t('chat.sidebar.folders.new')}
            >
              <FolderAddIcon />
            </button>
          </motion.div>
        </div>

        <button type="button" className={s.sidebarNewChat} data-appearance-part="new-chat" data-effect-target="chats.new" onClick={onNewChat} title={t('chat.sidebar.newChat')}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="7" y1="1" x2="7" y2="13" />
            <line x1="1" y1="7" x2="13" y2="7" />
          </svg>
          <span>{t('chat.sidebar.newChat')}</span>
        </button>

        <motion.div data-chat-search className={s.searchContainer} {...fade}>
          <svg className={s.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <ChatDraft draft={searchDraft}>{query => <>
            <input
              ref={search}
              className={s.searchInput}
              data-appearance-part="chat-search" data-effect-target="chats.search"
              type="text"
              placeholder={t('chat.sidebar.searchPlaceholder')}
              value={query}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {query && (
              <button className={s.searchClearBtn} aria-label={t('common.clear')} onClick={onClearSearch}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </>}</ChatDraft>
        </motion.div>

        <AnimatePresence initial={false}>
          {panel === 'filters' && !compact && (
            <motion.div key="filters" data-chat-search className={s.demoFilterPanel}
              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : 0.16 }}>
              {renderFilters()}
            </motion.div>
          )}
          {panel === 'folder' && !compact && (
            <motion.div key="folder" className={s.demoFolderCreator}
              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : 0.16 }}>
              <FolderIcon />
              <ChatDraftInput draft={folderName} autoFocus />
              <button
                title={t('chat.sidebar.folders.create')}
                disabled={libraryBusy}
                onClick={async () => {
                  if (await onCreateFolder(folderName.read())) setPanel(current => current === 'folder' ? null : current);
                }}
              >
                ✓
              </button>
              <button title={t('chat.sidebar.folders.cancel')} onClick={() => setPanel(null)}>×</button>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div ref={scroller} data-chat-search data-effect-clip className={s.sidebarContentBody} {...fade}>
          <VirtualRowsContext.Provider value={viewport}>{children}</VirtualRowsContext.Provider>
        </motion.div>

        {/* Keep the menu outside panels that clip fixed descendants (e.g. backdrop-filter). */}
        {createPortal(<AnimatePresence>{!compact && libraryOpen !== false && menu}</AnimatePresence>, document.body)}

        {compact && approvalButton}
        <div className={s.sidebarFooter}>
          <button type="button" className={s.userInfo} data-appearance-part="settings-button" data-effect-target="settings" {...preloadOnIntent(preloadSettings)} onClick={onSettings} title={t('settings.title')} aria-label={t('settings.title')}>
            <span className={s.avatar}>
              {(userName || 'U')[0].toUpperCase()}
            </span>
            <motion.span className={s.userName} animate={fade.animate} transition={fade.transition}>
              {userName || t('common.user')}
            </motion.span>
            <motion.svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--text-muted)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              animate={{ opacity: compact ? 0 : 0.6 }}
              transition={fade.transition}
              className={s.gearIcon}
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </motion.svg>
          </button>
          <motion.div className={s.footerBtns} {...fade}>
            {!compact && approvalButton}
            <button
              className={s.iconBtn}
              onClick={onToggleNotifications}
              title={t(notificationsEnabled ? 'chat.sidebar.notificationsOn' : 'chat.sidebar.notificationsOff')}
              aria-pressed={notificationsEnabled}
            >
              {notificationsEnabled ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  <path d="M18.63 18H3c0-2 3-2 3-9a6 6 0 0 1 .38-2.1" />
                  <path d="M9.18 3.28A6 6 0 0 1 18 8c0 2.43.36 4.02.86 5.1" />
                  <path d="m2 2 20 20" />
                </svg>
              )}
            </button>
            <button className={s.iconBtn} onClick={onLogout} title={t('chat.sidebar.logout')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </button>
          </motion.div>
        </div>
      </div>
    </motion.aside>
  );
}
