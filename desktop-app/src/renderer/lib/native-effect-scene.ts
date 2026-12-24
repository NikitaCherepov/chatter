import type { Palette } from './appearance-schema';

type Point = { x: number; y: number };
type Anchor = { id: number; kind: string; rect: Point & { width: number; height: number } };
export type Scene = {
  width: number; height: number; mode: 'light' | 'dark'; palette: Palette;
  cursor: Point | null; anchors: Anchor[]; visible: boolean; intensity: number; reducedMotion: boolean;
};

const selector = ['message-user', 'message-assistant', 'message-streaming', 'composer', 'send-button']
  .map(part => '[data-appearance-part="' + part + '"]').concat('[data-message-avatar]').join(',');

// One observer set per chat, shared by both layers. Only geometry crosses the frame boundary.
export function observeEffectScene(host: HTMLElement, send: (patch: Partial<Scene>) => void) {
  const pane = host.closest('[data-chat-pane]') ?? host;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ids = new WeakMap<Element, number>();
  let seq = 0, raf = 0, dirty = true, rescan = true, intersecting = false, windowVisible = true;
  let elements = new Set<Element>(), pointer: Point | null = null;
  let visible = false;
  function schedule() {
    if (!raf && visible) raf = requestAnimationFrame(flush);
  }
  function geometry() { dirty = true; schedule(); }
  function flush() {
    raf = 0;
    const box = host.getBoundingClientRect();
    const cursor = pointer && { x: pointer.x - box.left, y: pointer.y - box.top };
    const patch: Partial<Scene> = { cursor: reduced.matches ? null : cursor };
    if (dirty) {
      dirty = false;
      if (rescan) {
        rescan = false;
        const next = new Set(pane.querySelectorAll(selector));
        for (const el of elements) if (!next.has(el)) resize.unobserve(el);
        for (const el of next) if (!elements.has(el)) resize.observe(el);
        elements = next;
      }
      const anchors: Anchor[] = [];
      for (const el of elements) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || r.bottom <= box.top || r.top >= box.bottom || r.left >= box.right || r.right <= box.left) continue;
        if (!ids.has(el)) ids.set(el, ++seq);
        anchors.push({ id: ids.get(el)!, kind: el.getAttribute('data-appearance-part') ?? 'avatar',
          rect: { x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height } });
      }
      Object.assign(patch, { width: box.width, height: box.height, anchors, reducedMotion: reduced.matches });
    }
    send(patch);
  }
  function visibility() {
    visible = intersecting && windowVisible && !document.hidden;
    if (!visible) {
      cancelAnimationFrame(raf);
      raf = 0;
      pointer = null;
    }
    send({ visible });
    geometry();
  }
  function move(e: PointerEvent) {
    if (!visible || reduced.matches) return;
    pointer = { x: e.clientX, y: e.clientY };
    schedule();
  }
  function leave() { pointer = null; schedule(); }
  const resize = new ResizeObserver(geometry);
  resize.observe(host);
  const changes = new MutationObserver(records => {
    // Streaming text changes are measured by ResizeObserver. Only rediscover
    // anchors when a whole message or another supported element changes.
    for (const record of records) {
      if (record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes]
        .some(node => node instanceof Element && (node.matches(selector) || node.querySelector(selector)))) {
        rescan = true;
        geometry();
        return;
      }
    }
    if (records.some(record => !elements.has(record.target as Element))) geometry();
  });
  changes.observe(pane, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-appearance-part', 'data-message-avatar'] });
  const visibilityObserver = new IntersectionObserver(([entry]) => { intersecting = entry.isIntersecting; visibility(); });
  visibilityObserver.observe(host);
  const unsubscribe = window.electronAPI?.onWindowVisibility?.(value => { windowVisible = value; visibility(); });
  document.addEventListener('visibilitychange', visibility);
  reduced.addEventListener('change', geometry);
  host.addEventListener('scroll', geometry, true);
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerleave', leave);
  window.addEventListener('blur', leave);
  return () => {
    cancelAnimationFrame(raf);
    resize.disconnect();
    changes.disconnect();
    visibilityObserver.disconnect();
    unsubscribe?.();
    document.removeEventListener('visibilitychange', visibility);
    reduced.removeEventListener('change', geometry);
    host.removeEventListener('scroll', geometry, true);
    host.removeEventListener('pointermove', move);
    host.removeEventListener('pointerleave', leave);
    window.removeEventListener('blur', leave);
  };
}
