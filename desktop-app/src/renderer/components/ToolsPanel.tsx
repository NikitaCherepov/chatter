import { TOOL_CATALOG, toolKind, type ToolKind } from '../../main/tool-surfaces-types';
import { useCallback, useContext, useEffect, useLayoutEffect, useState, useMemo, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { WindowChoices, WindowChoiceButton, WindowGrip } from './ChatWindowPicker';
import { PaneSlot } from './PaneSlot';
import { useTranslation } from 'react-i18next';
import { PopoverSurface } from './PopoverSurface';
import { Icon } from './Icon';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { toast } from 'sonner';
import { DndContext } from '@dnd-kit/core';
import {
  subscribeToolsPanel,
  getToolsPanelState,
  setToolsPanelState,
  openToolInLastLayout, detachTool,
  closeTool,
  getToolNav,
  getToolLayout,
  setToolLayout,
  readToolsPanel,
  readSidebarTool,
  subscribeToolInstances,
  toolInstancesVersion,
  type ToolId,
  type LayoutMode,
} from '../lib/tools';
import { ToolContent, toolIntent } from './ToolContent';
import { FloatingWidget } from './FloatingWidget';
import { Tooltip } from './Tooltip';
import { WorkspacePin } from './ChatWorkspaceTabs';
import { MAX_TOOL_FAVORITES } from '../lib/chat-workspace';
import nav from './ChatWorkspaceNav.module.scss';
import s from './ToolsPanel.module.scss';

type ToolEntry = { id: ToolKind; title: string; description: string; icon: string };
const buildTools = (t: (key: string) => string): ToolEntry[] =>
  TOOL_CATALOG.map(tool => ({ ...tool, title: t(tool.title), description: t(tool.description) }));

// Only an explicit dock or a drop fills a workspace slot. A plain click stays in the panel.
function useToolLauncher(activeChatId?: number | null) {
  const workspace = useContext(WindowChoices);
  function launch(tool: ToolEntry) {
    if (workspace?.openIds.includes(tool.id)) setToolsPanelState({ isOpen: false });
    openToolInLastLayout(tool.id, { title: tool.title, activeChatId });
  }
  return { workspace, launch };
}

// ── Component ────────────────────────────────────────────────────────────

type Props = {
  hosts?: Map<ToolKind, HTMLElement>;
  plan: string;
  isAdmin: number;
  placement?: 'rail' | 'header' | 'toolbar';
  side?: 'left' | 'right';
  activeChatId?: number | null;
  onImageClick?: (src: string, messageId?: number, url?: string) => void;
  onChatSelect?: (chatId: number) => void;
};

const CONTENT_LIMITS: Record<string, number> = {
  free: 400,
  standart: 800,
  pro: 3000,
};


const readToolsOpen = () => getToolsPanelState().isOpen;

export function ToolsHeaderButton({ className, onOpen }: { className: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const open = useSyncExternalStore(subscribeToolsPanel, readToolsOpen);
  const label = t(open ? 'tools.panel.collapse' : 'tools.panel.tools');
  return (
    <button type="button" className={className} data-appearance-part="tools-button" data-effect-target="tools" aria-expanded={open} aria-controls="chat-tools-panel"
      title={label} aria-label={label} onClick={() => {
        if (!open) onOpen();
        setToolsPanelState({ isOpen: !open });
      }}>
      <Icon name="tools" />
    </button>
  );
}

export function ToolsToolbar({ favorites, onFavorite, activeChatId, onOpen }: {
  favorites: readonly string[];
  onFavorite: (id: string, favorite: boolean) => void;
  activeChatId: number | null;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const activeTool = useSyncExternalStore(subscribeToolsPanel, readSidebarTool);
  const [menuOpen, setMenuOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const tools = useMemo(() => buildTools(t), [t]);
  const { workspace, launch } = useToolLauncher(activeChatId);
  useEffect(() => { setMenuOpen(false); }, [workspace?.openIds]);
  const pinned = favorites.flatMap(id => tools.filter(tool => tool.id === id));

  useEffect(() => {
    if (!menuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menuOpen]);

  const open = (tool: ToolEntry) => {
    if (menuOpen) {
      setMenuOpen(false);
      trigger.current?.focus();
    }
    if (activeTool === tool.id) {
      setToolsPanelState({ isOpen: false });
      return;
    }
    onOpen();
    launch(tool);
  };

  return (
    <nav className={nav.tools} aria-label={t('tools.panel.tools')} ref={root}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !menuOpen || root.current?.querySelector('[data-dragging="true"]')) return;
        event.stopPropagation();
        setMenuOpen(false);
        trigger.current?.focus();
      }}>
      {pinned.map(tool => (
        <Tooltip key={tool.id} content={tool.title} side="bottom">
          <WindowChoiceButton choice={tool.id} label={tool.title} icon={tool.icon} className={`${nav.action} ${nav.toolFavorite}`}
            data-appearance-part="tool-button" data-effect-target={`tools.${tool.id}`}
            aria-label={tool.title} aria-pressed={activeTool === tool.id} {...(getToolLayout(tool.id).mode !== 'external' && toolIntent(tool.id))} onClick={() => open(tool)}>
            <Icon name={tool.icon} />
          </WindowChoiceButton>
        </Tooltip>
      ))}
      <button type="button" ref={trigger} className={nav.action}
        data-appearance-part="tools-button" data-effect-target="tools" aria-expanded={menuOpen} aria-label={t('chatWorkspace.allToolsLabel')} aria-controls="workspace-tool-menu" onClick={() => setMenuOpen(!menuOpen)}>
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
        </svg>
        {t('chatWorkspace.allTools')}
      </button>
      <AnimatePresence>{menuOpen && (
        <PopoverSurface id="workspace-tool-menu" className={`${nav.toolMenu} ${s.dragMenu}`}>
          {tools.map(tool => {
            const favorite = favorites.includes(tool.id);
            const full = !favorite && pinned.length >= MAX_TOOL_FAVORITES;
            const pinLabel = t(full ? 'chatWorkspace.toolsLimit' : favorite ? 'chatWorkspace.unpin' : 'chatWorkspace.pin', { count: MAX_TOOL_FAVORITES });
            return (
              <div className={nav.toolMenuRow} key={tool.id}>
                <WindowChoiceButton choice={tool.id} label={tool.title} icon={tool.icon} className={nav.action}
                  data-appearance-part="tool-button" data-effect-target={`tools.${tool.id}`} aria-pressed={activeTool === tool.id}
                  {...(getToolLayout(tool.id).mode !== 'external' && toolIntent(tool.id))} onClick={() => open(tool)}>
                  <Icon name={tool.icon} />{tool.title}
                </WindowChoiceButton>
                <button type="button" className={nav.iconButton} disabled={full}
                  aria-pressed={favorite} title={pinLabel}
                  aria-label={t(favorite ? 'chatWorkspace.unpinChat' : 'chatWorkspace.pinChat', { title: tool.title })}
                  onClick={() => onFavorite(tool.id, !favorite)}>
                  <WorkspacePin filled={favorite} />
                </button>
              </div>
            );
          })}
        </PopoverSurface>
      )}</AnimatePresence>
    </nav>
  );
}

export function ToolsPanel({ hosts, plan, isAdmin, placement = 'rail', side = 'right', activeChatId, onImageClick, onChatSelect }: Props) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const toolOffset = reduceMotion ? 0 : side === 'right' ? 12 : -12;
  const panelRef = useRef<HTMLElement>(null);
  const toolTransition = (offset: number) => ({
    // The content slides independently after the panel has finished resizing.
    onAnimationStart: () => panelRef.current?.setAttribute('data-settling', 'true'),
    onAnimationComplete: () => panelRef.current?.removeAttribute('data-settling'),
    initial: { x: offset, opacity: 0 },
    animate: { x: 0, opacity: 1 },
    exit: { x: offset, opacity: 0, transition: { duration: reduceMotion ? 0 : .08 } },
    transition: { duration: reduceMotion ? 0 : .15, ease: 'easeOut' as const },
  });
  const { isOpen, openTools } = useSyncExternalStore(subscribeToolsPanel, readToolsPanel);
  const version = useSyncExternalStore(subscribeToolInstances, toolInstancesVersion);
  const { workspace, launch } = useToolLauncher(activeChatId);
  const expandTool = workspace?.expandTool;
  // Desktop actions can also request fullscreen through the existing tool API.
  useLayoutEffect(() => {
    if (!expandTool) return;
    const id = openTools.find(key => getToolLayout(key).mode === 'fullscreen');
    if (toolKind(id)) expandTool(id);
  }, [expandTool, openTools, version]);
  const [narrowWindow, setNarrowWindow] = useState(() => window.matchMedia('(max-width: 1100px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1100px)');
    const update = () => setNarrowWindow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => window.electronAPI.onToolWindowClosed(({ toolId }) => {
    if (getToolLayout(toolId).mode !== 'external') return;
    setToolLayout(toolId, { mode: 'sidebar' });
    const state = getToolsPanelState();
    if (state.openTools.includes(toolId)) setToolsPanelState({ isOpen: true });
  }), []);

  useEffect(() => {
    for (const toolId of openTools) {
      if (getToolLayout(toolId).mode === 'external') {
        void window.electronAPI.updateToolWindowContext({ toolId, activeChatId }).catch(() => {});
      }
    }
  }, [activeChatId, openTools, version]);

  const contentMax = isAdmin === 1 ? 3000 : (CONTENT_LIMITS[plan] || 400);
  const tools = useMemo(() => buildTools(t), [t]);

  // Find the first tool in sidebar mode (it occupies the sidebar slot)
  const sidebarToolId = openTools.find(id => getToolLayout(id).mode === 'sidebar') ?? null;
  const sidebarTool = tools.find(t => t.id === sidebarToolId);

  const compactMenu = narrowWindow && !sidebarToolId;
  // Only the menu becomes an icon rail; active tools keep their full interface.
  const hidden = !isOpen && placement !== 'rail';
  useLayoutEffect(() => {
    if (panelRef.current) panelRef.current.inert = hidden;
  }, [hidden]);

  const wide = ['browser', 'youtube-music', 'json-extractor', 'newspapers', 'transcription'].includes(sidebarToolId ?? '');
  const contentWidth = compactMenu ? 65 : wide ? 420 : sidebarToolId && workspace ? 286 : 260;
  const panelWidth = isOpen ? contentWidth : hidden ? 0 : 65;

  const handleToggle = () => {
    setToolsPanelState({ isOpen: !isOpen });
  };

  const handleBack = () => {
    if (sidebarToolId) {
      const toolBack = getToolNav(sidebarToolId);
      if (toolBack) {
        toolBack();
        return;
      }
    }
    // No internal nav — close the sidebar tool
    if (sidebarToolId) {
      closeTool(sidebarToolId);
    }
  };

  const handleLayoutChange = useCallback((toolId: ToolId, mode: LayoutMode, point?: { x: number; y: number }) => {
    if (mode === 'fullscreen' && expandTool && toolKind(toolId)) {
      expandTool(toolId);
      return;
    }
    if (mode === 'external') {
      const title = tools.find(tool => tool.id === toolId)?.title || toolId;
      void detachTool(toolId, title, activeChatId ?? null, point).catch(error => toast.error(error?.message || 'Could not open tool window'));
      return;
    }
    setToolLayout(toolId, { mode });
    if (mode === 'fullscreen' || mode === 'floating') {
      // Collapse sidebar when going out of sidebar mode
      setToolsPanelState({ isOpen: false });
    } else {
      setToolsPanelState({ isOpen: true });
    }
  }, [activeChatId, tools, expandTool]);

  const content = (id: ToolId) => (
    <ToolContent toolId={id} contentMax={contentMax} activeChatId={getToolLayout(id).mode === 'workspace'
      ? getToolLayout(id).chatId ?? activeChatId : activeChatId} onImageClick={onImageClick} onChatSelect={onChatSelect} />
  );
  const slot = (id: ToolId) => hosts && toolKind(id) ? <PaneSlot host={hosts.get(id)!} /> : content(id);
  const floatingTools = openTools.filter(id => {
    const { mode } = getToolLayout(id);
    return mode === 'floating' || (!workspace && mode === 'fullscreen');
  });
  const overlays = floatingTools.map(toolId => {
    const layout = getToolLayout(toolId);
    return <FloatingWidget key={toolId} toolId={toolId} layoutMode={layout.mode} floatingPos={layout.floatingPos}
      onDock={workspace && toolKind(toolId) ? () => workspace.dockTool(toolId) : undefined}
      onLayoutChange={(mode, point) => handleLayoutChange(toolId, mode, point)}
      onClose={() => closeTool(toolId)} title={tools.find(tool => tool.id === toolId)?.title || ''}>
      {slot(toolId)}
    </FloatingWidget>;
  });

  return (
    <>
      {/* Sidebar (always rendered) */}
      <motion.aside
        id="chat-tools-panel"
        data-appearance-part="tools-panel" data-effect-target="tools"
        data-tools-panel-open={isOpen}
        data-tools-panel-side={side}
        data-tools-panel-overlay={placement !== 'rail' || undefined}
        ref={panelRef}
        initial={false}
        className={`${s.panel} ${compactMenu ? s.panelCompact : ''} ${!isOpen ? s.panelCollapsed : ''} ${side === 'left' ? s.panelLeft : ''} ${hidden ? s.panelHidden : ''}`}
        animate={{ width: panelWidth }}
        transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeInOut' }}
      >
        {/* Header */}
        <div className={s.panelHeader}>
          <div className={s.headerLeft}>
            <motion.div
              className={s.backWrap}
              animate={{ width: isOpen && sidebarToolId ? 28 : 0, marginRight: isOpen && sidebarToolId ? 8 : 0, opacity: isOpen && sidebarToolId ? 1 : 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.15 }}
              style={{ pointerEvents: isOpen && sidebarToolId ? 'auto' : 'none' }}
            >
              <button className={s.backBtn} onClick={handleBack} title={t('common.back')}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>
            </motion.div>
            {isOpen && sidebarTool && workspace
              ? <WindowChoiceButton choice={sidebarTool.id} label={sidebarTool.title} icon={sidebarTool.icon}
                  detach={point => handleLayoutChange(sidebarTool.id, 'external', point)}
                  title={t('chatWindows.move')} className={s.dragTitle}>
                  <WindowGrip /><span>{sidebarTool.title}</span>
                </WindowChoiceButton>
              : <span className={s.panelTitle}>{sidebarTool?.title ?? t('tools.panel.tools')}</span>}
            {isOpen && sidebarTool && (
              <div className={s.layoutBtns}>
                {workspace && <button className={s.layoutBtn} onClick={() => workspace.dockTool(sidebarTool.id)} title={t('chatWindows.dockTool')}>
                  <Icon name="split" size={15} />
                </button>}
                {(['floating', 'fullscreen', 'external'] as const).map(mode =>
                  <button key={mode} className={s.layoutBtn} onClick={() => handleLayoutChange(sidebarTool.id, mode)}
                    title={t(mode === 'external' ? 'widget.external' : 'tools.panel.' + mode)}>
                    <Icon name={mode === 'fullscreen' ? 'expand' : mode} size={15} />
                  </button>)}
              </div>
            )}
          </div>

          <button className={s.toolsIconBtn} data-appearance-part="tools-button" data-effect-target="tools" onClick={handleToggle} aria-expanded={isOpen} aria-label={isOpen ? t('tools.panel.collapse') : t('tools.panel.tools')} title={isOpen ? t('tools.panel.collapse') : t('tools.panel.tools')}>
            <Icon name="tools" />
          </button>
        </div>

        <AnimatePresence initial={false}>
          {!isOpen && placement === 'rail' && (
          <motion.nav
            key="collapsed-tool-rail"
            className={s.toolRail}
            data-effect-clip data-effect-rail
            aria-label={t('tools.panel.tools')}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: reduceMotion ? 0 : 0.14, delay: reduceMotion ? 0 : 0.1 } }}
            exit={{ opacity: 0, transition: { duration: reduceMotion ? 0 : 0.08 } }}
          >
            {tools.map((tool) => (
              <WindowChoiceButton choice={tool.id} label={tool.title} icon={tool.icon}
                key={tool.id}
                type="button"
                className={s.railButton}
                data-appearance-part="tool-button" data-effect-target={`tools.${tool.id}`}
                data-appearance-active={workspace?.openIds.includes(tool.id) || undefined}
                aria-current={workspace?.openIds.includes(tool.id) ? 'true' : undefined}
                {...toolIntent(tool.id)} onClick={() => launch(tool)}
                title={tool.title}
                aria-label={tool.title}
              >
                <Icon name={tool.icon} />
              </WindowChoiceButton>
            ))}
          </motion.nav>
          )}
        </AnimatePresence>

        {/* Body — keep mounted so collapsing preserves the tool's state. */}
        <motion.div
          className={s.panelBody}
          initial={false}
          animate={isOpen ? { opacity: 1, visibility: 'visible' } : { opacity: 0, transitionEnd: { visibility: 'hidden' } }}
          transition={{ duration: reduceMotion ? 0 : 0.12, delay: isOpen && !reduceMotion ? 0.08 : 0 }}
          aria-hidden={!isOpen} data-effect-layout
          style={{
            pointerEvents: isOpen ? 'auto' : 'none',
            width: contentWidth,
          }}
        >
          <AnimatePresence mode="wait">
            {sidebarToolId && sidebarTool ? (
              <motion.div
                key={sidebarToolId}
                className={s.toolContent} data-appearance-part={isOpen ? 'tool-content' : undefined} data-effect-target={`tools.${sidebarToolId}`}
                {...toolTransition(toolOffset)}
              >
                {slot(sidebarToolId)}
              </motion.div>
            ) : (
              <motion.div
                key="tool-list"
                className={s.toolList}
                data-effect-clip
                {...toolTransition(-toolOffset)}
              >
                {tools.map((tool) => (
                  <WindowChoiceButton choice={tool.id} label={tool.title} icon={tool.icon}
                    key={tool.id}
                    className={s.toolItem} aria-current={workspace?.openIds.includes(tool.id) || undefined}
                    data-appearance-part={isOpen ? 'tool-button' : undefined} data-effect-target={`tools.${tool.id}`}
                    data-appearance-active={workspace?.openIds.includes(tool.id) || undefined}
                    {...toolIntent(tool.id)} onClick={() => launch(tool)}
                    title={tool.title}
                    aria-label={tool.title}
                  >
                    <div className={s.toolIcon}><Icon name={tool.icon} /></div>
                    <div className={s.toolInfo}>
                      <div className={s.toolItemTitle}>{tool.title}</div>
                      <div className={s.toolItemDesc}>{tool.description}</div>
                    </div>
                    <Icon name={workspace?.openIds.includes(tool.id) ? 'check' : 'next'} size={15} />
                  </WindowChoiceButton>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </motion.aside>

      {workspace ? overlays : <DndContext>{overlays}</DndContext>}
      {hosts && openTools.map(id => {
        if (!toolKind(id)) return null;
        const mode = getToolLayout(id).mode;
        if (mode === 'theme' || mode === 'external' || (mode === 'sidebar' && id !== sidebarToolId)) return null;
        return createPortal(content(id), hosts.get(id)!, id);
      })}
    </>
  );
}
