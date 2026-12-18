import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { openToolInLastLayout } from '../lib/tools';
import { Icon } from './Icon';
import s from './TextContextMenu.module.scss';

type TextMenu = Parameters<Parameters<Window['electronAPI']['onTextContextMenu']>[0]>[0];
type Action = TextMenu['items'][number]['action'] | 'openInChatter' | 'openInBrowser' | 'copyLink' | 'askInChat';
type MenuState = {
  x: number; y: number;
  items: { action: Action; enabled: boolean; separator?: boolean; icon?: string }[];
  url?: string;
  selection?: string;
  askInChat?: (text: string) => void;
};

type OpenMenu = (event: MouseEvent | React.MouseEvent, askInChat?: MenuState['askInChat']) => void;
export const TextMenuContext = React.createContext<OpenMenu | undefined>(undefined);

export function TextContextMenu({ children }: React.PropsWithChildren) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [menu, setMenu] = useState<MenuState | null>(null);
  // Keep the portal in its chat window until the close animation finishes.
  const [owner, setOwner] = useState(document);
  const [active, setActive] = useState(-1);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const modifier = window.electronAPI.platform === 'darwin' ? '⌘' : 'Ctrl+';
  const shortcuts: Partial<Record<Action, string>> = {
    undo: `${modifier}Z`, redo: window.electronAPI.platform === 'darwin' ? '⌘⇧Z' : 'Ctrl+Y',
    cut: `${modifier}X`, copy: `${modifier}C`, paste: `${modifier}V`, selectAll: `${modifier}A`,
  };

  const openMenu = useCallback<OpenMenu>((event, askInChat) => {
    const target = event.target as Element;
    const { ownerDocument } = target;
    const href = target.closest('a')?.href;
    const url = href && /^https?:\/\//i.test(href) ? href : undefined;
    const selection = ownerDocument.getSelection()?.toString() || '';
    if (!url && !(askInChat && selection.trim())) return;
    event.preventDefault();
    event.stopPropagation();
    const items: MenuState['items'] = url ? [
      { action: 'openInChatter', enabled: true, icon: 'globe' },
      { action: 'openInBrowser', enabled: true, icon: 'external' },
      { action: 'copyLink', enabled: true, separator: true, icon: 'copy' },
    ] : [];
    if (askInChat && selection.trim()) items.unshift({ action: 'askInChat', enabled: true });
    if (selection) items.push({ action: 'copy', enabled: true });
    setActive(-1);
    setOwner(ownerDocument);
    setMenu({ x: event.clientX, y: event.clientY, items, url, selection, askInChat });
  }, []);

  const run = useCallback((action: Action) => {
    const url = menu?.url;
    setMenu(null);
    if (action === 'askInChat') {
      if (menu?.selection) menu.askInChat?.(menu.selection);
    } else if (action === 'openInChatter') {
      if (!url) return;
      void window.electronAPI.browserControl({ action: 'new_tab', url })
        .catch(() => toast.error(t('tools.browser.navigationFailed')));
      openToolInLastLayout('browser', { title: t('tools.browser.title') });
    } else if (action === 'openInBrowser') {
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
    } else if (action === 'copyLink' || (action === 'copy' && menu?.selection)) {
      const text = action === 'copyLink' ? url : menu?.selection;
      if (!text) return;
      void window.electronAPI.writeClipboardText(text)
        .catch(() => toast.error(t('chat.toasts.copyFailed')));
    } else {
      void window.electronAPI.textContextMenuAction(action).catch(console.error);
    }
  }, [menu, t]);

  useEffect(() => {
    let clickPosition: { x: number; y: number } | null = null;
    const rememberClick = (event: MouseEvent) => {
      // DOM coordinates already match CSS pixels, including Electron zoom/DPI.
      clickPosition = { x: event.clientX, y: event.clientY };
    };
    document.addEventListener('contextmenu', rememberClick, true);
    const unsubscribe = window.electronAPI.onTextContextMenu(next => {
      setOwner(document);
      setMenu({ ...next, ...clickPosition });
      clickPosition = null;
      setActive(-1);
    });
    return () => {
      document.removeEventListener('contextmenu', rememberClick, true);
      unsubscribe();
    };
  }, []);

  const view = owner.defaultView ?? window;
  useLayoutEffect(() => {
    if (!menu || !rootRef.current) return;
    // Animation transforms must not affect the final viewport bounds.
    const { offsetWidth: width, offsetHeight: height } = rootRef.current;
    setPosition({
      left: Math.max(8, Math.min(menu.x, view.innerWidth - width - 8)),
      top: Math.max(8, Math.min(menu.y, view.innerHeight - height - 8)),
    });
  }, [menu, view]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const pointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close();
    };
    const scroll = (event: Event) => {
      if (rootRef.current && event.composedPath().includes(rootRef.current)) return;
      close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
        }
        close();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const enabled = menu.items.map((item, index) => item.enabled ? index : -1).filter(index => index >= 0);
        if (!enabled.length) return;
        const index = enabled.indexOf(active);
        setActive(enabled[index < 0 ? (event.key === 'ArrowDown' ? 0 : enabled.length - 1)
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length]);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        const item = menu.items[active];
        if (item?.enabled) run(item.action);
      } else {
        close();
      }
    };
    owner.addEventListener('pointerdown', pointer, true);
    owner.addEventListener('keydown', key, true);
    view.addEventListener('blur', close);
    view.addEventListener('pagehide', close);
    view.addEventListener('resize', close);
    view.addEventListener('scroll', scroll, true);
    return () => {
      owner.removeEventListener('pointerdown', pointer, true);
      owner.removeEventListener('keydown', key, true);
      view.removeEventListener('blur', close);
      view.removeEventListener('pagehide', close);
      view.removeEventListener('resize', close);
      view.removeEventListener('scroll', scroll, true);
    };
  }, [menu, active, owner, view, run]);

  return <TextMenuContext.Provider value={openMenu}>
    {children}
    {createPortal(<AnimatePresence onExitComplete={() => { if (!menu) setOwner(document); }}>
    {menu && <motion.div
      ref={rootRef}
      className={menu.url || menu.askInChat ? `${s.menu} ${s.menu_link}` : s.menu}
      data-native-overlay
      role="menu"
      aria-label={t('common.actions')}
      aria-activedescendant={active >= 0 ? `text-menu-${menu.items[active].action}` : undefined}
      style={position}
      initial={{ opacity: 0, scale: reducedMotion ? 1 : 0.96, y: reducedMotion ? 0 : -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: reducedMotion ? 1 : 0.98 }}
      transition={{ duration: reducedMotion ? 0 : 0.12, ease: 'easeOut' }}
      onPointerDown={event => event.preventDefault()}
      onContextMenu={event => event.preventDefault()}
    >
      {menu.items.map((item, index) => <React.Fragment key={item.action}>
        {item.separator && <div className={s.separator} role="separator" />}
        <button
          id={`text-menu-${item.action}`}
          type="button"
          role="menuitem"
          tabIndex={-1}
          disabled={!item.enabled}
          className={`${s.item} ${active === index ? s.active : ''}`}
          onMouseEnter={() => setActive(item.enabled ? index : -1)}
          onClick={() => run(item.action)}
        >
          {item.icon && <Icon name={item.icon} size={16} />}
          <span>{t(item.action === 'askInChat' ? 'chat.composer.askInChat' : `common.${item.action}`)}</span>
          {shortcuts[item.action] && <span className={s.shortcut}>{shortcuts[item.action]}</span>}
        </button>
      </React.Fragment>)}
    </motion.div>}
    </AnimatePresence>, owner.body)}
  </TextMenuContext.Provider>;
}
