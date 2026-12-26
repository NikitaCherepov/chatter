import type { Scene } from './native-effect-scene';

type Zone = { id: number; windowId?: number; x: number; y: number; width: number; height: number };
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
};

// A theme and multiple instances can draw into the same overlay. Resolve
// overlaps by paint order, independently of the order their frames finished loading.
type HitLayer = {
  frame: HTMLIFrameElement; hit: (event: PointerEvent) => number; leave: () => void;
};
const layers = new WeakMap<HTMLElement, Set<HitLayer>>();

// Keep frames inert. Hit-test only opted-in shapes, using the frame's actual
// scrolled origin rather than the last scroll event delivered to the sandbox.
export function effectInteraction(frame: HTMLIFrameElement, scene: Scene, port: MessagePort,
  desktop?: DesktopInput) {
  const host = frame.parentElement!;
  const root = frame.dataset.effectLayer === 'ContentOverlay' ? host.closest<HTMLElement>('[data-chat-messages]')! : host;
  const win = root.ownerDocument.defaultView!;
  const zones = new Map<number, Zone>();
  let hover = 0, clickUntil = 0, capturedClick = -1;
  let active: {
    id: number; pointer: number; x: number; y: number; moved: boolean;
    native?: 'pending' | 'held'; lost?: boolean; stop?: () => void;
  } | undefined;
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
    return false;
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
  function release() {
    const drag = active!;
    active = undefined;
    if (desktop?.drag === forward) desktop.drag = undefined;
    drag.stop?.();
    if (root.hasPointerCapture(drag.pointer)) root.releasePointerCapture(drag.pointer);
    return drag;
  }
  function reset() {
    if (active) emit('cancel', release().id);
    over(0);
    clickUntil = 0;
    capturedClick = -1;
  }
  function advance(clientX: number, clientY: number, up: boolean) {
    const drag = active!;
    const x = clientX - scene.origin.x, y = clientY - scene.origin.y;
    const changed = point.x !== x || point.y !== y;
    point = { x, y, dx: clientX - drag.x, dy: clientY - drag.y };
    if (Math.hypot(point.dx, point.dy) >= 4) drag.moved = true;
    // A quick release may contain the last movement between two desktop samples.
    if (drag.moved && changed && (!up || desktop)) emit('drag', drag.id);
    if (!up) return;
    release();
    capturedClick = drag.pointer;
    emit('up', drag.id);
    if (!drag.moved) {
      clickUntil = performance.now() + 800;
      emit('click', drag.id);
    }
    over(0);
  }
  function screenPoint(x: number, y: number, up: boolean) {
    const view = scene.view;
    if (view) advance((x - view.x) / view.scale, (y - view.y) / view.scale, up);
  }
  // Forward Chromium events while the native sampler is starting or unavailable.
  // A pass-through window can report buttons=0 even though the mouse is held.
  function forward(e: PointerEvent, source: Scene) {
    if (!active || !source.view) return;
    if (e.type === 'pointerdown') return reset();
    if (active.native === 'held' || (e.type === 'pointermove' && !(e.buttons & 1))) return;
    screenPoint(source.view.x + e.clientX * source.view.scale,
      source.view.y + e.clientY * source.view.scale, e.type === 'pointerup');
  }
  function captureMouse() {
    const drag = active!;
    desktop!.drag = forward;
    if (!window.electronAPI.captureEffectDrag) return;
    drag.native = 'pending';
    drag.stop = window.electronAPI.captureEffectDrag(win.name, sample => {
      if (active !== drag) return;
      if (sample.type === 'cancel') return reset();
      if (sample.type === 'idle') {
        drag.native = undefined;
        if (drag.lost) reset();
        return;
      }
      drag.native = 'held';
      screenPoint(sample.x, sample.y, sample.type === 'up');
    });
  }
  function lost() {
    if (active?.native) active.lost = true;
    else reset();
  }
  function hitAt(e: PointerEvent) {
    if (!scene.visible || !zones.size) return 0;
    const box = frame.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    let hit = 0;
    for (const z of zones.values())
      if (x >= z.x && y >= z.y && x < z.x + z.width && y < z.y + z.height && exposed(z, x, y)) hit = z.id;
    return hit;
  }
  const peers = layers.get(root) ?? new Set<HitLayer>();
  const layer = { frame, hit: hitAt, leave: () => { if (!active) over(0); } };
  peers.add(layer);
  layers.set(root, peers);

  function pointer(e: PointerEvent) {
    if (!scene.visible || !e.isPrimary || !e.isTrusted) return;
    if (desktop?.drag && e.pointerType === 'mouse') {
      desktop.drag(e, scene);
      if (e.type !== 'pointerdown') {
        e.stopImmediatePropagation();
        return;
      }
    }
    if (active) {
      if (e.pointerId !== active.pointer) return;
      advance(e.clientX, e.clientY, e.type === 'pointerup');
      e.stopImmediatePropagation();
      return;
    }
    point = { x: e.clientX - scene.origin.x, y: e.clientY - scene.origin.y, dx: 0, dy: 0 };
    if (!zones.size || e.type === 'pointerup' || e.buttons && e.type === 'pointermove') return;
    if ((e.target as Element).closest('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=slider],[data-native-overlay]'))
      return over(0);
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
    root.setPointerCapture(e.pointerId);
    active = { id: hit, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    if (desktop && e.pointerType === 'mouse') captureMouse();
    emit('down', hit);
    e.preventDefault();
    e.stopImmediatePropagation();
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
  root.addEventListener('pointerleave', () => { if (!active) over(0); }, { signal: abort.signal });
  root.addEventListener('lostpointercapture', e => { if (active?.pointer === e.pointerId) lost(); }, options);
  root.addEventListener('pointercancel', e => { if (active?.pointer === e.pointerId) lost(); }, options);
  win.addEventListener('blur', lost, options);
  return {
    update(z: Zone) {
      if (!Number.isSafeInteger(z.id) || z.id <= 0) return;
      if (![z.x, z.y, z.width, z.height].every(Number.isFinite) || z.width <= 0 || z.height <= 0
        || z.width > (desktop ? 256 : 512) || z.height > (desktop ? 256 : 512)) {
        zones.delete(z.id);
        // Removing the original hit area must not release a drag crossing a display edge.
        if (active?.id === z.id) {
          if (desktop?.drag !== forward) reset();
        } else if (hover === z.id) over(0);
      } else if (zones.size < (desktop ? 8 : 64) || zones.has(z.id)) {
        zones.set(z.id, z);
        if (desktop && hover === z.id && !active && (point.x < z.x || point.y < z.y ||
          point.x >= z.x + z.width || point.y >= z.y + z.height || !exposed(z, point.x, point.y))) over(0);
      }
    },
    consumeClick() {
      if (!scene.visible || performance.now() > clickUntil) return false;
      clickUntil = 0;
      return true;
    },
    reset,
    dispose() { peers.delete(layer); reset(); abort.abort(); },
  };
}
