import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import type { ChatMessagesScrollHandle } from '../components/ChatMessagesScroll';
import { useChatWindow } from './chat-window-context';
import { getAnimationPreference } from './animation-preferences';
import { animateMessageArrival, visibleAppearance } from './appearance-runtime';
import { MESSAGE_EFFECT, type MessageEffect } from './native-effect-scene';
import { readThemeEffectsPreferences } from './theme-effects-preferences';
import type { Arrival } from './appearance-effects';

type Row = { id: number; role?: string; content?: string };

function arrivalTarget(id: number, document: ParentNode) {
  const row = document.querySelector<HTMLElement>('[data-message-id="' + id + '"]');
  // Keep the scroll anchor and its measured bounds stationary.
  return row?.querySelector<HTMLElement>('[data-message-layout]') ?? row;
}

type SendOrigin = { id: number; host: HTMLElement; x: number; y: number; lineHeight: number; fromHistory: boolean };

// The user's flight preference takes precedence for plain text sent from the composer.
// Other messages keep the current appearance's arrival animation.
function animateSend(layout: HTMLElement, origin: SendOrigin, scroll: ChatMessagesScrollHandle | null) {
  const viewport = layout.closest<HTMLElement>('[data-chat-messages]');
  // The wallpaper wrapper can be display: contents. Use the positioned chat panel
  // shared by the composer and message list for both measurement and placement.
  const { host } = origin;
  const bubble = layout.querySelector<HTMLElement>('[data-sent-text]');
  const text = bubble?.firstElementChild;
  if (!viewport || !host.contains(viewport) || !bubble || !text ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const remainingScroll = () => Math.max(0, viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);
  if (origin.fromHistory) {
    // The optimistic row now occupies its final space. Jump before the first
    // paint so the flight starts at the bottom, even in a virtualized history.
    scroll?.scrollTo('end', { immediate: true });
    if (remainingScroll() > 4) return;
  }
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
    backgroundColor: style.backgroundColor, color: style.color,
  });
  const startX = origin.x - (content.left - box.left);
  const startY = origin.y - (content.top - box.top);
  const hostBox = host.getBoundingClientRect();
  const travel = Math.min(390, 285 + Math.abs(startX - box.left) * .09) * .83;
  const landingY = box.top - remainingScroll();
  host.append(copy);
  // Let Chromium move the copy even when the acknowledgement remounts the row.
  // Separate axes preserve the smooth horizontal glide and faster vertical lift.
  const timing = { duration: travel, fill: 'both' } as const;
  copy.animate([
    { transform: 'translateX(' + (startX - hostBox.left) + 'px)' },
    { transform: 'translateX(' + (box.left - hostBox.left) + 'px)' },
  ], { ...timing, easing: 'cubic-bezier(.333, 0, .667, 1)' });
  copy.animate([
    { translate: '0 ' + (startY - hostBox.top) + 'px' },
    { translate: '0 ' + (landingY - hostBox.top) + 'px' },
  ], { ...timing, easing: 'cubic-bezier(.333, 1, .667, 1)' });
  copy.animate([
    { backgroundColor: 'transparent', borderRadius: '24px',
      clipPath: 'inset(0 0 ' + Math.max(0, box.height - origin.lineHeight - (content.top - box.top)) + 'px 0 round 12px)' },
    { backgroundColor: style.backgroundColor, borderRadius: style.borderRadius, clipPath: 'inset(0 round 0)' },
  ], { duration: travel * .78, easing: 'ease-out' });

  // Keep the real row hidden until the frame that removes the travelling copy.
  const animation = layout.animate([{ opacity: 0 }, { opacity: 0 }], { duration: travel });
  let frame = 0;
  let dockShift = 0;
  let shiftY = 0;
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
    const t = Math.min(1, Number(animation.currentTime) / travel);
    // Clearing multiline input lowers the landing point. When a reply
    // starts scrolling the row upward, follow only the distance already scrolled.
    const delta = end.top - landingY;
    dockShift = Math.max(dockShift, delta - remainingScroll());
    const offset = Math.min(delta, dockShift) - dockShift * (1 - t) ** 3;
    if (Math.abs(offset - shiftY) > .5) {
      shiftY = offset;
      copy.style.top = offset + 'px';
    }
    if (t < 1) frame = requestAnimationFrame(follow);
  };
  frame = requestAnimationFrame(follow);
  animation.finished.then(clear, clear);
  return animation;
}

function notifyArrival(element: HTMLElement, role: MessageEffect['role'], type: MessageEffect['type'], animation?: Animation, spec?: Arrival) {
  // Measure after layout/auto-scroll. An optimistic row may already have handed off.
  element.ownerDocument.defaultView?.requestAnimationFrame(() => {
    const owner = role === 'user' && animation?.effect instanceof KeyframeEffect && animation.effect.target || element;
    const bubble = owner.matches('[data-answer-bubble]') ? owner :
      owner.querySelector('[data-appearance-part="message-' + role + '"]');
    if (!bubble?.isConnected) return;
    const timing = animation?.effect?.getTiming() ?? spec;
    const detail: MessageEffect = {
      type, role, duration: type === 'streamStart' ? 0 : Number(timing?.duration) || 450, delay: timing?.delay ?? 0,
    };
    bubble.dispatchEvent(new CustomEvent(MESSAGE_EFFECT, { bubbles: true, detail }));
  });
}

export function useMessageArrival(
  messages: readonly Row[], chatId: number | null, ready: boolean,
  scrollRef: RefObject<ChatMessagesScrollHandle | null>, streamingId?: number | null,
) {
  const { document } = useChatWindow();
  const previous = useRef<{ chatId: number; messages: readonly Row[]; streamingId?: number | null } | null>(null);
  const pending = useRef(new Map<number, Animation>());
  const startedStream = useRef<number | null>(null);
  const origin = useRef<SendOrigin | null>(null);
  const flight = useRef<Animation | undefined>(undefined);

  useLayoutEffect(() => () => {
    flight.current?.cancel();
    origin.current = null;
  }, [chatId, ready]);

  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = ready && chatId !== null ? { chatId, messages, streamingId } : null;
    if (!ready || !old || old.chatId !== chatId) {
      pending.current.clear();
      startedStream.current = streamingId ?? null;
      return;
    }

    const scope = scrollRef.current?.getViewport?.() ?? document;
    // A fast acknowledgement remounts the row with its server ID. Continue
    // the same timeline on that row instead of starting another entrance.
    for (const [id, animation] of pending.current) {
      if (animation.playState === 'running') {
        const index = old.messages.findIndex(row => row.id === id);
        const replacement = messages[index];
        if (replacement?.id === id) continue;
        if (replacement?.id > 0 && replacement.role === old.messages[index]?.role &&
            !messages.some(row => row.id === id) && animation.effect instanceof KeyframeEffect) {
          animation.effect.target = arrivalTarget(replacement.id, scope);
        }
      }
      pending.current.delete(id);
    }

    const count = old.messages.length;
    const completing = old.streamingId != null && streamingId == null;
    if (old.streamingId !== streamingId) startedStream.current = null;
    const last = messages.at(-1);
    const starting = streamingId != null && startedStream.current !== streamingId &&
      last?.id === streamingId && last.content;
    if (messages.length <= count && !completing && !starting) return;
    const profile = visibleAppearance();
    const prefs = profile?.effectSource && readThemeEffectsPreferences();
    const decorate = prefs && prefs.effectsEnabled && prefs.intensity &&
      !document.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Reasoning and tool calls can create the row long before any answer is rendered.
    if (starting) {
      const answer = decorate && arrivalTarget(streamingId, scope)?.querySelector<HTMLElement>('[data-answer-bubble]');
      if (!decorate || (answer && answer.querySelector('[data-assistant-answer]')?.textContent?.trim())) {
        startedStream.current = streamingId;
        if (answer) notifyArrival(answer, 'assistant', 'streamStart');
      }
      if (messages.length <= count) return;
    }
    const tail = count ? messages.findIndex(row => row.id === old.messages[count - 1].id) : -1;
    // A completed stream normally replaces its temporary row, keeping the count unchanged.
    const start = tail < 0 ? count : tail + 1;
    const appended = messages.slice(start);
    const completed = completing && last?.role === 'assistant' && last.id > 0 &&
      !old.messages.some(row => row.id === last.id) ? last : undefined;
    // Saving a streamed answer is not a second entrance. Keep the bubble untouched.
    if (completed && profile && (decorate || profile.animations?.assistantMessage)) {
      const answer = arrivalTarget(completed.id, scope)?.querySelector<HTMLElement>('[data-answer-bubble]');
      const spec = profile.animations?.assistantMessage;
      if (answer && spec) animateMessageArrival(answer, undefined, 'assistant', profile);
      if (answer && decorate) notifyArrival(answer, 'assistant', 'complete', undefined, spec);
    }
    for (const row of appended) {
      const { id, role } = row;
      if (row === completed || id === streamingId) continue;
      const element = arrivalTarget(id, scope);
      if (!element) continue;
      const source = origin.current;
      const spec = role === 'user' ? profile?.animations?.userMessage : profile?.animations?.assistantMessage;
      if (source?.id === id) {
        origin.current = null;
        flight.current = decorate && spec ? undefined : animateSend(element, source, scrollRef.current);
      }
      const animation = (source?.id === id ? flight.current : undefined) ?? animateMessageArrival(element, undefined, role);
      if (id < 0 && animation && role !== 'assistant') pending.current.set(id, animation);
      if (decorate && (role === 'user' || role === 'assistant')) {
        notifyArrival(element, role, 'arrival', animation, spec);
      }
    }
  }, [messages, chatId, ready, scrollRef, streamingId, document]);

  return useCallback((id: number, source: HTMLElement | null) => {
    if (!source || getAnimationPreference('sendAnimation') !== 'flight') return;
    const host = source.closest('[data-chat-composer-dock]')?.parentElement;
    const viewport = host?.querySelector('[data-chat-messages]');
    if (!host || !viewport) return;
    const rect = source.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const css = getComputedStyle(source);
    origin.current = {
      id, host,
      fromHistory: viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > 4,
      x: rect.left + source.clientLeft + parseFloat(css.paddingLeft),
      y: rect.top + source.clientTop + parseFloat(css.paddingTop),
      lineHeight: parseFloat(css.lineHeight) || rect.height,
    };
  }, []);
}
