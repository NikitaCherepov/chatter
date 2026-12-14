import { useLayoutEffect, useRef, type ReactNode } from 'react';
import s from './ChatComposerDock.module.scss';

/** Keep the conversation viewport fixed while reserving room for its floating composer. */
export function ChatComposerDock({
  children,
  mode = 'floating',
}: {
  children: ReactNode;
  mode?: 'floating' | 'docked';
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dock = ref.current,
      parent = dock?.parentElement;
    if (!dock || !parent) return;
    const viewport = parent.querySelector<HTMLElement>('[data-chat-messages]');
    let previous = '';
    const measure = () => {
      const bounds = dock.getBoundingClientRect(),
        parentBounds = parent.getBoundingClientRect();
      const left = Math.max(0, bounds.left - parentBounds.left - 16),
        right = Math.max(0, parentBounds.right - bounds.right - 16);
      dock.style.setProperty('--widget-gutter-left', left + 'px');
      dock.style.setProperty('--widget-gutter-right', right + 'px');
      const leftState = left >= 64 ? 'available' : 'hidden';
      const rightState = right >= 64 ? 'available' : 'hidden';
      if (dock.dataset.widgetLeft !== leftState) dock.dataset.widgetLeft = leftState;
      if (dock.dataset.widgetRight !== rightState) dock.dataset.widgetRight = rightState;
      if (mode === 'docked') return;
      const height = Math.ceil(bounds.height) + 'px';
      if (height === previous) return;
      previous = height;
      const atBottom =
        viewport && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 4;
      parent.style.setProperty('--chat-composer-height', height);
      // Match the message scroller's existing bottom-follow behavior without
      // pulling a user away from an older message they are reading.
      if (atBottom && viewport) viewport.scrollTop = viewport.scrollHeight;
    };
    measure();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          measure();
        });
    });
    observer.observe(dock);
    observer.observe(parent);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      parent.style.removeProperty('--chat-composer-height');
    };
  }, [mode]);
  return (
    <div
      ref={ref}
      data-chat-composer-dock
      data-composer-mode={mode}
      className={`${s.dock} ${mode === 'docked' ? s.docked : ''}`}
    >
      {children}
    </div>
  );
}

/** Match the framed composer, excluding attachment previews and the quota line. */
export function ChatComposerRow({ children }: { children: ReactNode }) {
  return (
    <div className={s.row}>
      <div className={`${s.widgetSide} ${s.widgetLeft}`} data-widget-dock="composer-left" />
      {children}
      <div className={`${s.widgetSide} ${s.widgetRight}`} data-widget-dock="composer-right" />
    </div>
  );
}
