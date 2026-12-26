import { createContext, useContext, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { DragOverlay, useDndMonitor, useDraggable } from '@dnd-kit/core';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { TOOL_CATALOG, toolKind, type ToolKind } from '../../main/tool-surfaces-types';
import type { PaneWidget } from './WidgetPane';
import type { ChatInfo } from '../lib/api';
import { recentChats } from '../lib/chat-list-order';
import { MAX_PANES, activityIds, terminalIds, isTerminal, isWidgetPane, type WidgetPaneId, type Edge, type PaneId, type Placement, type WindowChoice } from '../lib/chat-windows';
import { useChatSearch } from '../lib/use-chat-search';
import { Icon } from './Icon';
import { Loader } from './Loader';
import { PopoverSurface } from './PopoverSurface';
import s from './ChatWindowPicker.module.scss';

export type WidgetDropPoint = { x: number; y: number; offset?: { x: number; y: number } };

type Choices = {
  chats: readonly ChatInfo[];
  mainId: number | null;
  openIds: PaneId[];
  widgets: Map<WidgetPaneId, PaneWidget>;
  releaseWidget: (id: WidgetPaneId, patch?: object, dropPoint?: WidgetDropPoint) => void;
  creatingPane: boolean;
  detached: PaneId[];
  detach: (id: PaneId, title: string, point?: { x: number; y: number }) => void;
  external: (id: PaneId) => { child: Window; title: string; dock: () => void } | undefined;
  addWindow: (choice: WindowChoice, placement: Placement) => void;
  dockTool: (id: ToolKind | WidgetPaneId) => void;
  expandTool: (id: ToolKind) => void;
};

export const WindowChoices = createContext<Choices | null>(null);

export function WindowMenuButton({ source }: { source: PaneId }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const label = t('chatWindows.beside');
  useLayoutEffect(() => {
    if (!open) return;
    const menu = popup.current!, button = trigger.current!;
    const anchor = button.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(anchor.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    const below = window.innerHeight - anchor.bottom - 14;
    const above = anchor.top - 14;
    const flip = menu.offsetHeight > below && above > below;
    // Keep the search field stationary as results change, even above a lower pane.
    const height = flip ? Math.min(above, menu.offsetHeight) : below;
    menu.style.top = (flip ? anchor.top - 6 - height : anchor.bottom + 6) + 'px';
    menu.style.setProperty('--picker-height', height - 2 + 'px');
    menu.style.transformOrigin = flip ? 'bottom left' : 'top left';
    menu.style.setProperty('--menu-offset', flip ? '3px' : '-3px');
    const focusTarget = menu.querySelector('input') ?? menu;
    focusTarget.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!event.composedPath().includes(menu) && !event.composedPath().includes(button)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return <>
    <button type="button" ref={trigger} title={label} aria-label={label} aria-expanded={open}
      aria-haspopup="dialog" aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <Icon name="split" size={16} />
    </button>
    {createPortal(<AnimatePresence>{open && <PopoverSurface ref={popup} id={id} role="dialog" tabIndex={-1}
      className={s.popup} aria-label={label} onKeyDown={event => {
        if (event.key === 'Escape' && !event.currentTarget.querySelector('[data-dragging="true"]')) {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }
      }}>
      <WindowPicker source={source} dismiss={() => setOpen(false)} />
    </PopoverSurface>}</AnimatePresence>, document.body)}
  </>;
}

const edges = ['left', 'right', 'top', 'bottom'] as const;

export function WindowPicker({ source, onCollapse, dismiss }: {
  source: PaneId; onCollapse?: () => void; dismiss?: () => void;
}) {
  const { t } = useTranslation();
  const { chats, mainId, openIds, detached, widgets, addWindow, creatingPane } = useContext(WindowChoices)!;
  const [side, setSide] = useState<Edge>('right');
  const [section, setSection] = useState<'tools' | 'widgets'>();
  const vacant = openIds.includes('empty');
  const home = !dismiss && source === 'main' && !mainId;
  const full = !home && !vacant && openIds.length >= MAX_PANES;
  const search = useChatSearch();
  const query = useSyncExternalStore(search.searchDraft.subscribe, search.searchDraft.read).trim().toLowerCase();
  const excluded = useMemo(() => new Set([mainId, ...openIds, ...detached].filter(id => typeof id === 'number')), [mainId, openIds, detached]);
  const recent = useMemo(() => recentChats(chats, excluded), [chats, excluded]);
  const matching = query ? recent.filter(chat => chat.title.toLowerCase().includes(query)).slice(0, 20) : recent.slice(0, 4);
  const matches = new Map(matching.map(chat => [chat.id, chat.title]));
  for (const hit of search.results) {
    if (!excluded.has(hit.chat_id) && !matches.has(hit.chat_id)) matches.set(hit.chat_id, hit.chat_title);
  }
  const activity = activityIds.find(id => !openIds.includes(id) && !detached.includes(id));
  const terminal = terminalIds.find(id => !openIds.includes(id) && !detached.includes(id));
  const tools = TOOL_CATALOG.filter(tool => !openIds.includes(tool.id) &&
    (!query || t(tool.title).toLowerCase().includes(query)));
  const available = [...widgets].filter(([id, { instance }]) => !openIds.includes(id) && !instance.collapsed &&
    (!query || instance.name.toLowerCase().includes(query)));
  const browse = query ? undefined : section;
  const choices = [
    { id: 'new' as const, icon: 'plus', title: t('chat.sidebar.newChat'), hint: undefined },
    ...(activity ? [{ id: activity, icon: 'activity', title: t('workLog.title'), hint: t('activityPane.description') }] : []),
    ...(terminal ? [{ id: terminal, icon: 'terminal', title: t('terminal.title'), hint: t('terminal.description') }] : []),
  ].filter(item => item.title.toLowerCase().includes(query));

  const choose = (choice: WindowChoice) => {
    dismiss?.();
    if (home && (toolKind(choice) || isTerminal(choice) || isWidgetPane(choice))) return addWindow(choice, { target: 'main', edge: 'fill' });
    addWindow(choice, vacant ? { target: 'empty', edge: 'fill' } : { target: source, edge: side });
  };
  useDndMonitor({
    onDragEnd({ active, over }) { if (active.data.current?.choice && over?.data.current?.edge) dismiss?.(); },
  });
  const close = t('common.close');
  return <div className={s.picker} data-window-picker={source}>
    <div className={s.heading}>
      <strong>{t(dismiss ? 'chatWindows.beside' : 'chatWindows.choose')}</strong>
      {dismiss && !full && (vacant ? <span>{t('chatWindows.fill')}</span>
        : <div className={s.sides} role="group" aria-label={t('chatWindows.placement')}>
          {edges.map(edge => <button key={edge} type="button" title={t('chatWindows.' + edge)}
            aria-label={t('chatWindows.' + edge)} aria-pressed={side === edge} onClick={() => setSide(edge)}>
            <i data-side={edge} />
          </button>)}
        </div>)}
      {onCollapse && <button type="button" className={s.close} title={close} aria-label={close} onClick={onCollapse}>
        <Icon name="close" size={15} />
      </button>}
    </div>
    {full ? <div className={s.note}>{t('chatWindows.limit')}</div> : <>
      <label className={s.search}>
        <Icon name="search" size={15} />
        <input type="search" placeholder={t('chatWindows.search')} aria-label={t('chatWindows.search')}
          onChange={event => search.change(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && query && !event.nativeEvent.isComposing) {
              event.currentTarget.closest('[data-window-picker]')?.querySelector<HTMLButtonElement>('[data-choice]')?.click();
            }
          }} />
        {search.loading && <Loader size={14} />}
      </label>
      <div className={s.list}>
        {!browse && choices.map(({ id, icon, title, hint }) => <Choice key={id} id={id} icon={icon} title={title}
          hint={hint} choose={choose} busy={id === 'new' && creatingPane} />)}
        {!query && (['tools', 'widgets'] as const).map(group => {
          if ((browse && browse !== group) || (group === 'widgets' && !available.length)) return null;
          return <button key={group} type="button" className={s.choice} data-tools={group} aria-expanded={browse === group}
            onClick={() => setSection(browse ? undefined : group)}>
            <Icon name={browse ? 'back' : group} size={16} /><span>{t(group === 'tools' ? 'tools.panel.tools' : 'workspace.widgets')}</span>
            {!browse && <Icon name="next" size={14} />}
          </button>;
        })}
        {(browse === 'widgets' || query) && available.map(([id, { instance }]) =>
          <Choice key={id} id={id} icon="widgets" title={instance.name} hint={t('widgets.place.' + instance.placement)} choose={choose} />)}
        {(browse === 'tools' || query) && tools.map(tool => <Choice key={tool.id} id={tool.id}
          icon={tool.icon} title={t(tool.title)} hint={t(tool.description)} choose={choose} />)}
        {!browse && matches.size > 0 && <div className={s.section}>{t(query ? 'chat.sidebar.chats' : 'chatWindows.recent')}</div>}
        {!browse && [...matches].map(([id, title]) => <Choice key={id} id={id} icon="chat" title={title || t('chat.sidebar.newChat')} choose={choose} />)}
        {!choices.length && !tools.length && !available.length && !matches.size && !search.loading && <div className={s.note}>{t('chatWindows.nothing')}</div>}
      </div>
    </>}
  </div>;
}

function Choice({ id, title, icon, hint, busy, choose }: {
  id: WindowChoice; title: string; icon: string; hint?: string; busy?: boolean; choose: (choice: WindowChoice) => void;
}) {
  return <WindowChoiceButton choice={id} label={title} icon={icon} className={s.choice}
      title={hint || title} disabled={busy} onClick={() => choose(id)}>
      {busy ? <Loader size={16} /> : <Icon name={icon} size={16} />}
      <span>{title}</span>
      <WindowGrip />
    </WindowChoiceButton>;
}

export function WindowGrip() {
  return <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true">
    {[3, 8, 13].map(y => <g key={y}><circle cx="3" cy={y} r="1.3"/><circle cx="9" cy={y} r="1.3"/></g>)}
  </svg>;
}

export function WindowChoiceButton({ choice, label, icon, detach, children, ref, onPointerDown, ...props }: React.ComponentPropsWithRef<'button'> & {
  choice: WindowChoice; label: string; icon: string;
  detach?: (point: { x: number; y: number }) => void;
}) {
  const key = useId();
  const { node, setNodeRef, listeners, isDragging } = useDraggable({ id: key, data: { choice, detach }, disabled: props.disabled });
  // Tooltip triggers need the same button ref and pointer events as the drag sensor.
  useImperativeHandle(ref, () => node.current as HTMLButtonElement, [node]);
  return <>
    <button type="button" ref={setNodeRef} data-choice={choice} data-dragging={isDragging}
      onPointerDown={event => {
        onPointerDown?.(event);
        if (!event.defaultPrevented) listeners?.onPointerDown?.(event);
      }} {...props}>{children}</button>
    {isDragging && createPortal(<DragOverlay dropAnimation={null} zIndex={10001}>
      <div className={s.held}><Icon name={icon} size={16} /><span>{label}</span></div>
    </DragOverlay>, document.body)}
  </>;
}
