import { VirtualRow } from './VirtualRows';
import type { QueryClient, QueryKey, InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { Loader } from './Loader';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';

import shared from './SettingsModal.module.scss';
import s from './SettingsCollection.module.scss';

export function CollectionAction({
  label,
  icon,
  onClick,
  disabled,
  danger,
  loading,
}: {
  label: string;
  icon: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      className={s.collection__action}
      data-danger={danger}
      title={label}
      aria-label={label}
      disabled={disabled}
      aria-busy={loading}
      onClick={onClick}
    >
      {loading ? <Loader size={16} /> : <Icon name={icon} size={16} />}
    </button>
  );
}

export function CollectionHeader({
  title,
  refresh,
  refreshing,
  disabled,
  children,
}: {
  title: string;
  refresh: () => void;
  refreshing: boolean;
  disabled: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <header className={s.collection__header}>
      <h3 className={shared.panelTitle}>{title}</h3>
      {children}
      <CollectionAction
        label={t('storage.refresh')}
        icon="refresh"
        loading={refreshing}
        onClick={refresh}
        disabled={disabled}
      />
    </header>
  );
}
export function CollectionSearch({ value, change }: { value: string; change: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <label className={s.collection__search}>
      <Icon name="search" size={15} />
      <input
        type="search"
        maxLength={300}
        aria-label={t('common.search')}
        placeholder={t('common.searchPlaceholder')}
        value={value}
        onChange={(event) => change(event.currentTarget.value)}
      />
    </label>
  );
}

// Refresh from the top without blanking the panel or refetching every page visited.
export function refreshCollection(client: QueryClient, queryKey: QueryKey) {
  client.setQueryData<InfiniteData<unknown>>(queryKey, (data) =>
    data && data.pages.length > 1
      ? { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) }
      : undefined,
  );
  return client.invalidateQueries({ queryKey, exact: true });
}

// Both lists keep the same panel mounted while filters change.
export function useCollectionSearch() {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setFilter(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);
  return { search, setSearch, filter };
}

export function CollectionMore({
  query,
  autoOnly = false,
}: {
  autoOnly?: boolean;
  query: Pick<
    UseInfiniteQueryResult,
    'hasNextPage' | 'isFetching' | 'isFetchingNextPage' | 'isFetchNextPageError' | 'fetchNextPage'
  >;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;
  useEffect(() => {
    const end = ref.current;
    if (!end || !hasNextPage || isFetching || isFetchNextPageError) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void fetchNextPage({ cancelRefetch: false });
      },
      { root: end.closest('.' + shared.panel), rootMargin: '900px 0px' },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);
  if (!hasNextPage && !isFetchNextPageError) return null;
  if (autoOnly && !isFetchNextPageError)
    return <div ref={ref}>{query.isFetchingNextPage && <Loader>{t('chat.messages.loading')}</Loader>}</div>;
  return (
    <>
      <div ref={ref} />
      <button
        type="button"
        className={shared.cancelBtn}
        disabled={isFetching}
        onClick={() => void fetchNextPage({ cancelRefetch: false })}
      >
        {query.isFetchingNextPage ? (
          <Loader inline />
        ) : (
          t(isFetchNextPageError ? 'memoryMap.retry' : 'memoryMap.more')
        )}
      </button>
    </>
  );
}

/** Switch a small batch at once so a scroll doesn't mount and release a tree on every row boundary. */
export function CollectionRows<T>({
  items,
  children,
  rowHeight,
}: {
  items: T[];
  children: (item: T) => ReactNode;
  rowHeight: number;
}) {
  const rows = [];
  const batch = 10;
  for (let i = 0; i < items.length; i += batch) {
    const count = Math.min(batch, items.length - i);
    rows.push(
      <VirtualRow
        key={i}
        id={i}
        observeHeight
        estimatedHeight={`calc(${count} * (${rowHeight}px + 20px * var(--appearance-density, 1)))`}
      >
        {() => items.slice(i, i + batch).map(children)}
      </VirtualRow>,
    );
  }
  return rows;
}
