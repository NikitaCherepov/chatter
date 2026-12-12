import { useCallback, useLayoutEffect, useRef } from 'react';
import { getAnimationPreference } from './animation-preferences';
import { animateMessageArrival, currentAppearance } from './appearance-runtime';

type Row = { id: number; role?: string };

function arrivalTarget(id: number) {
  const row = document.querySelector<HTMLElement>('[data-message-id="' + id + '"]');
  // Keep the scroll anchor and its measured bounds stationary.
  return row?.querySelector<HTMLElement>('[data-message-layout]') ?? row;
}

type SendOrigin = { id: number; x: number; y: number; lineHeight: number };

// Only plain text gets a travelling copy. Media, history and non-composer
// sends keep the normal arrival, as do themes with their own motion.
function animateSend(layout: HTMLElement, origin: SendOrigin) {
  const viewport = layout.closest<HTMLElement>('[data-chat-messages]');
  const host = viewport?.parentElement;
  const bubble = layout.querySelector<HTMLElement>('[data-sent-text]');
  const text = bubble?.firstElementChild;
  if (!host || !viewport || !bubble || !text || currentAppearance() ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const box = bubble.getBoundingClientRect();
  const content = text.getBoundingClientRect();
  if (!box.width || box.height > viewport.clientHeight * .55) return;

  // Anchor the copy outside the scroll container so it can cross the dock.
  // Keep the text at its final width throughout to avoid rewrapping in flight.
  const copy = bubble.cloneNode(true) as HTMLElement;
  copy.removeAttribute('data-sent-text');
  copy.setAttribute('data-send-flight', '');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  const style = getComputedStyle(bubble);
  Object.assign(copy.style, {
    position: 'absolute', top: '0', left: '0', zIndex: '31', pointerEvents: 'none',
    width: box.width + 'px', borderRadius: style.borderRadius, borderColor: style.borderColor,
  });
  const startX = origin.x - (content.left - box.left);
  const startY = origin.y - (content.top - box.top);
  const hostBox = host.getBoundingClientRect();
  const duration = Math.min(390, 285 + Math.abs(startX - box.left) * .09);
  const travel = duration * .83;
  const place = (x: number, y: number) => {
    copy.style.transform = 'translate3d(' + (x - hostBox.left) + 'px,' + (y - hostBox.top) + 'px,0)';
  };
  place(startX, startY);
  host.append(copy);
  copy.animate([
    { backgroundColor: 'transparent', borderRadius: '24px',
      clipPath: 'inset(0 0 ' + Math.max(0, box.height - origin.lineHeight - (content.top - box.top)) + 'px 0 round 12px)' },
    { backgroundColor: style.backgroundColor, borderRadius: style.borderRadius, clipPath: 'inset(0 round 0)' },
  ], { duration: travel * .78, easing: 'ease-out' });

  // This is the same animation the arrival hook retargets on acknowledgement.
  const animation = layout.animate([{ opacity: 0 }, { opacity: 0, offset: .83 }, { opacity: 1 }], { duration });
  let frame = 0;
  const clear = () => {
    cancelAnimationFrame(frame);
    copy.remove();
  };
  const follow = () => {
    const target = animation.effect instanceof KeyframeEffect && animation.effect.target;
    const destination = target && target.querySelector('[data-sent-text]');
    if (!destination || !destination.isConnected) {
      animation.cancel();
      clear();
      return;
    }
    const end = destination.getBoundingClientRect();
    if (Math.abs(end.width - box.width) > 1 || Math.abs(end.height - box.height) > 1) {
      animation.cancel();
      clear();
      return;
    }
    // ResizeObserver pins the history after the layout effect, and a fast
    // reply can move the destination again before the send has settled.
    const t = Math.min(1, Number(animation.currentTime) / travel);
    const horizontal = t * t * (3 - 2 * t);
    const vertical = 1 - (1 - t) ** 3;
    place(startX + (end.left - startX) * horizontal, startY + (end.top - startY) * vertical);
    frame = requestAnimationFrame(follow);
  };
  frame = requestAnimationFrame(follow);
  animation.finished.then(clear, clear);
  return animation;
}

export function useMessageArrival(messages: readonly Row[], chatId: number | null, ready: boolean) {
  const previous = useRef<{ chatId: number; messages: readonly Row[] } | null>(null);
  const pending = useRef(new Map<number, Animation>());
  const origin = useRef<SendOrigin | null>(null);
  const flight = useRef<Animation | undefined>(undefined);

  useLayoutEffect(() => () => {
    flight.current?.cancel();
    origin.current = null;
  }, [chatId, ready]);

  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = ready && chatId !== null ? { chatId, messages } : null;
    if (!ready || !old || old.chatId !== chatId) {
      pending.current.clear();
      return;
    }

    // A fast acknowledgement remounts the row with its server ID. Continue
    // the same timeline on that row instead of starting another entrance.
    for (const [id, animation] of pending.current) {
      if (animation.playState === 'running') {
        const index = old.messages.findIndex(row => row.id === id);
        const replacement = messages[index];
        if (replacement?.id === id) continue;
        if (replacement?.id > 0 && replacement.role === old.messages[index]?.role &&
            !messages.some(row => row.id === id) && animation.effect instanceof KeyframeEffect) {
          animation.effect.target = arrivalTarget(replacement.id);
        }
      }
      pending.current.delete(id);
    }

    const count = old.messages.length;
    if (messages.length <= count) return;
    const tail = count ? messages.findIndex(row => row.id === old.messages[count - 1].id) : -1;
    // The old tail can be acknowledged in the same commit as the first reply.
    const start = tail < 0 ? count : tail + 1;
    for (const { id } of messages.slice(start)) {
      const element = arrivalTarget(id);
      if (!element) continue;
      const source = origin.current;
      if (source?.id === id) {
        origin.current = null;
        flight.current = animateSend(element, source);
      }
      const animation = source?.id === id && flight.current || animateMessageArrival(element);
      if (id < 0 && animation) pending.current.set(id, animation);
    }
  }, [messages, chatId, ready]);

  return useCallback((id: number, source: HTMLElement | null) => {
    if (!source || source.scrollTop > 0 || getAnimationPreference('sendAnimation') !== 'flight') return;
    const viewport = source.closest('[data-chat-composer-dock]')?.parentElement?.querySelector('[data-chat-messages]');
    if (!viewport || viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > 4) return;
    const rect = source.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const css = getComputedStyle(source);
    origin.current = {
      id,
      x: rect.left + source.clientLeft + parseFloat(css.paddingLeft),
      y: rect.top + source.clientTop + parseFloat(css.paddingTop),
      lineHeight: parseFloat(css.lineHeight) || rect.height,
    };
  }, []);
}
