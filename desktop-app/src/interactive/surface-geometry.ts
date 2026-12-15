import type { ToolInstance } from '../main/tool-surfaces-types';

const parentElement = (element: Element): HTMLElement | null => {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host as HTMLElement : null;
};

export function measureSurface(el: HTMLElement, enabled: boolean, instances: ToolInstance[], order = -1) {
  const rect = el.getBoundingClientRect();
  const owner = el.ownerDocument;
  const viewport = owner.defaultView;
  const root = el.getRootNode() as Document | ShadowRoot;
  let left = Math.max(0, rect.left),
    top = Math.max(0, rect.top),
    right = Math.min(viewport?.innerWidth ?? 0, rect.right),
    bottom = Math.min(viewport?.innerHeight ?? 0, rect.bottom);
  const style = getComputedStyle(el);
  let visible = enabled && el.getClientRects().length > 0 &&
    style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  for (let parent = parentElement(el); parent; parent = parentElement(parent)) {
    const style = getComputedStyle(parent);
    if (
      parent.hasAttribute('data-chatter-sorting') ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      Number(style.opacity) === 0
    )
      visible = false;
    const b = parent.getBoundingClientRect();
    if (/hidden|clip|scroll|auto/.test(style.overflowX)) {
      left = Math.max(left, b.left + parent.clientLeft);
      right = Math.min(right, b.left + parent.clientLeft + parent.clientWidth);
    }
    if (/hidden|clip|scroll|auto/.test(style.overflowY)) {
      top = Math.max(top, b.top + parent.clientTop);
      bottom = Math.min(bottom, b.top + parent.clientTop + parent.clientHeight);
    }
  }
  // Native child views sit above DOM. Suspend covered slots so menus and window chrome stay clickable.
  const layers = '[data-chatter-tool-overlay],[role="dialog"][aria-modal="true"],[role="menu"],[data-chatter-tool-frame],:popover-open';
  const occluded = [...new Set([
    ...owner.querySelectorAll<HTMLElement>(layers),
    ...(root === owner ? [] : root.querySelectorAll<HTMLElement>(layers)),
    ...[...owner.querySelectorAll<HTMLElement>('[data-embedded-widget]')].flatMap(widget =>
      [...(widget.shadowRoot?.querySelectorAll<HTMLElement>(':popover-open') ?? [])]),
  ])].some((layer) => {
    if (layer.contains(el) || !layer.getClientRects().length) return false;
    const other = layer.dataset.chatterToolFrame;
    if (other) {
      const window = instances.find((item) => item.id === other);
      if (!window || window.order <= order || window.minimized) return false;
    }
    const style = getComputedStyle(layer);
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const box = layer.getBoundingClientRect();
    return box.right > left && box.left < right && box.bottom > top && box.top < bottom;
  });
  return { occluded,
    bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    clip: {
      x: left,
      y: top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
    },
    visible: visible && !occluded && right > left && bottom > top,
  };
}
