import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScreenDisplay } from '../../main/effect-desktop';
import type { WidgetInstance, WidgetSnapshot } from '../../main/widgets';
import { resolveWidgetShapeSize } from '../../main/widget-shape';
import { appearanceConversation } from '../../main/appearance-shell-types';
import { openWidgetDragWindow } from '../lib/widget-drag-window';
import { localWidgetSpeechSource } from '../lib/native-widget-speech';
import { WidgetWorkspaceContext } from '../lib/widget-workspace-context';
import { DesktopContext } from './DesktopLayer';
import type { DesktopSlot } from './DesktopWidgets';
import { WindowWidgetContent } from './WindowWidgetContent';
import { WidgetUpdateButton } from './WidgetUpdateButton';
import { MoveWidget, PlacementButton, ResizeWidget } from './WidgetWindowControls';
import native from '../NativeWidgetApp.module.scss';
import s from './DesktopWidget.module.scss';

type Bounds = Pick<WidgetInstance, 'x' | 'y' | 'width' | 'height'>;
export type DesktopContent = Pick<React.ComponentProps<typeof WindowWidgetContent>, 'speech' | 'speechSource'> & {
  recovery?: React.ReactNode;
};
type Props = {
  standalone?: DesktopContent;
  onSlot?: DesktopSlot;
  shared: boolean;
  instance: WidgetInstance;
  profile: WidgetSnapshot['profiles'][number];
  scope: string;
  rect: Bounds;
  display: ScreenDisplay;
  displays: ScreenDisplay[];
  pending?: boolean;
  manualSize?: boolean;
  stack: number;
  onBounds: (rect: Bounds, manualSize?: boolean, final?: boolean) => void;
  onReturn: (point: { x: number; y: number }, offset: { x: number; y: number }) => void;
  onMenu: () => void;
  onUpdate: () => void;
  onClose: () => void;
  onReset: () => void;
  onRaise: () => void;
};

export function DesktopWidget({ instance, profile, scope, rect, display, displays, pending, manualSize,
  standalone, onSlot, shared, stack, onBounds, onReturn, onMenu, onUpdate, onClose, onReset, onRaise }: Props) {
  const { t } = useTranslation();
  const [resizing, setResizing] = useState(false);
  const runtime = useContext(DesktopContext);
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!onSlot) return;
    onSlot(instance.id, content.current);
    return () => onSlot(instance.id, null);
  }, [instance.id, onSlot]);
  const drag = useRef<ReturnType<typeof openWidgetDragWindow> | null>(undefined);
  useLayoutEffect(() => () => {
    drag.current?.close();
    drag.current = undefined;
  }, []);
  const move = async (next: Bounds, final: boolean, point: {x: number; y: number}, cancelled: boolean) => {
    if (!content.current) return;
    if (!final) {
      // Keep ordinary moves in the same document. Adopting a live DOM subtree
      // into a new window can restart CSS animations and change its viewport.
      if (!shared && drag.current === undefined) {
        const main = runtime?.input.windows?.find(w => w.kind === 'main' && w.visible)?.rect;
        const overlaps = (area: Bounds) => next.x < area.x + area.width && next.x + next.width > area.x &&
          next.y < area.y + area.height && next.y + next.height > area.y;
        // A taskbar or an outer edge isn't a destination. Clamp there in the current layer.
        const crosses = displays.some(other => other.id !== display.id && overlaps(other.workArea));
        if (crosses || (main && overlaps(main))) {
          drag.current = openWidgetDragWindow(content.current, instance.id) ?? null;
        }
      }
      if (drag.current) drag.current.move(next);
      else onBounds(next);
      return;
    }
    const current = drag.current;
    const target = cancelled ? null : current ? await current.target(point)
      : await window.electronAPI.widgetDropTarget(standalone ? 'desktop' : content.current.ownerDocument.defaultView!.name, point).catch(() => null);
    if (!content.current) return;
    if (drag.current !== current) return;
    current?.close();
    drag.current = undefined;
    if (cancelled) return onBounds(next);
    if (target) onReturn(target, { x: point.x - next.x, y: point.y - next.y });
    else onBounds(next, undefined, true);
  };
  const state = useContext(WidgetWorkspaceContext)?.state;
  const { chatId, viewId } = state ? appearanceConversation(state) : { chatId: null, viewId: 'main' };
  const speech = useMemo(() => state && chatId !== null ? {
    chatId, viewId, speech: { messageId: state.speech.messageId, status: state.speech.status }, dice: state.dice,
  } : null, [chatId, viewId, state?.speech.messageId, state?.speech.status, state?.dice]);
  const { width, height } = rect;
  const shape = manualSize ? 'auto' : instance.shape;
  const effective = useMemo(() => manualSize ? { ...instance, shape } : instance, [instance, manualSize, shape]);
  return <section className={`${native.window} ${native.item} ${s.card}`}
    data-desktop-widget={instance.id} data-widget-update={pending || undefined} data-resizing={resizing || undefined}
    style={{ left: rect.x - display.workArea.x, top: rect.y - display.workArea.y, width, height, zIndex: stack }}
    tabIndex={0} aria-label={instance.name}
    onPointerDownCapture={onRaise}
    onContextMenu={event => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      onMenu();
    }}
    onKeyDown={event => {
      if (event.defaultPrevented || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
      event.preventDefault();
      onMenu();
    }}>
    <div ref={content} data-desktop-content className={onSlot ? s.slot : native.widgets}>
      {!onSlot && (standalone?.recovery ?? <WindowWidgetContent scope={scope} instance={effective} profile={profile} bounds={rect}
        speech={standalone ? standalone.speech : speech} speechSource={standalone ? standalone.speechSource : localWidgetSpeechSource} />)}
    </div>
    <MoveWidget bounds={rect} onMove={move} />
    <div className={`${native.controls} ${s.tools}`}>
      <PlacementButton onClick={onMenu} />
      {pending && <WidgetUpdateButton onClick={onUpdate} />}
      <button className={native.close} type="button" aria-label={t('common.close')} onClick={onClose}>×</button>
    </div>
    <ResizeWidget bounds={rect} onGesture={setResizing}
      onReset={onReset}
      onResize={(start, width, height, edge, final) => {
        const next = resolveWidgetShapeSize({ width, height });
        onBounds({
          x: edge === 'w' ? start.x + start.width - next.width : start.x,
          y: edge === 'n' ? start.y + start.height - next.height : start.y,
          ...next,
        }, true, final);
      }} />
  </section>;
}
