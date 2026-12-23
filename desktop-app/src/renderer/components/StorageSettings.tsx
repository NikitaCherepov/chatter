import { useVirtualRows, VirtualRowsContext } from './VirtualRows';
import {
  CollectionHeader,
  refreshCollection,
  CollectionAction,
  CollectionSearch,
  CollectionRows,
  CollectionMore,
  useCollectionSearch,
} from './CollectionHeader';
import c from './SettingsCollection.module.scss';
import { Icon } from './Icon';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { API_BASE, resolveAuthenticatedAssetUrl } from '../lib/api';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { deleteStoredFile, getStorage, type StoredFile } from '../lib/storage-api';
import { ConfirmDialog } from './ConfirmDialog';
import { Loader } from './Loader';
import shared from './SettingsModal.module.scss';
import s from './StorageSettings.module.scss';

const kinds = ['document', 'image', 'audio', 'video', 'other'] as const;
const icons = { document: 'file', image: 'image', audio: 'voice', video: 'play', other: 'folder' };
type OpenMessage = (chatId: number, messageId?: number) => void | Promise<void>;
const StorageRow = memo(function StorageRow({
  file,
  onDelete,
  onOpenMessage,
  format,
  disabled,
}: {
  file: StoredFile;
  onDelete: (file: StoredFile) => void;
  onOpenMessage?: OpenMessage;
  format: (value: number) => string;
  disabled: boolean;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className={s.storage__file}>
      <div className={s.storage__badge} data-kind={file.kind}>
        <Icon name={icons[file.kind]} size={18} />
        {file.kind === 'image' && file.url.startsWith('/api/v1/images/') && (
          <img
            loading="lazy"
            decoding="async"
            alt=""
            src={resolveAuthenticatedAssetUrl(file.url, { width: 96, firstFrame: true })}
            onError={(e) => (e.currentTarget.hidden = true)}
          />
        )}
      </div>
      <div className={s.storage__details}>
        <strong title={file.name}>{file.name}</strong>
        <small>
          {t('storage.kinds.' + file.kind)}
          {file.expiresAt
            ? ' · ' +
              t('storage.expires', {
                date: new Date(file.expiresAt * 1000).toLocaleString(i18n.language, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
              })
            : ''}
        </small>
      </div>
      <span className={s.storage__size}>{format(file.size_bytes)}</span>
      <div className={s.storage__actions}>
        {!!file.chatId && onOpenMessage && (
          <CollectionAction
            icon="chat"
            label={t('storage.openMessage')}
            onClick={() => void onOpenMessage(file.chatId!, file.messageId ?? undefined)}
          />
        )}
        <CollectionAction
          icon="trash"
          danger
          label={t('common.delete')}
          disabled={disabled}
          onClick={() => onDelete(file)}
        />
      </div>
    </div>
  );
});

export function StorageSettings({ userId, onOpenMessage }: { userId: number; onOpenMessage?: OpenMessage }) {
  const { t, i18n } = useTranslation();
  const [kind, setKind] = useState<StoredFile['kind'] | null>(null);
  const { search, setSearch, filter } = useCollectionSearch();
  const [pending, setPending] = useState<StoredFile | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const viewport = useVirtualRows(panel, 'storage', true);
  const client = useQueryClient();
  const key = ['storage', API_BASE, userId, filter, kind];
  const list = useInfiniteQuery({
    queryKey: key,
    initialPageParam: 0,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal, pageParam }) => getStorage(pageParam, filter, kind, signal),
    placeholderData: (data, previous) =>
      previous?.queryKey[1] === API_BASE && previous?.queryKey[2] === userId ? data : undefined,
    getNextPageParam: (page, _pages, offset) => (page.more ? offset + page.files.length : undefined),
  });
  const refresh = () => client.resetQueries({ queryKey: key, exact: true });
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: deleteStoredFile,
    onSuccess: async () => {
      setPending(null);
      await refresh();
    },
    onError: () => toast.error(t('storage.deleteFailed')),
  });
  const deleting = mutation.isPending;
  const loading = list.isFetching;
  const first = list.data?.pages[0];
  const data = first && 'config' in first ? first : undefined;
  const files = useMemo(
    () =>
      Array.from(
        new Map(
          list.data?.pages.flatMap((page) => page.files.map((file) => [file.filename, file] as const)),
        ).values(),
      ),
    [list.data],
  );
  const formatters = useMemo(
    () =>
      ['byte', 'kilobyte', 'megabyte', 'gigabyte'].map(
        (unit, i) =>
          new Intl.NumberFormat(i18n.language, {
            style: 'unit',
            unit,
            maximumFractionDigits: i === 3 ? 2 : 1,
          }),
      ),
    [i18n.language],
  );
  const format = useCallback(
    (value: number) => {
      const power = value >= 1024 ** 3 ? 3 : value >= 1024 ** 2 ? 2 : value >= 1024 ? 1 : 0;
      return formatters[power].format(value / 1024 ** power);
    },
    [formatters],
  );
  const limit = (data?.limitMiB ?? 0) * 1024 ** 2;
  const percent = limit && data ? (data.usedBytes / limit) * 100 : 0;
  const totals = data?.totals;

  const fraction = limit ? Math.min(percent, 100) : 100;
  return (
    <VirtualRowsContext.Provider value={viewport}>
      <div ref={panel} className={shared.panel + ' ' + c.collection}>
        <CollectionHeader
          title={t('settings.sections.storage')}
          refresh={() => void refreshCollection(client, key)}
          refreshing={loading && !list.isPending && !list.isFetchingNextPage}
          disabled={loading || deleting}
        >
          <CollectionSearch value={search} change={setSearch} />
        </CollectionHeader>
        {list.isPending && <Loader>{t('common.loading')}</Loader>}
        {list.isError && <p role="alert">{t('storage.loadFailed')}</p>}
        {data && totals && (
          <>
            <div className={s.storage__summary}>
              <div className={s.storage__usage}>
                <strong>
                  {t('storage.used', {
                    used: format(data.usedBytes),
                    limit: limit ? format(limit) : t('storage.unlimited'),
                  })}
                </strong>
                {!!limit && <span>{percent > 0 && percent < 1 ? '<1' : Math.floor(percent)}%</span>}
              </div>
              <div className={s.storage__bar} role="img" aria-label={t('storage.usage')}>
                {kinds.map((k) => (
                  <span
                    key={k}
                    data-kind={k}
                    style={{
                      minWidth: totals[k] ? 2 : 0,
                      width: (data.usedBytes ? (fraction * totals[k]) / data.usedBytes : 0) + '%',
                    }}
                  />
                ))}
              </div>
              <div className={s.storage__legend}>
                {kinds.map((k) => (
                  <button
                    type="button"
                    key={k}
                    data-kind={k}
                    aria-pressed={kind === k}
                    disabled={!totals[k] && kind !== k}
                    onClick={() => setKind(kind === k ? null : k)}
                  >
                    <i />
                    <span>{t('storage.kinds.' + k)}</span>
                    <b>{format(totals[k])}</b>
                  </button>
                ))}
              </div>
              {percent >= 90 && (
                <p className={s.storage__warning} role="status">
                  {t('storage.warning')}
                </p>
              )}
              <p className={c.collection__muted}>{t('storage.fileLimits', data.config)}</p>
            </div>
            <div className={c.collection__toolbar}>
              <strong>
                {kind ? t('storage.kinds.' + kind) : t('storage.largest')}{' '}
                <span className={c.collection__count}>{data.total}</span>
              </strong>
            </div>
            {!files.length && (
              <div className={c.collection__empty}>
                {t(filter || kind ? 'common.nothingFound' : 'storage.empty')}
              </div>
            )}
            <CollectionRows items={files} rowHeight={40}>
              {(file) => (
                <StorageRow
                  key={file.filename}
                  file={file}
                  onDelete={setPending}
                  onOpenMessage={onOpenMessage}
                  format={format}
                  disabled={deleting || list.isPlaceholderData}
                />
              )}
            </CollectionRows>
            <CollectionMore query={list} />
          </>
        )}
        {pending && (
          <ConfirmDialog
            open
            title={t('storage.deleteTitle')}
            text={t('storage.deleteText', { name: pending.name })}
            confirmLabel={t('common.delete')}
            confirmDisabled={deleting}
            onConfirm={() => mutation.mutate(pending.filename)}
            onCancel={() => {
              if (!deleting) setPending(null);
            }}
          />
        )}
      </div>
    </VirtualRowsContext.Provider>
  );
}
