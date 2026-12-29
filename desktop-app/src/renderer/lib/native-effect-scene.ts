import { appendWidgetRegions, WIDGET_SCENE_CHANGE } from './widget-scene';
import type { WidgetIdentity } from '../../main/widget-native-tools-types';
import { MessageTransforms } from './message-transforms';
import type { Palette } from './appearance-schema';

export type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
export type Anchor = Partial<WidgetIdentity> & { regionId?: string; properties?: Record<string, unknown>;
  id: number; kind: string; rect: Rect; contentRect: Rect; hasBackground: boolean; seed: number;
  peer?: string; target?: string; active?: boolean; expanded?: boolean };
export type Scene = {
  viewport?: Rect;
  widgetViewport?: Rect;
  view?: Point & { id: number; scale: number }; keepAlive?: boolean; widgetVisible?: boolean; desktop?: boolean;
  surface: number; origin: Point; scrollTop: number;
  rowChanges?: { id: number; state: 'virtualized' | 'offscreen' | 'removed' }[];
  width: number; height: number; mode: 'light' | 'dark'; palette: Palette;
  cursor: Point | null; anchors: Anchor[]; visible: boolean; intensity: number; reducedMotion: boolean;
};
export type MessageEffect = {
  type: 'arrival' | 'streamStart' | 'complete'; role: 'user' | 'assistant'; duration: number; delay: number;
};
export type EffectEvent =
  | { kind: 'pointer'; type: 'down' | 'up' | 'click' | 'move' | 'leave'; x: number; y: number; vx: number; vy: number; button: number; anchor?: Anchor }
  | { kind: 'scroll'; top: number; delta: number }
  | ({ kind: 'message'; anchor: Anchor } & MessageEffect);

export const MESSAGE_EFFECT = 'chatter-message-effect';
export type EffectOverlay = 'WindowOverlay' | 'SettingsOverlay' | 'DesktopOverlay' | 'DesktopWallpaper';
const settingsSelector = ['settings', 'settings-header', 'settings-title', 'settings-close', 'settings-nav', 'settings-group', 'settings-item', 'settings-content']
  .map(part => '[data-appearance-part="' + part + '"]').join(',');
const headerParts = ['chat-header', 'header-title', 'model-select', 'context-usage', 'cache-track', 'cache-fill'];
const windowSelector = ['sidebar', 'sidebar-title', 'new-chat', 'chat-search', 'folder', 'chat-item',
  ...headerParts, 'widget', 'tools-panel', 'tools-button', 'tool-button', 'tool-content', 'settings-button',
  'settings', 'settings-nav', 'settings-header', 'settings-close', 'settings-item', 'settings-group', 'settings-content']
  .map(part => '[data-appearance-part="' + part + '"]').join(',');
const composerInput = 'textarea[data-appearance-part="composer-input"]';
const chatSelector = ['message-user', 'message-assistant', 'message-streaming', 'composer', 'send-button',
  'message-name', 'reasoning', 'work-log', 'tool-call', ...headerParts]
  .map(part => '[data-appearance-part="' + part + '"]').concat('[data-message-avatar]', '[data-effect-image]',
    '[data-assistant-answer] img', '[data-chat-messages]', '[data-chat-composer-dock]').join(',');

function seedFor(key: string) {
  let n = 2166136261;
  for (let i = 0; i < key.length; i++) n = Math.imul(n ^ key.charCodeAt(i), 16777619);
  return n >>> 0;
}

// Measure inline content, since a paragraph box stretches across its column.
// Keep offsets relative to the bubble so scrolling does not remeasure text.
function messageContent(el: Element, box: DOMRect) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const range = el.ownerDocument.createRange();
  const parts = el.querySelectorAll('[data-effect-text],p,h1,h2,h3,h4,h5,h6,pre,table,li,img,canvas,video');
  if (parts.length > 64) return;
  for (const part of parts.length ? parts : [el]) {
    range.selectNodeContents(part);
    const r = part.matches('img,canvas,video,pre,table') ? part.getBoundingClientRect() : range.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    left = Math.min(left, r.left); top = Math.min(top, r.top);
    right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
  }
  if (right > left) return { x: left - box.left, y: top - box.top, width: right - left, height: bottom - top };
}

// The same header can be seen by both the workspace and a chat observer.
const ids = new WeakMap<Element, number>();
const bubbleKeys = new WeakMap<Element, string | undefined>();
let seq = 0;

type Subscriber = { send: (patch: Partial<Scene>) => void; emit: (event: EffectEvent) => void };
type BindMessages = (messages: MessageTransforms) => () => void;
const scenes = new WeakMap<HTMLElement, Map<EffectOverlay | undefined, ReturnType<typeof createEffectScene>>>();

export { subscribeEffectScene as observeEffectScene };

// ChatVideoWallpaper and the message viewport share their parent. A widget
// can be the only subscriber even when no theme is active.
export function hasMessageEffects(viewport?: HTMLElement | null) {
  const host = viewport?.parentElement;
  return !!host && scenes.get(host)?.has(undefined) === true;
}

export function subscribeEffectScene(host: HTMLElement, send: Subscriber['send'], emit: Subscriber['emit'], overlay?: EffectOverlay,
  bind?: BindMessages) {
  let layers = scenes.get(host);
  if (!layers) scenes.set(host, layers = new Map());
  let scene = layers.get(overlay);
  if (!scene) {
    scene = createEffectScene(host, overlay);
    layers.set(overlay, scene);
  }
  const subscriber = { send, emit };
  scene.subscribers.add(subscriber);
  const unbind = bind && scene.bindMessages(bind);
  if (scene.latest) send(scene.latest);
  return () => {
    if (!scene.subscribers.delete(subscriber)) return;
    unbind?.();
    if (!scene.subscribers.size) {
      layers.delete(overlay);
      scene.stop();
    }
  };
}

// One viewport measures and transforms its bubbles for all subscribed runtimes.
function createEffectScene(host: HTMLElement, overlay?: EffectOverlay) {
  const subscribers = new Set<Subscriber>();
  let latest: Partial<Scene> | undefined;
  function send(patch: Partial<Scene>) {
    latest = { ...latest, ...patch };
    for (const subscriber of subscribers) subscriber.send(patch);
  }
  function emit(event: EffectEvent) {
    for (const subscriber of subscribers) subscriber.emit(event);
  }
  const windowLayer = !!overlay;
  const selector = overlay === 'SettingsOverlay' ? settingsSelector : overlay ? windowSelector : chatSelector;
  const observed = windowLayer ? selector + ',[data-effect-layout],[data-effect-clip]' : selector;
  const pane = windowLayer ? host : host.closest('[data-chat-pane]') ?? host;
  const viewport = windowLayer ? null : host.querySelector<HTMLElement>('[data-chat-messages]');
  const win = host.ownerDocument.defaultView!;
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  const content = viewport?.querySelector<HTMLElement>('[data-effect-content]');
  const contents = new WeakMap<Element, Rect | undefined>();
  // Keep the bubble's opaque identity on its virtual row, across DOM remounts.
  const rows = new WeakMap<Element, { message: string; kind: string; id: number }>();
  const changedRows = new Set<Element>();
  let raf = 0, dirty = true, rescan = true, intersecting = false;
  let elements = new Set<Element>(), pointer: Point | null = null;
  let visible = false, windowVisible = true, scrollTop = viewport?.scrollTop ?? 0;
  let lastMove = 0, lastPoint: Point | null = null;
  function schedule() {
    if (!raf && visible) raf = win.requestAnimationFrame(flush);
  }
  function geometry() { dirty = true; schedule(); }
  let messages: MessageTransforms | undefined;
  let bindings = 0;
  function bindMessages(bind: BindMessages) {
    if (!viewport) return;
    messages ??= new MessageTransforms(viewport, geometry);
    bindings++;
    const unbind = bind(messages);
    geometry();
    return () => {
      unbind();
      if (!--bindings) messages = undefined;
    };
  }
  // Floating widgets are portalled outside the workspace. Observe just their positioning nodes.
  const widgets = overlay === 'WindowOverlay' && !host.closest('[data-widget-preview]') ? new MutationObserver(geometry) : undefined;
  function refreshWidgets() { rescan = true; geometry(); }
  if (widgets) {
    host.ownerDocument.addEventListener('chatter-widget-layout', refreshWidgets);
    host.ownerDocument.addEventListener(WIDGET_SCENE_CHANGE, geometry);
  }
  function measure(el: Element, box: DOMRect, r = el.getBoundingClientRect()): Anchor {
    const kind = el.getAttribute('data-appearance-part') ??
      (el.hasAttribute('data-message-avatar') ? 'avatar' : el === viewport ? 'messages-panel' :
        el.hasAttribute('data-chat-composer-dock') ? 'composer-panel' : 'message-image');
    const message = windowLayer ? undefined : el.closest<HTMLElement>('[data-message-id]')?.dataset.messageId;
    // A recycled row must never accept commands for the previous message.
    if (!ids.has(el) || (!windowLayer && bubbleKeys.get(el) !== message)) {
      const row = message && (kind === 'message-user' || kind === 'message-assistant')
        ? el.closest('[data-virtual-row-id]') : null;
      const stable = row && rows.get(row);
      const next = stable && stable.message === message && stable.kind === kind ? stable.id : ++seq;
      if (row && message) rows.set(row, { message, kind, id: next });
      ids.set(el, next);
      if (!windowLayer) bubbleKeys.set(el, message);
      contents.delete(el);
    }
    const id = ids.get(el)!;
    const rect = { x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height };
    const style = win.getComputedStyle(el);
    const hasBackground = style.backgroundImage !== 'none' ||
      !/^(transparent|rgba\(.*?, 0\)|.* \/ 0\))$/.test(style.backgroundColor);
    if (windowLayer) {
      const expanded = el.getAttribute('data-effect-expanded') ?? el.getAttribute('data-tools-panel-open') ?? el.getAttribute('aria-expanded');
      return { id, kind, rect, contentRect: rect, hasBackground, seed: id,
        peer: el.getAttribute('data-effect-peer') ?? undefined,
        target: el.getAttribute('data-effect-target') ?? undefined,
        active: el.hasAttribute('data-appearance-active') || el.getAttribute('aria-pressed') === 'true'
          || kind === 'tool-content' || kind === 'settings-content' || kind === 'settings',
        expanded: expanded === null ? undefined : expanded === 'true' };
    }
    const moved = messages?.moved(id);
    if (!moved && (kind === 'message-user' || kind === 'message-assistant' || kind === 'message-streaming')) {
      if (!contents.has(el)) contents.set(el, messageContent(el, r));
    }
    const offset = moved ? messageContent(el, r) : contents.get(el);
    const contentRect = offset ? { ...offset, x: rect.x + offset.x, y: rect.y + offset.y } : rect;
    return { id, kind, rect, contentRect, hasBackground, seed: message ? seedFor(message) : id };
  }
  function flush(now: number) {
    raf = 0;
    const box = host.getBoundingClientRect();
    const cursor = pointer && { x: pointer.x - box.left, y: pointer.y - box.top };
    const patch: Partial<Scene> = { cursor: reduced.matches ? null : cursor };
    if (dirty) {
      dirty = false;
      if (rescan) {
        rescan = false;
        const next = new Set(pane.querySelectorAll(observed));
        if (widgets) {
          widgets.disconnect();
          for (const el of host.ownerDocument.querySelectorAll('[data-embedded-widget][data-effect-peer][data-appearance-part="widget"]')) {
            next.add(el);
            const frame = el.closest('[data-widget-instance]');
            if (frame) widgets.observe(frame, { attributes: true, attributeFilter: ['style', 'data-widget-held'] });
          }
        }
        for (const el of elements) if (!next.has(el)) resize.unobserve(el);
        for (const el of next) if (!elements.has(el)) resize.observe(el);
        elements = next;
      }
      messages?.begin();
      const anchors: Anchor[] = [];
      const bounds = pane.getBoundingClientRect();
      const clips = new Map<Element, DOMRect>();
      for (const el of elements) {
        if (windowLayer ? !el.hasAttribute('data-appearance-part') : el.closest('[data-send-flight]')) continue;
        const r = el.getBoundingClientRect();
        const clip = host.contains(el) ? box : bounds;
        if (!r.width || !r.height || r.bottom <= clip.top || r.top >= clip.bottom || r.left >= clip.right || r.right <= clip.left) continue;
        if (windowLayer) {
          if (el.closest('[inert], [data-held="true"], [data-effect-layout][aria-hidden="true"]') || !el.checkVisibility({ visibilityProperty: true })) continue;
          if (el.hasAttribute('data-effect-target') && (el.getAttribute('data-settling') === 'true'
            || el.getAttribute('data-dragging') === 'true')) geometry();
          if (el.closest('[data-tools-panel-open="true"] [data-effect-rail]')) continue;
          const list = el.closest('[data-effect-clip]');
          if (list) {
            if (!clips.has(list)) clips.set(list, list.getBoundingClientRect());
            const view = clips.get(list)!;
            if (r.bottom <= view.top || r.top >= view.bottom || r.left >= view.right || r.right <= view.left) continue;
          }
        }
        const anchor = measure(el, box, r);
        if (!reduced.matches) messages?.track(anchor, el, bubbleKeys.get(el));
        anchors.push(anchor);
        if (anchor.kind === 'widget') appendWidgetRegions(anchors, el, anchor, {
          x: clip.left - box.left, y: clip.top - box.top, width: clip.width, height: clip.height,
        }, () => ++seq);
      }
      messages?.end();
      if (changedRows.size) {
        patch.rowChanges = [];
        for (const row of changedRows) {
          const entry = rows.get(row);
          if (!entry) continue;
          const removed = !pane.contains(row) || row.getAttribute('data-virtual-row-id') !== entry.message;
          patch.rowChanges.push({ id: entry.id, state: removed ? 'removed'
            : row.hasAttribute('data-virtual-row-placeholder') ? 'virtualized' : 'offscreen' });
          if (removed) rows.delete(row);
        }
        changedRows.clear();
      } else if (!windowLayer) patch.rowChanges = undefined;
      Object.assign(patch, { width: box.width, height: box.height, anchors, reducedMotion: reduced.matches,
        origin: { x: box.left, y: box.top }, scrollTop: viewport?.scrollTop ?? 0 });
    }
    send(patch);
    const top = viewport?.scrollTop ?? 0;
    if (top !== scrollTop && !reduced.matches) emit({ kind: 'scroll', top, delta: top - scrollTop });
    scrollTop = top;
    if (cursor && !reduced.matches && (cursor.x !== lastPoint?.x || cursor.y !== lastPoint?.y)) {
      const rate = lastPoint && now - lastMove < 150 ? 1000 / Math.max(1, now - lastMove) : 0;
      emit({ kind: 'pointer', type: 'move', ...cursor, button: -1,
        vx: (cursor.x - (lastPoint?.x ?? 0)) * rate, vy: (cursor.y - (lastPoint?.y ?? 0)) * rate });
      lastPoint = cursor; lastMove = now;
    }
  }
  function visibility() {
    visible = intersecting && windowVisible && !host.ownerDocument.hidden;
    if (!visible) {
      win.cancelAnimationFrame(raf);
      raf = 0;
      pointer = lastPoint = null;
    }
    send({ visible });
    geometry();
  }
  function move(e: PointerEvent) {
    if (!visible || reduced.matches) return;
    pointer = { x: e.clientX, y: e.clientY };
    schedule();
  }
  function leave() {
    if (lastPoint && visible && !reduced.matches)
      emit({ kind: 'pointer', type: 'leave', ...lastPoint, vx: 0, vy: 0, button: -1 });
    pointer = lastPoint = null;
    schedule();
  }
  function press(event: Event) {
    const e = event as MouseEvent;
    if (!visible || reduced.matches || (e.type === 'click' && !e.detail)) return;
    const box = host.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    if (x < 0 || y < 0 || x > box.width || y > box.height) return;
    const part = (e.target as Element).closest(selector);
    const anchor = part && host.contains(part) ? measure(part, box) : undefined;
    emit({ kind: 'pointer', anchor, type: e.type === 'click' ? 'click' : e.type === 'pointerdown' ? 'down' : 'up',
      x, y, button: e.button, vx: 0, vy: 0 });
  }
  function message(e: Event) {
    const target = e.target as HTMLElement;
    if (!visible || reduced.matches || !target.getBoundingClientRect) return;
    const box = host.getBoundingClientRect(), r = target.getBoundingClientRect();
    if (!r.width || !r.height || r.top >= box.bottom || r.bottom <= box.top) return;
    const { type, role, duration, delay } = (e as CustomEvent<MessageEffect>).detail;
    emit({ kind: 'message', type, role, duration, delay, anchor: measure(target, box, r) });
  }
  // Wallpaper geometry comes from the display (or the preview frame). Reuse
  // the scene's frame-coalesced cursor and velocity, without observing the UI.
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerleave', leave);
  win.addEventListener('blur', leave);
  function stopCursor() {
    win.cancelAnimationFrame(raf);
    host.removeEventListener('pointermove', move);
    host.removeEventListener('pointerleave', leave);
    win.removeEventListener('blur', leave);
  }
  if (overlay === 'DesktopWallpaper') {
    visible = true;
    dirty = false;
    reduced.addEventListener('change', leave);
    return { subscribers, get latest() { return latest; }, bindMessages, stop() {
      reduced.removeEventListener('change', leave);
      stopCursor();
    } };
  }
  const resize = new ResizeObserver(entries => {
    if (content && viewport) {
      // Extend across the gutters without changing the scrollable range.
      const style = win.getComputedStyle(viewport);
      content.style.left = '-' + style.paddingLeft;
      content.style.top = '-' + style.paddingTop;
      content.style.right = '-' + style.paddingRight;
      content.style.bottom = '-' + style.paddingBottom;
    }
    for (const { target } of entries) contents.delete(target);
    geometry();
  });
  resize.observe(host);
  if (viewport) resize.observe(viewport);
  if (pane !== host) resize.observe(pane);
  const changes = new MutationObserver(records => {
    let changed = false;
    for (const record of records) {
      const target = record.target.nodeType === 3 ? record.target.parentElement : record.target as Element;
      if (windowLayer) {
        // Streaming and message virtualization don't move the window chrome.
        if (target?.closest('[data-chat-messages], [data-chat-composer-dock]')) continue;
        if (record.type === 'attributes' && record.attributeName !== 'data-appearance-part') {
          if (target && (elements.has(target) || target.hasAttribute('data-chat-pane'))) changed = true;
          continue;
        }
      } else {
        // React mirrors each keystroke into the textarea's text node. The
        // composer and dock already report wrapping through ResizeObserver.
        if (record.type !== 'attributes' && target?.matches(composerInput)) continue;
        if (record.attributeName === 'disabled') {
          if (target && elements.has(target)) changed = true;
          continue;
        }
        if (target && rows.has(target)) changedRows.add(target);
        for (const node of record.removedNodes) if (node.nodeType === 1 && rows.has(node as Element))
          changedRows.add(node as Element);
        const bubble = target?.closest('[data-appearance-part^="message-"]');
        if (bubble) contents.delete(bubble);
        if (record.type === 'characterData' || !elements.has(record.target as Element)) changed = true;
      }
      if (!rescan && (record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes]
        .some(node => node.nodeType === 1 && ((node as Element).matches(observed) || (node as Element).querySelector(observed))))) rescan = true;
    }
    if (changed || rescan) geometry();
  });
  changes.observe(pane, { childList: true, characterData: !windowLayer, subtree: true, attributes: true,
    attributeFilter: windowLayer
      ? ['data-appearance-part', 'data-appearance-active', 'data-effect-target', 'data-effect-expanded', 'aria-hidden', 'data-dragging',
        'data-effect-peer', 'data-tools-panel-open', 'aria-expanded', 'aria-pressed', 'hidden', 'inert', 'data-held', 'data-settling']
      : ['data-appearance-part', 'data-message-avatar', 'data-message-id', 'data-virtual-row-placeholder', 'data-settling', 'data-held', 'disabled'] });
  const visibilityObserver = new IntersectionObserver(([entry]) => { intersecting = entry.isIntersecting; visibility(); });
  visibilityObserver.observe(host);
  const unsubscribe = win.electronAPI?.onWindowVisibility?.(value => { windowVisible = value; visibility(); });
  host.ownerDocument.addEventListener('visibilitychange', visibility);
  reduced.addEventListener('change', geometry);
  const presses = ['pointerdown', 'pointerup', 'click'];
  for (const name of presses) host.addEventListener(name, press, true);
  function scroll(event: Event) {
    if ((event.target as Element).matches(composerInput)) return;
    if (!windowLayer || (event.target as Element).matches('[data-effect-clip], [data-chat-windows], [data-appearance-part="tools-panel"]')) geometry();
  }
  // An outer workspace scroll moves a pane without resizing it.
  const workspace = host.closest('[data-chat-windows]');
  workspace?.addEventListener('scroll', geometry);
  if (!windowLayer) host.addEventListener(MESSAGE_EFFECT, message);
  host.addEventListener('scroll', scroll, true);
  function stop() {
    stopCursor();
    resize.disconnect();
    workspace?.removeEventListener('scroll', geometry);
    changes.disconnect();
    widgets?.disconnect();
    host.ownerDocument.removeEventListener('chatter-widget-layout', refreshWidgets);
    host.ownerDocument.removeEventListener(WIDGET_SCENE_CHANGE, geometry);
    visibilityObserver.disconnect();
    unsubscribe?.();
    host.ownerDocument.removeEventListener('visibilitychange', visibility);
    reduced.removeEventListener('change', geometry);
    for (const name of presses) host.removeEventListener(name, press, true);
    host.removeEventListener(MESSAGE_EFFECT, message);
    host.removeEventListener('scroll', scroll, true);
  }
  return { subscribers, get latest() { return latest; }, bindMessages, stop };
}
