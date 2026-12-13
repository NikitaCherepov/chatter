import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { DesktopChatAtom } from '../lib/desktop-chat-view';
import s from './ChatComposerDock.module.scss';

/** Only the text field and its actions need to render on every keystroke. */
export function ChatComposerDraft({ draft, children }: {
  draft: DesktopChatAtom<string>;
  children: (text: string) => ReactNode;
}) {
  const text = useSyncExternalStore(draft.subscribe, draft.read);
  return children(text);
}

/** Keep the conversation viewport fixed while reserving room for its floating composer. */
export function ChatComposerDock({
  children,
  compact = false,
  mode = 'floating',
}: {
  children: ReactNode;
  compact?: boolean;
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
      dock.dataset.widgetLeft = left >= 64 ? 'available' : 'hidden';
      dock.dataset.widgetRight = right >= 64 ? 'available' : 'hidden';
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
      className={`${s.dock} ${compact ? s.compact : ''} ${mode === 'docked' ? s.docked : ''}`}
    >
      <div className={`${s.widgetSide} ${s.widgetLeft}`} data-widget-dock="composer-left" />
      {children}
      <div className={`${s.widgetSide} ${s.widgetRight}`} data-widget-dock="composer-right" />
    </div>
  );
}
