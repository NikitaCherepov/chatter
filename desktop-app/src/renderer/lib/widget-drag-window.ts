import { syncAppearance } from '../components/DetachedWindow';

type Bounds = { x: number; y: number; width: number; height: number };
type Point = Pick<Bounds, 'x' | 'y'>;

// Leave the grip and pointer capture in the source document. The single live
// widget travels in a click-through window, without reshaping a monitor per frame.
export function openWidgetDragWindow(host: HTMLElement, instanceId?: string) {
  const parent = host.parentNode;
  if (!parent || !window.electronAPI?.moveWidgetDrag) return;
  const name = 'chatter-widget-drag-' + crypto.randomUUID();
  const child = window.open('about:blank', name, 'popup');
  if (!child) return;
  const before = host.nextSibling;
  const unsubscribe = syncAppearance(child);
  const { body, head } = child.document;
  const style = child.document.createElement('style');
  style.textContent = 'html,body{background:transparent!important;overflow:hidden!important;margin:0!important}';
  head.append(style);
  body.dataset.widgetDragWindow = '';
  body.append(host);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    unsubscribe();
    if (host.parentNode === body) parent!.insertBefore(host, before?.parentNode === parent ? before : null);
    if (!child!.closed) child!.close();
  }
  child.addEventListener('pagehide', close, { once: true });
  return {
    move(rect: Bounds) {
      if (closed) return;
      const { x, y, width, height } = rect;
      body.style.width = Math.round(width) + 'px';
      body.style.height = Math.round(height) + 'px';
      window.electronAPI.moveWidgetDrag(name, {
        x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height),
      }, instanceId);
    },
    target(point: Point) {
      return window.electronAPI.widgetDropTarget(name, point).catch(() => null);
    },
    close,
  };
}
