import { captureSpatialPointer, type DesktopInput } from '../lib/native-effect-interaction';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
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

// Tray/taskbar hosts are actual OS windows. Their manual controls use the same
// pointer lifetime as the rest of the SDK, with no monitor projection.
function useWidgetGesture(onGesture: (active: boolean) => void,
  apply: (start: Bounds, dx: number, dy: number, final: boolean, edge?: ResizeEdge) => void) {
  const seat = useRef<DesktopInput>({});
  useEffect(() => () => seat.current.cancel?.(), []);
  return (edge?: ResizeEdge) => ({
    onPointerDown(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary || seat.current.drag) return;
      event.preventDefault();
      const bounds = { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight };
      const origin = { x: event.screenX, y: event.screenY };
      onGesture(true);
      captureSpatialPointer(seat.current, event.currentTarget as HTMLElement, event.nativeEvent,
        { ...bounds, scale: 1, id: 0 }, undefined, (point, type) => {
          if (type !== 'drag') onGesture(false);
          if (type !== 'cancel') apply(bounds, point.x - origin.x, point.y - origin.y, type === 'up', edge);
        }, true);
    },
  });
}

export function MoveWidget({ nativeDrag }: { nativeDrag?: boolean }) {
  const { t } = useTranslation();
  const [moving, setMoving] = useState(false);
  const gesture = useWidgetGesture(setMoving, (start, dx, dy) => {
    void window.electronAPI.moveNativeWidget({ x: start.x + dx, y: start.y + dy }).catch(() => {});
  });
  return <span className={s.drag} title={moving ? undefined : t('widgets.drag')} data-moving={moving || undefined}
    data-native-drag={nativeDrag || undefined} aria-hidden="true"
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

export function ResizeWidget({ onGesture }: { onGesture: (active: boolean) => void }) {
  const { t } = useTranslation();
  const label = t('widgets.resizeNative');
  const reset = () => void window.electronAPI.resetNativeWidgetSize().catch(() => {});
  const send = (start: Bounds, dx: number, dy: number, final: boolean, edge: ResizeEdge = 'se') => {
    const width = start.width + (edge === 'w' ? -dx : edge === 'e' || edge === 'se' ? dx : 0);
    const height = start.height + (edge === 'n' ? -dy : edge === 's' || edge === 'se' ? dy : 0);
    void window.electronAPI.resizeNativeWidget({ width, height, edge }).catch(() => {});
  };
  const gesture = useWidgetGesture(onGesture, send);
  return <>{RESIZE_EDGES.map(edge => <button key={edge} type="button" className={s.resize}
    data-resize-edge={edge} title={edge === 'se' ? label : undefined}
    aria-label={edge === 'se' ? label : undefined} aria-hidden={edge !== 'se' || undefined}
    tabIndex={edge === 'se' ? 0 : -1}
    onDoubleClick={reset}
    {...gesture(edge)}
    onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); reset(); return; }
      const offsets: Record<string, [number, number]> = {
        ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16],
      };
      const direction = offsets[event.key];
      if (!direction) return;
      event.preventDefault();
      send({ x: 0, y: 0, width: window.outerWidth, height: window.outerHeight }, ...direction, true);
    }}
  >{edge === 'se' ? '⌟' : ''}</button>)}</>;
}
