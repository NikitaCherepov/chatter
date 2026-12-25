import React, { useState, useCallback } from 'react';
import { useDndMonitor, useDraggable } from '@dnd-kit/core';
import { Icon } from './Icon';
import { WindowGrip } from './ChatWindowPicker';
import { outsideDrop } from './ChatWindows';
import { ToolBack } from './ToolPane';
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import { setToolLayout, type LayoutMode } from '../lib/tools';
import s from './FloatingWidget.module.scss';

type Props = {
  toolId: string;
  onDock?: () => void;
  layoutMode: LayoutMode;
  /** Current floating position (from tools.ts state) */
  floatingPos: { x: number; y: number };
  /** Called when user changes layout mode via header buttons */
  onLayoutChange: (mode: LayoutMode, point?: { x: number; y: number }) => void;
  /** Called when user clicks close (X) button */
  onClose: () => void;
  /** Header title (tool name) */
  title: string;
  children: React.ReactNode;
};

/**
 * Wrapper that renders children in one of three layout modes:
 * - 'sidebar' — renders as-is (no wrapper)
 * - 'fullscreen' — position:fixed, inset:0
 * - 'floating' — position:fixed, draggable via @dnd-kit
 */
export function FloatingWidget({
  toolId,
  onDock,
  layoutMode,
  floatingPos,
  onLayoutChange,
  onClose,
  title,
  children,
}: Props) {
  const { t } = useTranslation();
  const [exiting, setExiting] = useState(false);
  const detach = onDock && ((point: { x: number; y: number }) => onLayoutChange('external', point));
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: 'floating-' + toolId,
    data: { floating: true, detach, choice: onDock ? toolId : undefined },
    disabled: layoutMode !== 'floating',
  });
  useDndMonitor({
    onDragEnd(event) {
      const { active, over, delta } = event;
      if (active.id !== 'floating-' + toolId || over?.data.current?.edge || outsideDrop(event)) return;
      const rect = active.rect.current.initial;
      if (!rect) return;
      setToolLayout(toolId, { floatingPos: {
        x: Math.max(0, Math.min(window.innerWidth - rect.width, floatingPos.x + delta.x)),
        y: Math.max(0, Math.min(window.innerHeight - rect.height, floatingPos.y + delta.y)),
      } });
    },
  });

  const handleClose = useCallback(() => {
    setExiting(true);
  }, []);

  const handleAnimationEnd = useCallback(() => {
    if (exiting) {
      onClose();
    }
  }, [exiting, onClose]);

  const style: React.CSSProperties =
    layoutMode === 'floating'
      ? {
          position: 'fixed',
          left: floatingPos.x,
          top: floatingPos.y,
          width: 420,
          height: 520,
          zIndex: 50,
          transform: CSS.Translate.toString(transform),
        }
      : layoutMode === 'fullscreen'
        ? {
            position: 'fixed',
            top: window.electronAPI ? 'calc(var(--titlebar-height) + 1px)' : 0,
            right: 0,
            bottom: 0,
            left: 0,
            zIndex: 100,
          }
        : {}; // sidebar — no positioning

  if (layoutMode === 'sidebar') {
    return <>{children}</>;
  }

  const cls = exiting ? `${s[layoutMode]} ${s.exiting}` : s[layoutMode];

  return (
    <div
      ref={setNodeRef}
      className={cls}
      data-native-overlay data-dragging={isDragging} data-appearance-part="tool-content" data-effect-target={`tools.${toolId}`}
      style={style}
      onAnimationEnd={handleAnimationEnd}
    >
      {/* Header — buttons are outside drag zone */}
      <div className={s.header}>
        <ToolBack id={toolId} className={s.modeBtn} />
        <div className={s.dragHandle} {...listeners} {...attributes}>
          {layoutMode === 'floating' && <WindowGrip />}
          <span className={s.headerTitle}>{title}</span>
        </div>
        <div className={s.headerBtns}>
          {onDock && <button className={s.modeBtn} onClick={onDock} title={t('chatWindows.dockTool')}>
            <Icon name="split" size={15} />
          </button>}
          <button type="button" className={s.modeBtn} onClick={() => onLayoutChange('sidebar')} title={t('widget.toSidebar')}>
            <Icon name="sidebar" size={15} />
          </button>
          <button type="button" className={s.modeBtn} onClick={() => onLayoutChange('external')} title={t('widget.external')}>
            <Icon name="external" size={15} />
          </button>
          <button type="button" className={s.modeBtn}
            onClick={() => onLayoutChange(layoutMode === 'fullscreen' ? 'floating' : 'fullscreen')}
            title={t(layoutMode === 'fullscreen' ? 'widget.floating' : 'widget.fullscreen')}>
            <Icon name={layoutMode === 'fullscreen' ? 'floating' : 'expand'} size={15} />
          </button>
          <button type="button" className={s.modeBtn} onClick={handleClose} title={t('common.close')}>
            <Icon name="close" size={15} />
          </button>
        </div>
      </div>
      <div className={s.body}>{children}</div>
    </div>
  );
}
