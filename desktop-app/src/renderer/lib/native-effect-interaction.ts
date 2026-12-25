import type { Scene } from './native-effect-scene';

type Zone = { id: number; x: number; y: number; width: number; height: number };
export type Interaction = {
  id: number; type: 'enter' | 'leave' | 'down' | 'drag' | 'up' | 'click' | 'cancel';
  x: number; y: number; dx: number; dy: number;
};

// A drag belongs to its initiating view even when Chromium delivers the next
// pointer event to the transparent window on the neighbouring monitor.
export type DesktopInput = { drag?: (event: PointerEvent, source: Scene) => void };

// Keep frames inert. Hit-test only opted-in shapes, using the frame's actual
// scrolled origin rather than the last scroll event delivered to the sandbox.
export function effectInteraction(frame: HTMLIFrameElement, scene: Scene, port: MessagePort,
  desktop?: DesktopInput) {
  const host = frame.parentElement!;
  const root = frame.dataset.effectLayer === 'ContentOverlay' ? host.closest<HTMLElement>('[data-chat-messages]')! : host;
  const win = root.ownerDocument.defaultView!;
  const zones = new Map<number, Zone>();
  let hover = 0, clickUntil = 0, capturedClick = -1;
  let active: { id: number; pointer: number; x: number; y: number; moved: boolean } | undefined;
  let point = { x: 0, y: 0, dx: 0, dy: 0 };
  function emit(type: Interaction['type'], id: number) {
    port.postMessage({ interaction: { id, type, ...point } });
  }
  function over(id: number) {
    if (hover === id) return;
    if (hover) emit('leave', hover);
    if (desktop && !!hover !== !!id && !win.closed) window.electronAPI.effectScreenHit(win.name, !!id);
    hover = id;
    if (id) emit('enter', id);
  }
  function reset() {
    const drag = active;
    active = undefined;
    if (drag) {
      if (desktop?.drag === forward) desktop.drag = undefined;
      emit('cancel', drag.id);
      if (root.hasPointerCapture(drag.pointer)) root.releasePointerCapture(drag.pointer);
    }
    over(0);
    clickUntil = 0;
    capturedClick = -1;
  }
  function forward(e: PointerEvent, source: Scene) {
    if (!active || !scene.view || !source.view) return;
    if (e.type === 'pointerdown') return reset();
    pointer(e, (source.view.x + e.clientX * source.view.scale - scene.view.x) / scene.view.scale,
      (source.view.y + e.clientY * source.view.scale - scene.view.y) / scene.view.scale);
  }
  function pointer(e: PointerEvent, clientX = e.clientX, clientY = e.clientY) {
    if (!scene.visible || !e.isPrimary || !e.isTrusted || (active && e.pointerId !== active.pointer)) return;
    if (!active && desktop?.drag && e.pointerType === 'mouse') return desktop.drag(e, scene);
    point = { x: clientX - scene.origin.x, y: clientY - scene.origin.y,
      dx: active ? clientX - active.x : 0, dy: active ? clientY - active.y : 0 };
    if (active) {
      if (Math.hypot(point.dx, point.dy) >= 4) active.moved = true;
      if (e.type === 'pointermove' && active.moved) emit('drag', active.id);
      if (e.type === 'pointerup' || (desktop && e.type === 'pointermove' && !e.buttons && e.view !== win)) {
        const { id, moved } = active;
        active = undefined;
        if (desktop?.drag === forward) {
          desktop.drag = undefined;
          if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
        }
        capturedClick = e.pointerId;
        emit('up', id);
        if (!moved) {
          clickUntil = performance.now() + 800;
          emit('click', id);
        }
        over(0);
      }
      e.stopImmediatePropagation();
      return;
    }
    if (!zones.size || e.type === 'pointerup' || e.buttons && e.type === 'pointermove') return;
    if ((e.target as Element).closest('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=slider],[data-native-overlay]'))
      return over(0);
    const box = frame.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    let hit = 0;
    for (const z of zones.values())
      if (x >= z.x && y >= z.y && x < z.x + z.width && y < z.y + z.height) hit = z.id;
    over(hit);
    if (!hit || e.type !== 'pointerdown' || e.button !== 0) return;
    root.setPointerCapture(e.pointerId);
    active = { id: hit, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    if (desktop && e.pointerType === 'mouse') desktop.drag = forward;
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
  root.addEventListener('lostpointercapture', e => { if (active?.pointer === e.pointerId) reset(); }, options);
  root.addEventListener('pointercancel', reset, options);
  win.addEventListener('blur', reset, options);
  return {
    update(z: Zone) {
      if (!Number.isSafeInteger(z.id) || z.id <= 0) return;
      if (![z.x, z.y, z.width, z.height].every(Number.isFinite) || z.width <= 0 || z.height <= 0
        || z.width > (desktop ? 256 : 512) || z.height > (desktop ? 256 : 512)) {
        zones.delete(z.id);
        if (active?.id === z.id) reset();
        else if (hover === z.id) over(0);
      } else if (zones.size < (desktop ? 8 : 64) || zones.has(z.id)) {
        zones.set(z.id, z);
        if (desktop && hover === z.id && !active && (point.x < z.x || point.y < z.y ||
          point.x >= z.x + z.width || point.y >= z.y + z.height)) over(0);
      }
    },
    consumeClick() {
      if (!scene.visible || performance.now() > clickUntil) return false;
      clickUntil = 0;
      return true;
    },
    reset,
    dispose() { reset(); abort.abort(); },
  };
}
