import { useEffect, useState } from 'react';

const idle = { composerFocused: false, typing: false, lastActivityAt: null as number | null };

// Only publish coarse activity for this view. Never inspect key codes, input data or values.
export function useComposerActivity(viewId: string, chatId: number | null, enabled: boolean) {
  const [activity, setActivity] = useState(idle);
  useEffect(() => {
    if (!enabled) { setActivity(idle); return; }
    const abort = new AbortController();
    const options = { capture: true, passive: true, signal: abort.signal };
    let typingTimer: number | undefined, trailing: number | undefined;
    let lastActivityAt: number | null = null, lastSent = 0, typing = false;
    function focused() {
      const el = document.activeElement;
      return document.hasFocus() && !document.hidden && !!el?.matches('[data-appearance-part="composer-input"]')
        && el.closest<HTMLElement>('[data-chat-view]')?.dataset.chatView === viewId;
    }
    function publish() {
      window.clearTimeout(trailing);
      trailing = undefined;
      lastSent = Date.now();
      const composerFocused = focused();
      if (!composerFocused) typing = false;
      setActivity({ composerFocused, typing, lastActivityAt });
    }
    function action(event: Event) {
      if (!event.isTrusted) return;
      const view = (event.target as Element)?.closest?.<HTMLElement>('[data-chat-view]');
      if (view && view.dataset.chatView !== viewId) return;
      lastActivityAt = Date.now();
      if (event.type === 'input' && event.target === document.activeElement && focused()) {
        window.clearTimeout(typingTimer);
        typingTimer = window.setTimeout(() => { typing = false; publish(); }, 1200);
        if (!typing) { typing = true; return publish(); }
      }
      const wait = 500 - (lastActivityAt - lastSent);
      if (wait <= 0 || event.type === 'focusin') publish();
      else trailing ??= window.setTimeout(publish, wait);
    }
    // Let React commit the controlled draft before activity can rerender the
    // composer. A capture listener here can restore stale text and move the caret.
    document.addEventListener('input', action, { ...options, capture: false });
    for (const type of ['focusin', 'keydown', 'pointerdown', 'wheel'])
      document.addEventListener(type, action, options);
    document.addEventListener('focusout', publish, options);
    document.addEventListener('visibilitychange', publish, options);
    window.addEventListener('blur', publish, { signal: abort.signal });
    window.addEventListener('focus', publish, { signal: abort.signal });
    publish();
    return () => {
      window.clearTimeout(typingTimer);
      window.clearTimeout(trailing);
      abort.abort();
    };
  }, [viewId, chatId, enabled]);
  return activity;
}
