import { useChatWindow } from '../lib/chat-window-context';
import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { searchCurrentChatMessages, type CurrentChatMessageSearchResult } from '../lib/api';
import { useChatDraft, type DesktopChatView } from '../lib/desktop-chat-view';
import { ChatDraft, ChatDraftInput } from './ChatDraft';
import s from '../pages/ChatPage.module.scss';

type Matches = { query: string; results: CurrentChatMessageSearchResult[]; index: number };

export function useChatFind(view: DesktopChatView, jump: (messageId: number) => void, clearHighlight: () => void) {
  const window = useChatWindow();
  const chatId = view.getSnapshot().chatId;
  const inputRef = useRef<HTMLInputElement>(null);
  const draft = useChatDraft();
  const [open, setOpen] = useState(false);
  const [matches, setMatches] = useState<Matches | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const request = useRef(0);

  const invalidate = useCallback(() => {
    request.current++;
    if (debounce.current !== null) clearTimeout(debounce.current);
    debounce.current = null;
  }, []);

  const close = useCallback(() => {
    invalidate();
    setOpen(false);
    draft.set('');
    setMatches(null);
    clearHighlight();
  }, [invalidate, draft, clearHighlight]);

  const show = useCallback(() => {
    if (view.getSnapshot().chatId === null) return;
    setOpen(true);
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [view]);

  useEffect(() => {
    close();
    return invalidate;
  }, [chatId, close, invalidate]);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!view.isFocused()) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && chatId !== null) {
        event.preventDefault();
        event.stopPropagation();
        show();
      } else if (event.key === 'Escape' && open) {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  }, [view, chatId, open, show, close]);

  const search = (value: string) => {
    invalidate();
    setMatches(null);
    const query = value.trim();
    if (!open || chatId === null || !query) return;
    const id = request.current;
    const current = () => request.current === id && view.getSnapshot().chatId === chatId;
    debounce.current = setTimeout(async () => {
      debounce.current = null;
      try {
        const { results } = await searchCurrentChatMessages(chatId, query);
        if (!current()) return;
        setMatches({ query, results, index: results.length ? 0 : -1 });
        if (results.length) jump(results[0].message_id);
      } catch (error) {
        if (!current()) return;
        console.error('Current chat search failed:', error);
        setMatches({ query, results: [], index: -1 });
      }
    }, 250);
  };

  const navigate = (direction: 1 | -1) => {
    if (!matches?.results.length) return;
    const { results } = matches;
    const index = (matches.index + direction + results.length) % results.length;
    setMatches({ ...matches, index });
    jump(results[index].message_id);
  };

  return {
    open, show, close, inputRef, draft, search, navigate,
    messageId: matches?.results[matches.index]?.message_id,
    query: matches?.query ?? '',
    index: matches?.index ?? -1,
    results: matches?.results,
  };
}

export function ChatFindBar({ find }: { find: ReturnType<typeof useChatFind> }) {
  const { t } = useTranslation();
  const { inputRef, draft, search, navigate, close, index, results } = find;
  const count = results?.length ?? 0;
  return (
    <motion.div
      className={s.chatFindBar} data-native-overlay
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.12 }}
    >
      <ChatDraftInput
        ref={inputRef}
        className={s.chatFindInput}
        draft={draft}
        onChange={event => search(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          navigate(event.shiftKey ? -1 : 1);
        }}
        placeholder={t('chat.find.placeholder')}
        aria-label={t('chat.find.placeholder')}
        autoFocus
      />
      <span className={s.chatFindCount} aria-live="polite">
        <ChatDraft draft={draft}>{value => {
          if (!value.trim()) return null;
          if (!results) return '…';
          return `${index + 1} / ${count}`;
        }}</ChatDraft>
      </span>
      <button
        type="button"
        className={s.chatFindButton}
        onClick={() => navigate(-1)}
        disabled={!count}
        title={t('chat.find.previous')}
        aria-label={t('chat.find.previous')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="18 15 12 9 6 15" />
        </svg>
      </button>
      <button
        type="button"
        className={s.chatFindButton}
        onClick={() => navigate(1)}
        disabled={!count}
        title={t('chat.find.next')}
        aria-label={t('chat.find.next')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      <button
        type="button"
        className={s.chatFindButton}
        onClick={close}
        title={t('chat.find.close')}
        aria-label={t('chat.find.close')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </motion.div>
  );
}
