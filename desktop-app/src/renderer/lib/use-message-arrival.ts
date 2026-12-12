import { useLayoutEffect, useRef } from 'react';
import { animateMessageArrival } from './appearance-runtime';

type Row = { id: number; role?: string };

function arrivalTarget(id: number) {
  const row = document.querySelector<HTMLElement>('[data-message-id="' + id + '"]');
  // Keep the scroll anchor and its measured bounds stationary.
  return row?.querySelector<HTMLElement>('[data-message-layout]') ?? row;
}

export function useMessageArrival(messages: readonly Row[], chatId: number | null, ready: boolean) {
  const previous = useRef<{ chatId: number; messages: readonly Row[] } | null>(null);
  const pending = useRef(new Map<number, Animation>());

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
      const animation = animateMessageArrival(element);
      if (id < 0 && animation) pending.current.set(id, animation);
    }
  }, [messages, chatId, ready]);
}
