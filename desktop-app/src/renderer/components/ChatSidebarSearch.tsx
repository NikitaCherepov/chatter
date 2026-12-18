import { Loader } from './Loader';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatSearchResult, getChatFilterOptions } from '../lib/api';
import type { ChatFilters } from '../lib/use-chat-search';
import { Select } from './Select';
import { VirtualRow } from './VirtualRows';
import s from '../pages/ChatPage.module.scss';

export function ChatSidebarFilters({
  filters,
  onChange,
  chatFilterOptions,
}: {
  filters: ChatFilters;
  onChange: (patch: Partial<ChatFilters>) => void;
  chatFilterOptions: Awaited<ReturnType<typeof getChatFilterOptions>>;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className={s.demoFilterGrid}>
        <label className={s.demoFilterField}>
          <span>{t('chat.sidebar.filters.prompt')}</span>
          <Select
            value={filters.promptId == null ? 'all' : String(filters.promptId)}
            onChange={(value) => onChange({ promptId: value === 'all' ? null : Number(value) })}
            options={[
              { value: 'all', label: t('chat.sidebar.filters.all') },
              ...chatFilterOptions.prompts.map((prompt) => ({
                value: `${prompt.id}`,
                label: chatFilterOptions.prompts.some(
                  (other) => other.id !== prompt.id && other.name === prompt.name,
                )
                  ? `${prompt.name} · #${prompt.id}`
                  : prompt.name,
              })),
            ]}
          />
        </label>
        <label className={s.demoFilterField}>
          <span>{t('chat.sidebar.filters.model')}</span>
          <Select
            value={filters.model ?? 'all'}
            onChange={(value) => onChange({ model: value === 'all' ? null : value })}
            options={[
              { value: 'all', label: t('chat.sidebar.filters.all') },
              ...chatFilterOptions.models.map((model) => ({ value: model, label: model })),
            ]}
          />
        </label>
      </div>
      <div className={s.demoFilterChips}>
        <button
          className={filters.hasFiles ? s.demoFilterChipActive : ''}
          onClick={() => onChange({ hasFiles: !filters.hasFiles })}
        >
          {t('chat.sidebar.filters.withFiles')}
        </button>
        <button
          className={filters.hasImages ? s.demoFilterChipActive : ''}
          onClick={() => onChange({ hasImages: !filters.hasImages })}
        >
          {t('chat.sidebar.filters.withImages')}
        </button>
      </div>
    </>
  );
}

const renderSnippet = (snippet: string) => {
  const parts = snippet.split(/(<<|>>)/);
  const elements: ReactNode[] = [];
  let inHighlight = false;
  let key = 0;
  for (const part of parts) {
    if (part === '<<') {
      inHighlight = true;
      continue;
    }
    if (part === '>>') {
      inHighlight = false;
      continue;
    }
    if (inHighlight) {
      elements.push(
        <b key={key++} className={s.snippetHighlight}>
          {part}
        </b>,
      );
    } else {
      elements.push(<span key={key++}>{part}</span>);
    }
  }
  return elements;
};

export function ChatSearchResults({
  viewChatId,
  results,
  loading,
  onSelect,
}: {
  viewChatId: number | null;
  results: ChatSearchResult[];
  loading: boolean;
  onSelect: (result: ChatSearchResult) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={s.chatList}>
      {loading && <div className={s.emptyChats}><Loader inline>{t('chat.sidebar.searching')}</Loader></div>}
      {!loading && !results.length && (
        <div className={s.emptyChats}>{t('chat.sidebar.nothingFound')}</div>
      )}
      {!loading &&
        results.map((result) => (
          <VirtualRow
            key={`${result.chat_id}-${result.message_id}`}
            id={`search-${result.chat_id}-${result.message_id}`}
            revision={result}
          >
            {() => (
              <div
                className={`${s.chatItem} ${result.chat_id === viewChatId ? s.chatItemActive : ''}`}
                data-appearance-part="chat-item" data-appearance-active={result.chat_id === viewChatId || undefined}
                onClick={() => onSelect(result)}
              >
                <div className={s.chatItemRow}>
                  <div className={s.chatItemTitle} data-appearance-part="chat-title">{result.chat_title}</div>
                </div>
                <div className={s.searchSnippet} data-appearance-part="chat-snippet">{renderSnippet(result.snippet)}</div>
              </div>
            )}
          </VirtualRow>
        ))}
    </div>
  );
}
