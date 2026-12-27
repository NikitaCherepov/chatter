import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import s from './VirtualRows.module.scss';

type Row = {
  visibility: (nearby: boolean) => void;
  reveal: (ready?: () => void) => void;
  remeasure: () => void;
  release: () => void;
  resize: (height?: number) => void;
};
type Viewport = {
  register: (element: HTMLElement, row: Row) => () => void;
  protected: () => boolean;
  nearby: (element: HTMLElement) => boolean;
  reveal: (rowId: string | number, ready: () => void) => boolean;
};
export const VirtualRowsContext = createContext<Viewport | null>(null);

/** Share observers across rows and retain the existing scroll container. */
export function useVirtualRows(rootRef: RefObject<HTMLDivElement | null>, scope: string | null, enabled: boolean, overscanPx?: number): Viewport {
  const rows = useMemo(() => new Map<HTMLElement, Row>(), [scope]);
  const intersection = useRef<IntersectionObserver | null>(null);
  const resize = useRef<ResizeObserver | null>(null);
  const selectionActive = useRef(false);
  const active = useRef(enabled);
  const viewport = useMemo<Viewport>(() => ({
    register(element, row) {
      rows.set(element, row);
      intersection.current?.observe(element);
      resize.current?.observe(element);
      return () => {
        rows.delete(element);
        intersection.current?.unobserve(element);
        resize.current?.unobserve(element);
      };
    },
    protected: () => !active.current || selectionActive.current,
    nearby(element) {
      const root = rootRef.current;
      if (!root) return true;
      const viewportRect = root.getBoundingClientRect();
      const rowRect = element.getBoundingClientRect();
      const margin = overscanPx ?? Math.max(600, root.clientHeight * 2);
      return rowRect.bottom >= viewportRect.top - margin && rowRect.top <= viewportRect.bottom + margin;
    },
    reveal(rowId, ready) {
      for (const [element, row] of rows) {
        if (element.dataset.virtualRowId === String(rowId)) {
          row.reveal(ready);
          return true;
        }
      }
      return false;
    },
  }), [rows, rootRef, overscanPx]);

  useLayoutEffect(() => {
    active.current = enabled;
    const root = rootRef.current;
    if (!enabled || !root) {
      for (const row of rows.values()) row.reveal();
      return;
    }
    const document = root.ownerDocument;
    let height = root.clientHeight;
    // Opening a long list can add a scrollbar without resizing the pane.
    let width = root.offsetWidth;
    let widthTimer: ReturnType<typeof setTimeout>;
    const observeViewport = () => {
      intersection.current?.disconnect();
      intersection.current = new IntersectionObserver(entries => {
        for (const entry of entries) rows.get(entry.target as HTMLElement)?.visibility(entry.isIntersecting);
      }, { root, rootMargin: (overscanPx ?? Math.max(600, root.clientHeight * 2)) + 'px 0px' });
      for (const element of rows.keys()) intersection.current.observe(element);
    };
    observeViewport();
    resize.current = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.target !== root) {
          rows.get(entry.target as HTMLElement)?.resize(entry.borderBoxSize?.[0]?.blockSize);
          continue;
        }
        // Mounted rows already report their new heights. Keep distant placeholders
        // until IntersectionObserver brings them back into the overscan area.
        if (root.clientHeight !== height) {
          height = root.clientHeight;
          observeViewport();
        }
        if (root.offsetWidth !== width) {
          width = root.offsetWidth;
          // Nested rows can wrap very differently after a split. Reflow them
          // once after resizing, without waking the whole chat on every frame.
          clearTimeout(widthTimer);
          widthTimer = setTimeout(() => {
            for (const [element, row] of rows) {
              if (!element.hasAttribute('data-virtual-row-id')) row.remeasure();
            }
          }, 150);
        }
      }
    });
    resize.current.observe(root);
    for (const element of rows.keys()) resize.current.observe(element);
    const selectionChanged = () => {
      const selection = document.getSelection();
      const selected = Boolean(selection && !selection.isCollapsed && selection.rangeCount
        && selection.getRangeAt(0).intersectsNode(root));
      if (selected === selectionActive.current) return;
      selectionActive.current = selected;
      for (const row of rows.values()) {
        if (selected) row.reveal();
        else row.release();
      }
    };
    const refreshSizes = () => {
      for (const row of rows.values()) row.remeasure();
    };
    document.fonts.addEventListener('loadingdone', refreshSizes);
    window.addEventListener('chatter-appearance-change', refreshSizes);
    document.addEventListener('selectionchange', selectionChanged);
    selectionChanged();
    return () => {
      active.current = false;
      clearTimeout(widthTimer);
      selectionActive.current = false;
      document.removeEventListener('selectionchange', selectionChanged);
      document.fonts.removeEventListener('loadingdone', refreshSizes);
      window.removeEventListener('chatter-appearance-change', refreshSizes);
      intersection.current?.disconnect();
      resize.current?.disconnect();
      intersection.current = null;
      resize.current = null;
    };
  }, [enabled, rootRef, rows, overscanPx]);
  return viewport;
}

export type VirtualRowProps = {
  /** Only addressable rows participate in scrolling to a message. */
  id?: string | number;
  /** Use a CSS-sized placeholder for the first render above this row width. */
  deferAtWidth?: number;
  /** Reserve space for unvisited content until its first real measurement. */
  estimatedHeight?: string;
  /** Simple list rows can wait for ResizeObserver instead of forcing synchronous layout. */
  observeHeight?: boolean;
  revision?: unknown;
  keepMounted?: boolean;
  className?: string;
  children: ReactNode | (() => ReactNode);
};

/** Keep a measured shell while distant row contents are unmounted. */
export function VirtualRow({ id, deferAtWidth, estimatedHeight, observeHeight = false, revision, keepMounted = false, className, children }: VirtualRowProps) {
  const viewport = useContext(VirtualRowsContext);
  const elementRef = useRef<HTMLDivElement>(null);
  const estimated = !!estimatedHeight;
  const [mounted, setMounted] = useState(() => (!deferAtWidth && !estimated) || keepMounted || !viewport || viewport.protected());
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const pinned = useRef(keepMounted);
  pinned.current = keepMounted;
  const nearby = useRef(true);
  const measuredHeight = useRef(0);
  const onReady = useRef<(() => void) | undefined>(undefined);
  const frame = useRef(0);
  const row = useMemo<Row>(() => {
    const measure = (height?: number) => {
      if (mountedRef.current && elementRef.current) {
        if (observeHeight) {
          if (height) measuredHeight.current = height;
        } else measuredHeight.current = elementRef.current.getBoundingClientRect().height;
      }
    };
    const release = () => {
      const element = elementRef.current;
      if (!element || nearby.current || pinned.current || viewport?.protected() || (!observeHeight && viewport?.nearby(element))
        || (!measuredHeight.current && !(observeHeight && estimated)) || element.contains(element.ownerDocument.activeElement)
        || element.querySelector(
          'details[open], [aria-expanded="true"], iframe, canvas, video, audio, input, textarea, select, '
          + '[data-message-chart], [data-message-diagram], [data-interactive-preview], [data-virtual-row-pinned]',
        )) return;
      setMounted(false);
    };
    return {
      visibility(visible) {
        nearby.current = visible;
        if (visible) setMounted(true);
        else release();
      },
      reveal(ready) {
        onReady.current = ready ?? onReady.current;
        if (mountedRef.current) {
          measure();
          const callback = onReady.current;
          onReady.current = undefined;
          callback?.();
        } else setMounted(true);
      },
      remeasure() {
        if (!estimated || measuredHeight.current) setMounted(true);
      },
      release,
      resize: measure,
    };
  }, [viewport, estimated, observeHeight]);
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element || !viewport) return;
    const unregister = viewport.register(element, row);
    element.addEventListener('toggle', row.release, true);
    return () => {
      element.removeEventListener('toggle', row.release, true);
      unregister();
    };
  }, [row, viewport]);
  useLayoutEffect(() => {
    if (mountedRef.current) return;
    // Measure variable-height rows immediately and refresh stale measurements.
    if (!measuredHeight.current && !keepMounted && (estimated || (deferAtWidth && (elementRef.current?.clientWidth ?? 0) >= deferAtWidth))) return;
    setMounted(true);
  }, [revision, keepMounted, row, deferAtWidth, estimated]);
  useLayoutEffect(() => {
    if (!mounted) return;
    row.resize();
    const ready = onReady.current;
    onReady.current = undefined;
    ready?.();
    frame.current = requestAnimationFrame(row.release);
    return () => cancelAnimationFrame(frame.current);
  }, [mounted, revision, keepMounted, row]);

  return <div
    ref={elementRef}
    className={className ? `${s.row} ${className}` : s.row}
    data-virtual-row-id={id}
    data-virtual-row-placeholder={!mounted || undefined}
    style={mounted ? undefined : { height: measuredHeight.current || estimatedHeight }}
    onBlurCapture={() => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(row.release);
    }}
  >{mounted ? typeof children === 'function' ? children() : children : null}</div>;
}
