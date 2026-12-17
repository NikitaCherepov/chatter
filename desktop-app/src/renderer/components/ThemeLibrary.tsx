import { useSyncExternalStore, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch, ApiError, captureDesktopRequestScope } from '../lib/api';
import { formatSize } from '../lib/attachment-files';
import { newAppearance, type AppearanceProfile } from '../lib/appearance-schema';
import { themeEndpoint, type ThemePage, type useThemeLibrary } from '../lib/theme-library';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { Loader } from './Loader';
import { ThemePackageNotice } from './ThemePackageNotice';
import { VirtualRow } from './VirtualRows';
import cover from './ThemeCover.module.scss';
import a from './SettingsModal.module.scss';
import s from './AppearancePanel.module.scss';

type Props = {
  library: ReturnType<typeof useThemeLibrary>;
  shells: boolean;
  downloadsDisabled: boolean;
  sample: (profile: AppearanceProfile) => ReactNode;
};

export function ThemeUploadProgress({ progress }: NonNullable<Props['library']['upload']>) {
  const { t } = useTranslation();
  const transfer = useSyncExternalStore(progress.subscribe, progress.read);
  if (!transfer || transfer.sent >= transfer.total) {
    return <div className={s.uploadProgress}>
      <Loader inline>{t(transfer ? 'appearance.library.savingUpload' : 'appearance.library.preparingArchive')}</Loader>
    </div>;
  }
  const { sent, total } = transfer;
  return <div className={s.uploadProgress}>
    <span><Icon name="upload" size={14} /> {formatSize(sent)} / {formatSize(total)}
      <strong>{Math.floor(sent * 100 / total)}%</strong>
    </span>
    <progress max={total} value={sent} aria-label={t('appearance.library.upload')} />
  </div>;
}

export function ThemeLibrary({ library, shells, sample, downloadsDisabled }: Props) {
  const { t, i18n } = useTranslation();
  const { pending, busy, view, confirm } = library;
  const catalog = view === 'catalog';
  const kind = shells ? 'shell' : 'appearance';
  const query = useInfiniteQuery({
    queryKey: [...library.scope, view, kind],
    enabled: view !== 'local',
    networkMode: 'always',
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => apiFetch<ThemePage>(
      themeEndpoint + '?scope=' + view + '&kind=' + kind + '&offset=' + pageParam, { signal }, captureDesktopRequestScope(),
    ),
    getNextPageParam: (page, _pages, offset) => page.more ? offset + page.items.length : undefined,
    retry: false,
  });
  const first = query.data?.pages[0];
  // Older servers return a mixed page. Keep pagination offsets based on the raw page.
  const items = query.data?.pages.flatMap(page => page.items.filter(item => Boolean(item.preview.language) === shells));
  const error = library.error ?? query.error;
  const code = error instanceof ApiError && error.status === 404 && error.code !== 'theme_missing'
    ? 'upgrade' : error instanceof ApiError && error.status === 413 ? 'theme_oversize' : error?.message;
  const title = (kind: string) => t('appearance.library.' + kind);
  return <>
    {pending?.kind === 'pull' ? <ConfirmDialog open title={title('conflict')}
      text={t('appearance.library.conflictHelp', { name: pending.theme.name })} confirmLabel={title('keepCopy')} confirmTone="primary" confirmFirst
      confirmDisabled={busy} onConfirm={() => library.submit(pending.theme.name.slice(0, 60) + ' · ' + title('personal'))}
      alternative={{ label: title('replace'), onClick: () => library.submit() }}
      onCancel={() => confirm(null)} /> : pending && <ConfirmDialog open title={title(pending.kind) + ' · ' + pending.theme.name}
      text={title(pending.kind === 'publishUpdate' && !pending.theme.shell ? 'publishAppearanceHelp' : pending.kind + 'Help')}
      confirmLabel={title(pending.kind)}
      confirmTone={pending.kind === 'remove' ? 'danger' : 'primary'}
      confirmDisabled={busy} onConfirm={() => library.submit()} onCancel={() => confirm(null)} />}
    {busy && !library.upload && <Loader>{t('common.loading')}</Loader>}
    {error && <p role="alert" className={s.error}>
      {/^Additional library downloads (are|were) disabled/.test(code ?? '') ? t('themePackages.enableHint')
        : t('appearance.library.errors.' + code, { defaultValue: t('appearance.errors.' + code, { defaultValue: t('appearance.failed') }) })}
    </p>}
    {view !== 'local' && <>
      <div className={s.libraryInfo}>
        <div className={s.hint}>
          {catalog ? title(shells ? 'shellCatalogHint' : 'catalogHint') : first && t('appearance.library.usage', {
            used: formatSize(first.usage.bytes), limit: formatSize(first.limits.bytes),
            archive: formatSize(first.limits.archive), count: first.usage.publications, max: first.limits.publications,
          })}
        </div>
        <button type="button" className={s.moreButton} disabled={busy || query.isFetching}
          aria-label={title('refresh')} title={title('refresh')} onClick={() => void query.refetch()}>
          {query.isFetching && !query.isPending ? <Loader size={15} /> : <Icon name="refresh" size={15} />}
        </button>
      </div>
      {query.isPending && <Loader>{t('common.loading')}</Loader>}
      {first && !items?.length && !query.hasNextPage && <p className={s.hint}>{title(catalog ? 'noPublic' : 'noPrivate')}</p>}
      <div className={s.grid}>
        {items?.map(theme => {
          const published = theme.published === theme.version;
          const saved = library.installed(theme);
          const publish = theme.published ? 'republish' : 'publish';
          return <VirtualRow key={theme.version} id={theme.version} revision={theme}>
            {() => <article className={s.card}>
              {theme.preview.cover
                ? <div className={cover.cover}><img src={theme.preview.cover} alt="" decoding="async" /></div>
                : sample({ ...newAppearance(), ...theme.preview })}
              <div className={s.libraryTitle}>
                <div className={s.name}>{theme.name}</div>
                {!catalog && <button type="button" disabled={busy} className={s.moreButton}
                  title={title('remove')} aria-label={title('remove') + ' · ' + theme.name}
                  onClick={() => confirm({ kind: 'remove', theme })}><Icon name="trash" size={15} /></button>}
              </div>
              <div className={s.hint}>
                {catalog && <>{theme.mine ? title('mine') : theme.author || title('anonymous')} · </>}
                {new Date(theme.updated).toLocaleDateString(i18n.language)} · {formatSize(theme.bytes)}
                {theme.preview.video && <> · {t('appearance.values.video')}</>}
                {theme.preview.language && <> · {theme.preview.language.toUpperCase()}</>}
                {!catalog && <div>{title(published ? 'published' : theme.published ? 'outdated' : 'private')}</div>}
                {saved && !saved.current && <div>{title('newVersion')}</div>}
              </div>
              <ThemePackageNotice dependencies={theme.preview.dependencies} downloadsDisabled={downloadsDisabled} />
              <div className={s.actions}>
                {saved?.current && saved.draft ? <button type="button" className={a.cancelBtn} disabled={busy}
                    onClick={() => library.resume(saved)}>{title('resume')}</button>
                  : saved?.current ? <span className={s.active}><Icon name="check" size={15} />{title('installed')}</span>
                  : saved ? <button type="button" disabled={busy} className={a.saveBtn}
                    onClick={() => library.pull(saved, theme.version)}>
                    {title(library.active(saved.id) ? 'pullActive' : 'pull')}
                  </button>
                  : <button type="button" disabled={busy} className={a.cancelBtn}
                    onClick={() => library.add(theme)}>
                    {title('addToLibrary')}
                  </button>}
                {!catalog && <>
                  {!published && <button type="button" disabled={busy} className={a.saveBtn}
                    onClick={() => confirm({ kind: publish, theme })}>{title(publish)}</button>}
                  {theme.published && <button type="button" disabled={busy} className={a.cancelBtn}
                    onClick={() => confirm({ kind: 'unpublish', theme })}>{title('unpublish')}</button>}
                </>}
              </div>
            </article>}
          </VirtualRow>;
        })}
      </div>
      {query.hasNextPage && <button type="button" disabled={query.isFetching} className={a.cancelBtn}
        onClick={() => void query.fetchNextPage()}>{title('more')}</button>}
    </>}
  </>;
}
