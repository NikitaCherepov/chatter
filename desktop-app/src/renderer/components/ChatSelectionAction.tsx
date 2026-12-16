import { useContext, useEffect } from 'react';
import type { ChatComposerOptions } from '../lib/use-chat-send';
import { TextMenuContext } from './TextContextMenu';

type Props = Pick<ChatComposerOptions, 'inputDraft' | 'textareaRef'>;

export function ChatSelectionAction({ inputDraft, textareaRef }: Props) {
  const openMenu = useContext(TextMenuContext);

  useEffect(() => {
    const input = textareaRef.current;
    const chat = input?.closest('main');
    if (!input || !chat || !openMenu) return;
    const { ownerDocument } = input;

    const show = (event: MouseEvent) => {
      if (event.button !== 2 || input.disabled) return;
      const target = event.target as Element;
      const answer = target.closest('[data-assistant-answer]');
      if (!answer || target.closest('input, textarea, button, [contenteditable="true"]')) return;
      const selection = ownerDocument.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      if (!answer.contains(range.commonAncestorContainer)) return;
      // The selection can survive a click in the whitespace between two lines.
      const hit = Array.from(range.getClientRects()).some(rect =>
        event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom);
      if (!hit) return;

      openMenu(event, text => {
        if (textareaRef.current !== input || input.disabled || !chat.contains(answer)) return;
        const block = text.replace(/^\n+|\n+$/g, '').replace(/^/gm, '> ') + '\n\n';
        ownerDocument.getSelection()?.removeAllRanges();
        inputDraft.set(current => {
          const gap = !current || current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n';
          return current + gap + block;
        });
        input.focus({ preventScroll: true });
        ownerDocument.defaultView?.requestAnimationFrame(() => {
          if (ownerDocument.activeElement === input) input.scrollTop = input.scrollHeight;
        });
      });
    };

    // Handle selected links before MarkdownRenderer opens its regular link menu.
    chat.addEventListener('contextmenu', show, true);
    return () => chat.removeEventListener('contextmenu', show, true);
  }, [inputDraft, openMenu, textareaRef]);

  return null;
}
