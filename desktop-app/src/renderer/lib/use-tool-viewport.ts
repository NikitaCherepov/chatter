import { useLayoutEffect, useRef } from 'react';

type Edges = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

export function nativeViewCovered(element: HTMLElement, { left, top, right, bottom }: Edges, overlay?: HTMLElement | null) {
  const document = element.ownerDocument;
  const modal = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].some(node => node !== overlay && !node.contains(element)
    && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none');
  // Native WebContentsView sits above DOM z-index. Yield its surface while a
  // foreground menu/tooltip overlaps it; never stop/recreate the running UI.
  const covered = [...document.querySelectorAll<HTMLElement>('[data-native-overlay], [data-sonner-toast], [role="menu"], [role="listbox"], [role="tooltip"]')].some(layer => {
    if (layer.contains(element) || element.contains(layer) || layer.closest('[aria-hidden="true"]')) return false;
    if (!layer.getClientRects().length) return false;
    // Menus left behind the immersive dialog must not hide its preview.
    if (overlay && !overlay.contains(layer)) return false;
    const style = getComputedStyle(layer);
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const box = layer.getBoundingClientRect();
    return box.right > left && box.left < right && box.bottom > top && box.top < bottom;
  });
  return modal || covered;
}

// Browser and music share placement rules, but own separate native views and tabs.
export function useToolViewport(kind: 'browser' | 'youtube-music', tabId?: number, slot?: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const api = window.electronAPI;
    const place = kind === 'browser' ? api.browserSetVisible : api.youtubeMusicSetVisible;
    const ownerId = slot ?? kind + '-tool-' + crypto.randomUUID();
    let frame = 0, last = '';
    function sync() {
      const node = ref.current;
      if (!node) return;
      const document = node.ownerDocument;
      const { innerWidth, innerHeight, devicePixelRatio } = document.defaultView ?? window;
      const pane = tabId && document !== window.document
        ? node.closest<HTMLElement>('[data-detached-pane]')?.dataset.detachedPane : undefined;
      const rect = node.getBoundingClientRect();
      const clip = node.closest('[data-browser-clip], [data-chat-windows]')?.getBoundingClientRect();
      const left = Math.max(0, rect.left, clip?.left ?? 0);
      const top = Math.max(0, rect.top, clip?.top ?? 0);
      const right = Math.min(innerWidth, rect.right, clip?.right ?? innerWidth);
      const bottom = Math.min(innerHeight, rect.bottom, clip?.bottom ?? innerHeight);
      const bounds = { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
      // Settings backdrops intercept hits even when the dialog misses the browser itself.
      const visible = bounds.width > 0 && bounds.height > 0 &&
        !node.closest('[aria-hidden="true"], [data-dragging="true"], [data-held="true"], [data-settling="true"]') &&
        node.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)) &&
        !nativeViewCovered(node, { left, top, right, bottom });
      const key = visible ? JSON.stringify([pane, bounds, devicePixelRatio]) : 'hidden';
      if (key !== last) {
        last = key;
        const request = { ownerId, visible, bounds: visible ? bounds : undefined, ...(tabId && { tabId, pane }) };
        void place(request).catch(console.error);
      }
      frame = requestAnimationFrame(sync);
    }
    frame = requestAnimationFrame(sync);
    return () => {
      cancelAnimationFrame(frame);
      const request = { ownerId, visible: false, ...(tabId && { tabId, release: true }) };
      void place(request).catch(console.error);
    };
  }, [kind, tabId, slot]);
  return ref;
}
