import { VirtualRow } from './VirtualRows';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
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
}: {
  label: string;
  icon: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className={s.collection__action}
      data-danger={danger}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}

export function CollectionHeader({
  title,
  refresh,
  disabled,
  children,
}: {
  title: string;
  refresh: () => void;
  disabled: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <header className={s.collection__header}>
      <h3 className={shared.panelTitle}>{title}</h3>
      {children}
      <CollectionAction label={t('storage.refresh')} icon="restart" onClick={refresh} disabled={disabled} />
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
}: {
  query: Pick<
    UseInfiniteQueryResult,
    'hasNextPage' | 'isFetching' | 'isFetchNextPageError' | 'fetchNextPage'
  >;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLButtonElement>(null);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;
  useEffect(() => {
    const button = ref.current;
    if (!button || !hasNextPage || isFetching || isFetchNextPageError) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void fetchNextPage({ cancelRefetch: false });
      },
      { root: button.closest('.' + shared.panel), rootMargin: '900px 0px' },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);
  if (!hasNextPage) return null;
  return (
    <button
      type="button"
      ref={ref}
      className={shared.cancelBtn}
      disabled={isFetching}
      onClick={() => void fetchNextPage({ cancelRefetch: false })}
    >
      {isFetching ? <Loader inline /> : t(isFetchNextPageError ? 'memoryMap.retry' : 'memoryMap.more')}
    </button>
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
