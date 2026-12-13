import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppearanceChatFilters } from '../../main/appearance-shell-types';
import * as api from './api';
import { useChatDraft } from './desktop-chat-view';

export type ChatFilters = Required<AppearanceChatFilters>;
const defaults: ChatFilters = { promptId: null, model: null, hasFiles: false, hasImages: false };

export function useChatSearch(userId?: number) {
  const [filters, setFilters] = useState(defaults);
  const { promptId, model, hasFiles, hasImages } = filters;
  const getCurrentChatFilters = useCallback(
    (): api.ChatListFilters => ({
      promptId: promptId ?? undefined,
      model: model ?? undefined,
      hasFiles,
      hasImages,
    }),
    [promptId, model, hasFiles, hasImages],
  );

  const searchDraft = useChatDraft();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<api.ChatSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef<AbortController>(undefined);

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    request.current?.abort();
  }, []);

  const change = useCallback(
    (value: string) => {
      cancel();
      // Only switch the sidebar when crossing the threshold or publishing results.
      const active = value.trim().length >= 3;
      if (active !== searchDraft.read().trim().length >= 3) setQuery(value);
      searchDraft.set(value);
      setResults((current) => (current.length ? [] : current));
      setLoading(active);
      if (!active) return;

      const controller = new AbortController();
      request.current = controller;
      timer.current = setTimeout(async () => {
        try {
          const res = await api.searchChats(
            value.trim(),
            20,
            getCurrentChatFilters(),
            controller.signal,
          );
          if (!controller.signal.aborted) setResults(res.results);
        } catch (error) {
          if (!controller.signal.aborted) console.error('Search failed:', error);
        } finally {
          if (!controller.signal.aborted) {
            setQuery(value);
            setLoading(false);
          }
        }
      }, 300);
    },
    [cancel, getCurrentChatFilters, searchDraft],
  );

  useEffect(() => {
    change(searchDraft.read());
    return cancel;
  }, [cancel, change, searchDraft, userId, api.API_BASE]);

  const clear = useCallback(() => {
    change('');
    setQuery('');
  }, [change]);

  const updateFilters = useCallback((patch: AppearanceChatFilters) => {
    setFilters((current) => ({
      promptId: 'promptId' in patch ? (patch.promptId ?? null) : current.promptId,
      model: 'model' in patch ? patch.model?.trim() || null : current.model,
      hasFiles: patch.hasFiles ?? current.hasFiles,
      hasImages: patch.hasImages ?? current.hasImages,
    }));
  }, []);

  const searchFromShell = (value: string, patch?: AppearanceChatFilters) => {
    if (patch) updateFilters(patch);
    setQuery(value);
    change(value);
  };

  return {
    filters,
    updateFilters,
    getCurrentChatFilters,
    searchDraft,
    change,
    clear,
    searchFromShell,
    query,
    active: query.trim().length >= 3,
    results,
    loading,
    setResults,
  };
}
