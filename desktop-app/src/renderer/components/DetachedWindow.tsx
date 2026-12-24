import { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { PaneId, WindowLayout } from '../lib/chat-windows';
import type { ChatLayout } from '../lib/chat-layout-schema';
import { ChatWindowContext } from '../lib/chat-window-context';
import { ChatVideoWallpaper } from './VideoWallpaper';
import s from '../pages/ChatPage.module.scss';

// The original renderer owns chat streams, widgets and terminal sessions.
export function useDetachedWindows() {
  const { t } = useTranslation();
  const windows = useRef(new Map<PaneId, { child: Window; title: string; tree: WindowLayout; mainId: number | null }>());
  const [ids, setIds] = useState<PaneId[]>([]);
  const close = useCallback((id: PaneId) => {
    const child = windows.current.get(id)?.child;
    if (!child) return;
    windows.current.delete(id);
    setIds([...windows.current.keys()]);
    if (!child.closed) child.close();
  }, []);
  const open = (id: PaneId, tree: WindowLayout, mainId: number | null, title: string, point?: { x: number; y: number }) => {
    const existing = windows.current.get(id)?.child;
    if (existing && !existing.closed) { existing.focus(); return true; }
    const features = point ? 'popup,left=' + Math.round(point.x) + ',top=' + Math.round(point.y) : 'popup';
    const child = window.open('about:blank', 'chatter-chat-' + id, features);
    if (!child) { toast.error(t('workspace.windowFailed')); return false; }
    windows.current.set(id, { child, title, tree, mainId });
    setIds([...windows.current.keys()]);
    child.addEventListener('pagehide', () => {
      if (windows.current.get(id)?.child === child) {
        windows.current.delete(id);
        setIds([...windows.current.keys()]);
      }
    }, { once: true });
    return true;
  };
  useEffect(() => {
    const all = windows.current;
    const cleanup = () => {
      const current = [...all.values()];
      all.clear();
      current.forEach(({ child }) => child.close());
    };
    window.addEventListener('pagehide', cleanup);
    return () => { window.removeEventListener('pagehide', cleanup); cleanup(); };
  }, []);
  return { ids, windows: windows.current, open, close };
}

export function syncAppearance(child: Window) {
  const doc = child.document;
  const theme = () => {
    const root = document.documentElement;
    for (const attr of Array.from(doc.documentElement.attributes)) {
      if (!root.hasAttribute(attr.name)) doc.documentElement.removeAttribute(attr.name);
    }
    for (const attr of Array.from(root.attributes)) doc.documentElement.setAttribute(attr.name, attr.value);
    doc.documentElement.style.setProperty('--titlebar-height', '0px');
    doc.body.className = document.body.className;
  };
  // Copy only styles. Lazy views add their own CSS after the window opens.
  const styles = new Map<Element, Element>();
  const sync = () => {
    for (const [source, clone] of styles) {
      if (!source.isConnected) { clone.remove(); styles.delete(source); }
    }
    for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      const clone = styles.get(node);
      if (clone && clone.isEqualNode(node)) continue;
      const next = node.cloneNode(true) as Element;
      styles.set(node, next);
      if (clone) clone.replaceWith(next);
      else doc.head.append(next);
    }
  };
  theme();
  sync();
  const palette = new MutationObserver(theme);
  palette.observe(document.documentElement, { attributes: true });
  palette.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const sheets = new MutationObserver(sync);
  sheets.observe(document.head, { subtree: true, childList: true, characterData: true });
  return () => { palette.disconnect(); sheets.disconnect(); };
}

export function DetachedWindow({ child, id, layout, title, dock, guide, children }: {
  child: Window; id: PaneId; layout?: ChatLayout; title?: string; guide?: boolean; dock: () => void; children: ReactNode;
}) {
  // Install the theme before child components measure and animate their first frame.
  useInsertionEffect(() => syncAppearance(child), [child]);
  useLayoutEffect(() => { child.document.title = title || 'Chatter'; }, [child, title]);
  return createPortal(<ChatWindowContext.Provider value={{ child, dock }}>
    <div className={s.layout} data-chat-view="detached" data-chat-windows data-split="true" data-chat-pane={id} data-detached-chat={typeof id === 'number' || undefined} data-detached-pane={id} data-guide-return={guide || undefined}
      data-layout-column={layout?.column} data-layout-density={layout?.chatList} data-layout-messages={layout?.messages}>
      {children}
      {typeof id === 'number' && <ChatVideoWallpaper overlay="WindowOverlay" />}
    </div>
  </ChatWindowContext.Provider>, child.document.body);
}
