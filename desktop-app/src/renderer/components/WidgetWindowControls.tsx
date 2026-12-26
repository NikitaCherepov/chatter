import { type PointerEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { widgetPlacementOptions } from '../../main/widget-placements';
import { WIDGET_SHAPES } from '../../main/widget-shape';
import s from '../NativeWidgetApp.module.scss';

export function useWidgetPlacementMenu(taskbar = false) {
  const { t } = useTranslation();
  return (id: string) => void window.electronAPI.chooseNativeWidgetPlacement(id, Object.fromEntries([
    ['placement', t('widgets.placement')],
    ['close', t(taskbar ? 'widgets.minimize' : 'common.close')],
    ['remove', t('widgets.remove')],
    ...WIDGET_SHAPES.map(key => [key, t('widgets.shapes.' + key)]),
    ...widgetPlacementOptions(window.electronAPI.platform).map(key => [key, t('widgets.place.' + key)]),
  ]));
}

type Bounds = { x: number; y: number; width: number; height: number };
const RESIZE_EDGES = ['n', 'e', 's', 'w', 'se'] as const;
type ResizeEdge = typeof RESIZE_EDGES[number];

// Read native bounds at pointer-down. Portal cards already have screen DIP bounds.
function useWidgetGesture(bounds: Bounds | undefined, onGesture: (active: boolean) => void,
  apply: (start: Bounds, dx: number, dy: number, final: boolean, edge?: ResizeEdge, event?: PointerEvent, cancelled?: boolean) => void) {
  const drag = useRef<{ id: number; changed?: boolean; x: number; y: number; bounds: Bounds; edge?: ResizeEdge; dx: number; dy: number }>(undefined);
  const move = (event: PointerEvent, final = false, cancelled = false) => {
    const start = drag.current;
    if (!start || event.pointerId !== start.id) return;
    const dx = start.edge === 'n' || start.edge === 's' ? 0 : cancelled ? start.dx : event.screenX - start.x;
    const dy = start.edge === 'w' || start.edge === 'e' ? 0 : cancelled ? start.dy : event.screenY - start.y;
    if (final) {
      drag.current = undefined;
      onGesture(false);
    }
    if (dx === start.dx && dy === start.dy && (!final || !bounds || !start.changed)) return;
    start.changed = true;
    start.dx = dx;
    start.dy = dy;
    apply(start.bounds, dx, dy, final, start.edge, event, cancelled);
  };
  return (edge?: ResizeEdge) => ({
    onPointerDown(event: PointerEvent) {
      if (event.button !== 0 || drag.current) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.screenX, y: event.screenY, edge, dx: 0, dy: 0,
        bounds: bounds ?? { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight } };
      onGesture(true);
    },
    onPointerMove: (event: PointerEvent) => move(event),
    onPointerUp: (event: PointerEvent) => move(event, true),
    onPointerCancel: (event: PointerEvent) => move(event, true, true),
    onLostPointerCapture: (event: PointerEvent) => move(event, true, true),
  });
}

export function MoveWidget({ nativeDrag, bounds, onMove }: {
  nativeDrag?: boolean; bounds?: Bounds;
  onMove?: (rect: Bounds, final: boolean, point: { x: number; y: number }, cancelled: boolean) => void;
}) {
  const { t } = useTranslation();
  const [moving, setMoving] = useState(false);
  const gesture = useWidgetGesture(bounds, setMoving, (start, dx, dy, final, _edge, event, cancelled) => {
    const x = start.x + dx, y = start.y + dy;
    if (onMove && event) onMove(cancelled ? start : { ...start, x, y }, final, { x: event.screenX, y: event.screenY }, !!cancelled);
    else void window.electronAPI.moveNativeWidget({ x, y }).catch(() => {});
  });
  return <span className={s.drag} title={moving ? undefined : t('widgets.drag')} data-moving={moving || undefined}
    data-native-drag={nativeDrag || undefined} data-desktop-drag={bounds ? '' : undefined} aria-hidden="true"
    {...nativeDrag ? {} : gesture()} />;
}

export function PlacementButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const label = t('widgets.shape');
  return <button type="button" className={s.return} title={label} aria-label={label} aria-haspopup="menu"
    onClick={onClick}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="2.5" y="4" width="12" height="7" rx="1.5"/><rect x="16.5" y="4" width="5" height="15" rx="1.5"/>
      <rect x="6.5" y="13" width="8" height="7" rx="1.5"/>
    </svg>
  </button>;
}

export function ResizeWidget({ onGesture, bounds, onResize, onReset }: {
  onGesture: (active: boolean) => void;
  bounds?: Bounds;
  onResize?: (start: Bounds, width: number, height: number, edge: ResizeEdge, final: boolean) => void;
  onReset?: () => void;
}) {
  const { t } = useTranslation();
  const label = t('widgets.resizeNative');
  const reset = onReset ?? (() => void window.electronAPI.resetNativeWidgetSize().catch(() => {}));
  const send = (start: Bounds, dx: number, dy: number, final: boolean, edge: ResizeEdge = 'se') => {
    const width = start.width + (edge === 'w' ? -dx : edge === 'e' || edge === 'se' ? dx : 0);
    const height = start.height + (edge === 'n' ? -dy : edge === 's' || edge === 'se' ? dy : 0);
    if (onResize) onResize(start, width, height, edge, final);
    else void window.electronAPI.resizeNativeWidget({ width, height, edge }).catch(() => {});
  };
  const gesture = useWidgetGesture(bounds, onGesture, send);
  return <>{RESIZE_EDGES.map(edge => <button key={edge} type="button" className={s.resize}
    data-resize-edge={edge} title={edge === 'se' ? label : undefined}
    aria-label={edge === 'se' ? label : undefined} aria-hidden={edge !== 'se' || undefined}
    tabIndex={edge === 'se' ? 0 : -1}
    onDoubleClick={reset}
    data-desktop-resize={bounds && edge}
    {...gesture(edge)}
    onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); reset(); return; }
      const offsets: Record<string, [number, number]> = {
        ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16],
      };
      const direction = offsets[event.key];
      if (!direction) return;
      event.preventDefault();
      send(bounds ?? { x: 0, y: 0, width: window.outerWidth, height: window.outerHeight }, ...direction, true);
    }}
  >{edge === 'se' ? '⌟' : ''}</button>)}</>;
}
