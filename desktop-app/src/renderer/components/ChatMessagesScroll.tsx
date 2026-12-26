import { forwardRef, useCallback, useEffect, useLayoutEffect, useImperativeHandle, useRef, type CSSProperties, type ReactNode } from 'react';
import { VirtualRowsContext, useVirtualRows } from './VirtualRows';
import Lenis, { type LenisOptions } from 'lenis';
import 'lenis/dist/lenis.css';

export const CHAT_MESSAGES_SCROLL_LERP = 0.12;
export const CHAT_MESSAGES_LENIS_ENABLED = false;

const CHAT_MESSAGES_LENIS_OPTIONS = {
  autoRaf: true,
  lerp: CHAT_MESSAGES_SCROLL_LERP,
  smoothWheel: true,
  overscroll: true,
  respectReducedMotion: true,
} satisfies LenisOptions;

export type ChatMessagesScrollMetrics = {
  scrollHeight: number;
  scrollTop: number;
};

export type ChatMessagesScrollHandle = {
  getViewport: () => HTMLDivElement | null;
  getMetrics: () => ChatMessagesScrollMetrics | null;
  getMessageWidth: (messageId: number) => number | undefined;
  preservePosition: (messageId?: number) => void;
  scrollTo: (target: number | 'end', options?: { immediate?: boolean }) => void;
  scrollToMessage: (messageId: number, options?: { immediate?: boolean }) => boolean;
};

type SavedPosition = {
  top: number;
  bottom: boolean;
  anchor?: { messageId: string; offset: number; bodyOffset: number };
};

// Distant placeholders may still have the height measured at a different panel width.
function anchoredTop(wrapper: HTMLElement, { anchor }: SavedPosition) {
  if (!anchor) return;
  const row = wrapper.querySelector<HTMLElement>('[data-virtual-row-id="' + CSS.escape(anchor.messageId) + '"]');
  const element = row?.querySelector<HTMLElement>('[data-message-id]') ?? row;
  if (!element) return;
  return wrapper.scrollTop + element.getBoundingClientRect().top + (element === row ? anchor.bodyOffset : 0)
    - wrapper.getBoundingClientRect().top - anchor.offset;
}

type Props = {
  className: string;
  contentClassName: string;
  style?: CSSProperties;
  resetKey: string | number | null;
  positionScope?: string;
  ready?: boolean;
  virtualize?: boolean;
  onReachStart?: () => void;
  decoration?: ReactNode;
  children: ReactNode;
};

export const ChatMessagesScroll = forwardRef<ChatMessagesScrollHandle, Props>(function ChatMessagesScroll({
  className,
  contentClassName,
  style,
  resetKey,
  positionScope = '',
  ready = true,
  virtualize = false,
  onReachStart,
  decoration,
  children,
}, ref) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const positionsRef = useRef(new Map<string, SavedPosition>());
  const restoredKeyRef = useRef<string | null>(null);
  const positionKey = resetKey === null ? null : `${positionScope}:${resetKey}`;
  const viewport = useVirtualRows(wrapperRef, positionKey, ready && virtualize);
  const jumpVersionRef = useRef(0);
  const readPosition = useCallback((wrapper: HTMLDivElement, includeBottomAnchor = false): SavedPosition => {
    const position: SavedPosition = {
      top: wrapper.scrollTop,
      bottom: wrapper.scrollHeight - wrapper.clientHeight - wrapper.scrollTop <= 4,
    };
    if (!virtualize || (position.bottom && !includeBottomAnchor)) return position;
    const top = wrapper.getBoundingClientRect().top;
    for (const row of contentRef.current?.querySelectorAll<HTMLElement>('[data-virtual-row-id]') ?? []) {
      const element = row.querySelector<HTMLElement>('[data-message-id]') ?? row;
      const rect = element.getBoundingClientRect();
      if (rect.bottom <= top) continue;
      position.anchor = {
        messageId: row.dataset.virtualRowId!,
        offset: rect.top - top,
        bodyOffset: rect.top - row.getBoundingClientRect().top,
      };
      break;
    }
    return position;
  }, [virtualize]);

  const preservePosition = useCallback((messageId?: number) => {
    const wrapper = wrapperRef.current;
    if (!wrapper || positionKey === null || restoredKeyRef.current !== positionKey) return;
    const content = contentRef.current;
    const row = messageId === undefined ? null
      : content?.querySelector<HTMLElement>('[data-virtual-row-id="' + messageId + '"]');
    const element = row?.querySelector<HTMLElement>('[data-message-id]') ?? row;
    // A rendered answer can be much taller than its editor. Let the usual resize
    // handling follow the bottom only if the reader was already there.
    if (content && element?.hasAttribute('data-last-assistant')) {
      content.style.minHeight = '';
      positionsRef.current.set(positionKey, readPosition(wrapper));
      return;
    }
    const saved = { ...readPosition(wrapper, true), bottom: false };
    if (messageId !== undefined && content) {
      // Replacing a tall last message with a shorter editor can clamp scrollTop
      // before ResizeObserver runs. Retain the old scroll range until the user moves.
      content.style.minHeight = content.offsetHeight + 'px';
      if (row && element) saved.anchor = {
        messageId: String(messageId),
        offset: Math.max(0, element.getBoundingClientRect().top - wrapper.getBoundingClientRect().top),
        bodyOffset: element.getBoundingClientRect().top - row.getBoundingClientRect().top,
      };
    }
    positionsRef.current.set(positionKey, saved);
  }, [positionKey, readPosition]);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (restoredKeyRef.current !== positionKey) {
      if (contentRef.current) contentRef.current.style.minHeight = '';
      restoredKeyRef.current = null;
      jumpVersionRef.current++;
    }
    if (!wrapper || !ready || positionKey === null || restoredKeyRef.current === positionKey) return;
    restoredKeyRef.current = positionKey;
    const saved = positionsRef.current.get(positionKey);
    const top = !saved || saved.bottom ? wrapper.scrollHeight : anchoredTop(wrapper, saved) ?? saved.top;
    wrapper.scrollTo({ top, behavior: 'instant' });
    positionsRef.current.set(positionKey, { ...readPosition(wrapper), bottom: !saved || saved.bottom });
    if (positionsRef.current.size > 100) positionsRef.current.delete(positionsRef.current.keys().next().value!);
  }, [positionKey, ready, children, readPosition]);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current, content = contentRef.current;
    if (!wrapper || !content || !ready || positionKey === null) return;
    const saved = positionsRef.current.get(positionKey);
    if (!saved?.anchor || saved.bottom || !content.style.minHeight) return;
    const top = anchoredTop(wrapper, saved);
    if (top === undefined) return;
    if (Math.abs(top - wrapper.scrollTop) >= .5) wrapper.scrollTop = top;
    positionsRef.current.set(positionKey, { ...saved, top: wrapper.scrollTop });
  }, [children, positionKey, ready]);

  // User navigation releases the temporary edit range; browser layout scrolls do not.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const release = () => { if (contentRef.current) contentRef.current.style.minHeight = ''; };
    const wheel = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('textarea,input,[contenteditable]')) return;
      release();
    };
    const pointer = (event: Event) => { if (event.target === wrapper) release(); };
    const key = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('textarea,input,[contenteditable]')) return;
      if (['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)) release();
    };
    wrapper.addEventListener('wheel', wheel, { passive: true });
    wrapper.addEventListener('touchstart', wheel, { passive: true });
    wrapper.addEventListener('keydown', key);
    wrapper.addEventListener('pointerdown', pointer);
    return () => {
      wrapper.removeEventListener('wheel', wheel);
      wrapper.removeEventListener('touchstart', wheel);
      wrapper.removeEventListener('keydown', key);
      wrapper.removeEventListener('pointerdown', pointer);
    };
  }, []);

  // Images and background history refreshes can change height after restoration.
  // Keep a chat that was left at the bottom pinned there without animating.
  useLayoutEffect(() => {
    const content = contentRef.current;
    const wrapper = wrapperRef.current;
    if (!content || !wrapper || !ready || positionKey === null) return;
    const observer = new ResizeObserver(() => {
      if (restoredKeyRef.current !== positionKey) return;
      const saved = positionsRef.current.get(positionKey);
      if (saved?.bottom) {
        wrapper.scrollTo({ top: wrapper.scrollHeight, behavior: 'instant' });
        // A second layout change may precede the scroll event from this resize.
        saved.top = wrapper.scrollTop;
      } else if (saved?.anchor && Math.abs(saved.top - wrapper.scrollTop) < 1) {
        const top = anchoredTop(wrapper, saved);
        if (top !== undefined && Math.abs(top - wrapper.scrollTop) >= 0.5) {
          wrapper.scrollTo({ top, behavior: 'instant' });
          positionsRef.current.set(positionKey, { ...saved, top: wrapper.scrollTop });
        }
      }
    });
    observer.observe(content);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [positionKey, ready]);

  // Check after layout/anchor restoration, including short histories and viewport resizes.
  // Each callback represents one available batch; loading/error states remove it.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const content = contentRef.current;
    if (!wrapper || !content || !ready || positionKey === null || !onReachStart) return;
    let requested = false;
    let frame = 0;
    const check = () => {
      frame = 0;
      if (requested || restoredKeyRef.current !== positionKey || !wrapper.clientHeight
        || wrapper.scrollTop > Math.min(400, wrapper.clientHeight / 2)) return;
      requested = true;
      onReachStart();
    };
    const schedule = () => {
      if (!frame && !requested) frame = requestAnimationFrame(check);
    };
    wrapper.addEventListener('scroll', schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(wrapper);
    observer.observe(content);
    schedule();
    return () => {
      wrapper.removeEventListener('scroll', schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [ready, positionKey, onReachStart]);

  useEffect(() => {
    if (!CHAT_MESSAGES_LENIS_ENABLED) return;
    const wrapper = wrapperRef.current;
    const content = contentRef.current;
    if (!wrapper || !content) return;

    const lenis = new Lenis({
      ...CHAT_MESSAGES_LENIS_OPTIONS,
      wrapper,
      content,
    });
    lenisRef.current = lenis;
    return () => {
      lenisRef.current = null;
      lenis.destroy();
    };
  }, [resetKey]);

  useImperativeHandle(ref, () => ({
    getViewport: () => wrapperRef.current,
    preservePosition,
    getMessageWidth: messageId => {
      const row = contentRef.current?.querySelector<HTMLElement>('[data-virtual-row-id="' + messageId + '"]');
      const element = row?.querySelector<HTMLElement>('[data-message-id]') ?? row;
      return element?.getBoundingClientRect().width || undefined;
    },
    getMetrics: () => {
      const wrapper = wrapperRef.current;
      return wrapper
        ? { scrollHeight: wrapper.scrollHeight, scrollTop: wrapper.scrollTop }
        : null;
    },
    scrollTo: (target, options) => {
      jumpVersionRef.current++;
      if (contentRef.current) contentRef.current.style.minHeight = '';
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      const lenis = lenisRef.current;
      if (lenis) {
        lenis.resize();
        lenis.scrollTo(target, options);
        return;
      }
      wrapper.scrollTo({
        top: target === 'end' ? wrapper.scrollHeight : target,
        behavior: options?.immediate ? 'auto' : 'smooth',
      });
      if (positionKey !== null) positionsRef.current.set(positionKey, readPosition(wrapper));
    },
    scrollToMessage: (messageId, options) => {
      const wrapper = wrapperRef.current;
      const content = contentRef.current;
      if (!wrapper || !content) return false;
      content.style.minHeight = '';
      const version = ++jumpVersionRef.current;
      const scroll = () => {
        if (version !== jumpVersionRef.current) return;
        const target = content.querySelector<HTMLElement>('[data-message-id="' + messageId + '"]');
        if (!target) return;
        const targetRect = target.getBoundingClientRect();
        const top = wrapper.scrollTop + targetRect.top - wrapper.getBoundingClientRect().top
          - Math.max(0, (wrapper.clientHeight - targetRect.height) / 2);
        const lenis = lenisRef.current;
        if (lenis) {
          lenis.resize();
          lenis.scrollTo(top, options);
        } else wrapper.scrollTo({ top, behavior: options?.immediate ? 'auto' : 'smooth' });
        if (positionKey !== null) positionsRef.current.set(positionKey, readPosition(wrapper));
      };
      if (viewport.reveal(messageId, scroll)) return true;
      if (!content.querySelector('[data-message-id="' + messageId + '"]')) return false;
      scroll();
      return true;
    },
  }), [viewport, positionKey, readPosition]);

  return (
    <div data-chat-messages className={className} ref={wrapperRef} style={{ ...style, overflowAnchor: 'none' }} onClickCapture={(event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('summary, button[aria-expanded]')) return;
      // The first reasoning tokens can arrive before the send scroll has settled.
      // Finish that short scroll so the expanding panel clears the composer.
      const wrapper = event.currentTarget;
      if (positionKey !== null && target.closest('[data-virtual-row-id]:last-child [data-reasoning-toggle][aria-expanded="false"]')
        && wrapper.scrollHeight - wrapper.clientHeight - wrapper.scrollTop <= wrapper.clientHeight / 4) {
        wrapper.scrollTo({ top: wrapper.scrollHeight, behavior: 'instant' });
        positionsRef.current.set(positionKey, { top: wrapper.scrollTop, bottom: true });
        return;
      }
      // Other disclosure clicks keep the reader's place before the layout changes.
      preservePosition();
    }} onScroll={() => {
      const wrapper = wrapperRef.current;
      if (!wrapper || !ready || positionKey === null || restoredKeyRef.current !== positionKey) return;
      // A delayed event for an already recorded scroll must not replace its anchor
      // with geometry that may have changed since the scroll actually happened.
      if (positionsRef.current.get(positionKey)?.top === wrapper.scrollTop) return;
      positionsRef.current.set(positionKey, readPosition(wrapper));
    }}>
      <div className={contentClassName} ref={contentRef}>
        {decoration}
        <VirtualRowsContext.Provider key={positionKey} value={viewport}>{children}</VirtualRowsContext.Provider>
      </div>
    </div>
  );
});
