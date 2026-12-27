import { project } from '../../interactive/spatial';
import type { Scene } from './native-effect-scene';
import { DESKTOP_PLANE } from './window-attachment';

type Zone = { id: number; windowId?: number; x: number; y: number; width: number; height: number;
  proximity?: number; passive?: boolean };
export type Proximity = { type: 'enter' | 'move'; distance: number; direction: Point }
  | { type: 'leave'; distance: null; direction: null };
export type Interaction = {
  id: number; type: 'enter' | 'leave' | 'down' | 'drag' | 'up' | 'click' | 'cancel';
  x: number; y: number; dx: number; dy: number; buttons: number;
};

// A drag belongs to its initiating view even when Chromium delivers the next
// pointer event to the transparent window on the neighbouring monitor.
export type DesktopInput = {
  drag?: (event: PointerEvent, source: Scene) => void;
  windows?: import('../../main/effect-desktop').ScreenView[];
  checkHover?: () => void;
  cancel?: () => void;
  attached?: Set<(event: PointerEvent, windowId: number) => boolean>;
};


type Point = { x: number; y: number };
type View = NonNullable<Scene['view']>;

// A single seat per workspace. DOM controls and effects both capture on the
// initiating document, independent of which projections come and go.
export function captureSpatialPointer(input: DesktopInput, root: HTMLElement, event: PointerEvent,
  view: View, name: string | undefined, receive: (point: Point, type: 'drag' | 'up' | 'cancel', moved: boolean) => void, movingWindow = false) {
  input.cancel?.();
  const win = root.ownerDocument.defaultView!;
  const pointer = event.pointerId;
  const abort = new AbortController();
  const options = { capture: true, signal: abort.signal };
  let native: 'pending' | 'held' | undefined, lost = false;
  let stop: (() => void) | undefined;
  const origin = movingWindow ? { x: event.screenX, y: event.screenY }
    : project({ x: event.clientX, y: event.clientY }, view);
  let last = origin, moved = false, lastPointerAt = -Infinity;
  function finish(type: 'up' | 'cancel') {
    if (abort.signal.aborted) return;
    abort.abort();
    if (input.drag === forward) { input.drag = undefined; input.cancel = undefined; }
    stop?.();
    if (root.hasPointerCapture(pointer)) root.releasePointerCapture(pointer);
    receive(last, type, moved);
  }
  function cancel() { finish('cancel'); }
  function sample(point: Point, up: boolean) {
    last = point;
    if (!moved && Math.hypot(point.x - origin.x, point.y - origin.y) >= 4 * view.scale) moved = true;
    if (up) finish('up');
    else receive(point, 'drag', moved);
  }
  function forward(e: PointerEvent, source: Pick<Scene,'view'>) {
    if (e.type === 'pointerdown') return cancel();
    if (!source.view || (e.type === 'pointermove' && e.buttons === 0)) return;
    if (lost && native === 'held' && e.type !== 'pointerup') return;
    lastPointerAt = performance.now();
    sample(project({ x: e.clientX, y: e.clientY }, source.view), e.type === 'pointerup');
  }
  function route(e: PointerEvent) {
    if (e.pointerId !== pointer) return;
    if (movingWindow) sample({ x: e.screenX, y: e.screenY }, e.type === 'pointerup');
    else forward(e, { view });
    e.stopImmediatePropagation();
  }
  function lose() { if (native) lost = true; else cancel(); }
  root.setPointerCapture(pointer);
  input.drag = forward;
  input.cancel = cancel;
  // Listen on the window, including release over a different element.
  for (const type of ['pointermove','pointerup'] as const) win.addEventListener(type, route, options);
  for (const type of ['lostpointercapture','pointercancel'] as const)
    root.addEventListener(type, e => { if (e.pointerId === pointer) lose(); }, options);
  win.addEventListener('blur', lose, options);
  win.addEventListener('keydown', e => { if (e.key === 'Escape') cancel(); }, options);
  if (name !== undefined && event.pointerType === 'mouse' && window.electronAPI?.captureEffectDrag) {
    native = 'pending';
    stop = window.electronAPI.captureEffectDrag(name, data => {
      if (abort.signal.aborted) return;
      if (data.type === 'cancel') return cancel();
      if (data.type === 'idle') {
        native = undefined;
        if (lost) cancel();
        return;
      }
      native = 'held';
      // Chromium supplies display-rate input. The system sampler covers gaps
      // between windows and lost capture, and always reports physical release.
      if (data.type === 'held' && !lost && performance.now() - lastPointerAt < 32) return;
      sample({ x: data.x, y: data.y }, data.type === 'up');
    });
  }
  return cancel;
}

// A theme and multiple instances can draw into the same overlay. Resolve
// overlaps by paint order, independently of the order their frames finished loading.
type HitLayer = {
  frame: HTMLIFrameElement; hit: (event: PointerEvent) => number; leave: () => void;
};
const layers = new WeakMap<HTMLElement, Set<HitLayer>>();

// Keep frames inert. Hit-test only opted-in shapes, using the frame's actual
// scrolled origin rather than the last scroll event delivered to the sandbox.
export function effectInteraction(frame: HTMLIFrameElement, scene: Scene, port: MessagePort,
  desktop?: DesktopInput, seat?: DesktopInput) {
  const host = frame.parentElement!;
  const root = frame.dataset.effectLayer === 'ContentOverlay' ? host.closest<HTMLElement>('[data-chat-messages]')! : host;
  const win = root.ownerDocument.defaultView!;
  const localInput: DesktopInput = seat ?? {};
  const zones = new Map<number, Zone>();
  const nearby = new Set<number>();
  let cursor: Point | undefined;
  function leave(id: number) {
    if (nearby.delete(id)) port.postMessage({ proximity: { id, type: 'leave', distance: null, direction: null } });
  }
  function sense(z: Zone) {
    if (!z.proximity || !cursor || !scene.visible) return leave(z.id);
    const dx = cursor.x - z.x - z.width / 2, dy = cursor.y - z.y - z.height / 2;
    const distance = Math.hypot(Math.max(0, Math.abs(dx) - z.width / 2), Math.max(0, Math.abs(dy) - z.height / 2))
      * (scene.view?.scale ?? 1);
    if (distance > z.proximity || !exposed(z, cursor.x, cursor.y)) return leave(z.id);
    const length = Math.hypot(dx, dy) || 1;
    port.postMessage({ proximity: { id: z.id, type: nearby.has(z.id) ? 'move' : 'enter',
      distance, direction: { x: dx / length, y: dy / length } } });
    nearby.add(z.id);
  }
  function clearCursor() {
    cursor = undefined;
    nearby.forEach(leave);
  }
  let hover = 0, clickUntil = 0, capturedClick = -1;
  let active: { id: number; pointer: number; stop?: () => void } | undefined;
  let point = { x: 0, y: 0, dx: 0, dy: 0 };
  function emit(type: Interaction['type'], id: number) {
    port.postMessage({ interaction: { id, type, ...point, buttons: active ? 1 : 0 } });
  }
  function exposed(zone: Zone, x: number, y: number) {
    if (!desktop || zone.windowId == null) return true;
    const view = scene.view;
    if (!view) return false;
    const sx = view.x + x * view.scale, sy = view.y + y * view.scale;
    for (const w of desktop.windows ?? []) {
      if (!w.visible || w.minimized) continue;
      if (w.id === zone.windowId) return true;
      const r = w.rect;
      if (sx >= r.x && sy >= r.y && sx < r.x + r.width && sy < r.y + r.height) return false;
    }
    return zone.windowId === DESKTOP_PLANE;
  }
  function checkHover() {
    const z = zones.get(hover);
    if (!active && z && !exposed(z, point.x, point.y)) over(0);
  }
  function over(id: number) {
    if (hover === id) return;
    if (hover) emit('leave', hover);
    if (desktop && !!hover !== !!id && !win.closed) window.electronAPI.effectScreenHit(win.name, !!id);
    if (desktop) {
      if (id) desktop.checkHover = checkHover;
      else if (desktop.checkHover === checkHover) desktop.checkHover = undefined;
    }
    hover = id;
    if (id) emit('enter', id);
  }
  function reset() {
    clearCursor();
    active?.stop?.();
    over(0);
    clickUntil = 0;
    capturedClick = -1;
  }
  function begin(e: PointerEvent, id: number, x: number, y: number, target = root, direct = false) {
    const view = scene.view ?? { id: 0, x: 0, y: 0, scale: 1 };
    const zoom = direct ? window.electronAPI.getZoomFactor() : 1;
    const source = direct ? { id: 0, x: e.screenX - e.clientX * zoom, y: e.screenY - e.clientY * zoom, scale: zoom } : view;
    const origin = { x, y };
    const capture = { id, pointer: e.pointerId, stop: undefined as (() => void) | undefined };
    point = { x, y, dx: 0, dy: 0 };
    active = capture;
    capture.stop = captureSpatialPointer(desktop ?? localInput, target, e, source, desktop ? (direct ? '' : win.name ?? '') : undefined, (screen, type, moved) => {
      if (active !== capture) return;
      if (type === 'cancel') {
        active = undefined;
        emit('cancel', id);
        return over(0);
      }
      const local = project(screen, view, true);
      const x = local.x - scene.origin.x, y = local.y - scene.origin.y;
      const changed = point.x !== x || point.y !== y;
      point = { x, y, dx: x - origin.x, dy: y - origin.y };
      if (changed && moved && (type !== 'up' || desktop)) emit('drag', id);
      if (type !== 'up') return;
      active = undefined;
      capturedClick = e.pointerId;
      emit('up', id);
      if (!moved) { clickUntil = performance.now() + 800; emit('click', id); }
      over(0);
    });
    emit('down', id);
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  // An attached projection may draw in the owner document while its hit zone
  // is registered on a monitor. A down delivered to that owner is authoritative.
  function attached(e: PointerEvent, windowId: number) {
    if (!desktop || !scene.view || !scene.visible || active || !zones.size) return false;
    const p = project({ x: e.screenX, y: e.screenY }, scene.view, true);
    // A monitor can have the same zone registered off its visible edge.
    if (p.x < 0 || p.y < 0 || p.x >= scene.width || p.y >= scene.height) return false;
    for (const z of [...zones.values()].reverse()) {
      if (z.passive || z.windowId !== windowId || p.x < z.x || p.x >= z.x + z.width || p.y < z.y || p.y >= z.y + z.height) continue;
      begin(e, z.id, p.x, p.y, (e.target as Element).ownerDocument.documentElement, true);
      return true;
    }
    return false;
  }
  if (desktop) (desktop.attached ??= new Set()).add(attached);
  function hitAt(e: PointerEvent) {
    if (!scene.visible || !zones.size) return 0;
    const box = frame.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    let hit = 0;
    for (const z of zones.values())
      if (!z.passive && x >= z.x && y >= z.y && x < z.x + z.width && y < z.y + z.height && exposed(z, x, y)) hit = z.id;
    return hit;
  }
  const peers = layers.get(root) ?? new Set<HitLayer>();
  const layer = { frame, hit: hitAt, leave: () => { if (!active) over(0); } };
  peers.add(layer);
  layers.set(root, peers);

  function pointer(e: PointerEvent) {
    if (!scene.visible || !e.isPrimary || !e.isTrusted) return;
    if (e.pointerType === 'mouse' && e.type === 'pointermove' && zones.size) {
      cursor = { x: e.clientX - scene.origin.x, y: e.clientY - scene.origin.y };
      for (const z of zones.values()) if (z.proximity) sense(z);
    }
    if (desktop?.drag && e.pointerType === 'mouse') {
      desktop.drag(e, scene);
      if (e.type !== 'pointerdown') {
        e.stopImmediatePropagation();
        return;
      }
    }
    if (active) { localInput.drag?.(e, { ...scene, view: scene.view ?? { id: 0, x: 0, y: 0, scale: 1 } }); return; }
    point = { x: e.clientX - scene.origin.x, y: e.clientY - scene.origin.y, dx: 0, dy: 0 };
    if (!zones.size || e.type === 'pointerup' || e.buttons && e.type === 'pointermove') return;
    // The preview dialog encloses the entire scene. Controls inside it still win.
    const control = (e.target as Element).closest('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=slider],[data-native-overlay]');
    if (control && (!frame.dataset.widgetEffect?.startsWith('preview-') || root.contains(control))) return over(0);
    const hit = hitAt(e);
    if (hit && peers.size > 1) {
      for (const other of peers)
        if (other !== layer && (frame.compareDocumentPosition(other.frame) & Node.DOCUMENT_POSITION_FOLLOWING) && other.hit(e))
          return over(0);
      // Release the previous hit before enabling mouse input for this frame.
      for (const other of peers) if (other !== layer) other.leave();
    }
    over(hit);
    if (!hit || e.type !== 'pointerdown' || e.button !== 0) return;
    begin(e, hit, point.x, point.y);
  }
  const abort = new AbortController();
  const options = { capture: true, signal: abort.signal };
  // Chromium dispatches a click on the capture target even after a drag.
  // Don't also trigger a background click effect or dismiss a dialog.
  win.addEventListener('pointerdown', () => { capturedClick = -1; }, options);
  win.addEventListener('click', e => {
    if (capturedClick < 0 || !e.detail || e.pointerId !== capturedClick || e.target !== root) return;
    capturedClick = -1;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, options);
  for (const type of ['pointermove', 'pointerdown', 'pointerup'] as const) root.addEventListener(type, pointer, options);
  function exit() { clearCursor(); if (!active) over(0); }
  root.addEventListener('pointerleave', exit, { signal: abort.signal });
  win.addEventListener('blur', exit, options);
  return {
    update(z: Zone) {
      if (!Number.isSafeInteger(z.id) || z.id <= 0) return;
      if (![z.x, z.y, z.width, z.height].every(Number.isFinite) || z.width <= 0 || z.height <= 0
        || z.width > (desktop ? 256 : 512) || z.height > (desktop ? 256 : 512)) {
        zones.delete(z.id);
        leave(z.id);
        // Removing the original hit area must not release a drag crossing a display edge.
        if (active?.id === z.id) {
          if (!desktop?.drag) reset();
        } else if (hover === z.id) over(0);
      } else if (zones.size < (desktop ? 8 : 64) || zones.has(z.id)) {
        const radius = z.proximity ?? 0;
        z = { ...z, proximity: Number.isFinite(radius) ? Math.min(256, Math.max(0, radius)) : 0 };
        zones.set(z.id, z);
        sense(z);
        if (hover === z.id && !active) {
          const outside = point.x < z.x || point.y < z.y || point.x >= z.x + z.width || point.y >= z.y + z.height;
          if (z.passive || (desktop && (outside || !exposed(z, point.x, point.y)))) over(0);
        }
      }
    },
    consumeClick() {
      if (!scene.visible || performance.now() > clickUntil) return false;
      clickUntil = 0;
      return true;
    },
    reset,
    dispose() { desktop?.attached?.delete(attached); peers.delete(layer); reset(); abort.abort(); },
  };
}
