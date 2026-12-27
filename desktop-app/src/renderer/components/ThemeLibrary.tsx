import menuStyle from './TextContextMenu.module.scss';
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch, captureDesktopRequestScope } from '../lib/api';
import { formatSize } from '../lib/attachment-files';
import { newAppearance, type AppearanceProfile } from '../lib/appearance-schema';
import { useDraftStatus, themeEndpoint, themeLibraryError, type ThemePage, type useThemeLibrary } from '../lib/theme-library';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { Loader } from './Loader';
import { ThemeCodeNotice, ThemePackageNotice } from './ThemePackageNotice';
import { VirtualRow } from './VirtualRows';
import cover from './ThemeCover.module.scss';
import a from './SettingsModal.module.scss';
import s from './AppearancePanel.module.scss';

type Props = {
  library: ReturnType<typeof useThemeLibrary>;
  downloadsDisabled: boolean;
  sample?: (profile: AppearanceProfile) => ReactNode;
};

export function ThemeTransferProgress({ progress, version }: NonNullable<Props['library']['transfer']>) {
  const { t } = useTranslation();
  const transfer = useSyncExternalStore(progress.subscribe, progress.read);
  if (!transfer || transfer.sent >= transfer.total) {
    return <div className={s.uploadProgress}>
      <Loader inline>{version ? t(transfer ? 'appearance.library.savingLocal' : 'common.loading') : t(transfer ? 'appearance.library.savingUpload' : 'appearance.library.preparingArchive')}</Loader>
    </div>;
  }
  const { sent, total } = transfer;
  return <div className={s.uploadProgress}>
    <span><Icon name={version ? "download" : "upload"} size={14} /> {formatSize(sent)} / {formatSize(total)}
      <strong>{Math.floor(sent * 100 / total)}%</strong>
    </span>
    <progress max={total} value={sent} aria-label={t(version ? 'common.loading' : 'appearance.library.upload')} />
  </div>;
}

export function ThemeLibrary({ library, sample, downloadsDisabled }: Props) {
  const { t, i18n } = useTranslation();
  const { pending, busy, view, confirm } = library;
  const catalog = view === 'catalog';
  const { kind } = library;
  const widgets = kind === 'widget';
  const wallpapers = kind === 'wallpaper';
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
  const items = query.data?.pages.flatMap(page => page.items.filter(item =>
    widgets ? item.preview.widget : !item.preview.widget && Boolean(item.preview.wallpaper) === wallpapers && Boolean(item.preview.language) === (kind === 'shell')));
  const error = library.error ?? query.error;
  const title = (key: string) => t('appearance.library.' + key);
  const hint = wallpapers ? t('desktopWallpaper.catalogHint') : widgets ? t('widgets.catalogHint') : title(kind === 'shell' ? 'shellCatalogHint' : 'catalogHint');
  const help = (action: string) => {
    if ((widgets || wallpapers) && ['upload', 'update', 'publishUpdate'].includes(action)) {
      return (action === 'publishUpdate' ? title('republishHelp') + ' ' : '') + t(wallpapers ? 'desktopWallpaper.shareHelp' : 'widgets.shareHelp');
    }
    if (pending?.kind === 'publishUpdate' && !('shell' in pending.theme && pending.theme.shell)) return title('publishAppearanceHelp');
    return title(action + 'Help');
  };
  return <>
    {pending?.kind === 'pull' ? <ConfirmDialog open title={title('conflict')}
      text={t('appearance.library.conflictHelp', { name: pending.theme.name })} confirmLabel={title('keepCopy')} confirmTone="primary" confirmFirst
      confirmDisabled={busy} onConfirm={() => library.submit(pending.theme.name.slice(0, 60) + ' · ' + title('personal'))}
      alternative={{ label: title('replace'), onClick: () => library.submit() }}
      onCancel={() => confirm(null)} /> : pending && <ConfirmDialog open title={title(pending.kind) + ' · ' + pending.theme.name}
      text={help(pending.kind)}
      confirmLabel={title(pending.kind)}
      confirmTone={pending.kind === 'remove' ? 'danger' : 'primary'}
      confirmDisabled={busy} onConfirm={() => library.submit()} onCancel={() => confirm(null)} />}
    {busy && !library.transfer && <Loader>{t('common.loading')}</Loader>}
    {error && <p role="alert" className={s.error}>
      {(widgets || wallpapers) && query.error?.message === 'theme_invalid'
        ? title('errors.upgrade') : themeLibraryError(error, t)}
    </p>}
    {view !== 'local' && <>
      <div className={s.libraryInfo}>
        <div className={s.hint}>
          {catalog ? hint : first && t('appearance.library.usage', {
            used: formatSize(first.usage.bytes), limit: formatSize(first.limits.bytes),
            archive: formatSize(first.limits.archive),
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
          return <VirtualRow key={theme.version} id={theme.version} revision={theme} observeHeight estimatedHeight="auto" className={s.galleryTile}>
            {() => <article className={s.card}>
              {theme.preview.cover
                ? <div className={cover.cover} data-widget={widgets || undefined}><img src={theme.preview.cover} alt="" decoding="async" /></div>
                : sample ? sample({ ...newAppearance(), ...theme.preview })
                  : <div className={`${cover.cover} ${cover.placeholder}`} data-widget><Icon name="code" size={32} /></div>}
              <div className={s.libraryTitle}>
                <div className={s.name}>{theme.name}</div>
                {!catalog && <button type="button" disabled={busy} className={s.moreButton}
                  title={title('remove')} aria-label={title('remove') + ' · ' + theme.name}
                  onClick={() => confirm({ kind: 'remove', theme })}><Icon name="trash" size={15} /></button>}
              </div>
              <div className={s.hint}>
                {catalog && <>{theme.author || title(theme.mine ? 'mine' : 'anonymous')} · </>}
                {new Date(theme.updated).toLocaleDateString(i18n.language)} · {formatSize(theme.bytes)}
                {theme.preview.video && <> · {t('appearance.values.video')}</>}
                {theme.preview.language && <> · {theme.preview.language.toUpperCase()}</>}
                {!catalog && <div>{title(published ? 'published' : theme.published ? 'outdated' : 'private')}</div>}
                {saved && !saved.current && <div>{title('newVersion')}</div>}
              </div>
              {theme.preview.hasEffectCode && <ThemeCodeNotice />}
              <ThemePackageNotice dependencies={theme.preview.dependencies} downloadsDisabled={downloadsDisabled} />
              {library.transfer?.version === theme.version ? <ThemeTransferProgress {...library.transfer} /> : <div className={s.actions}>
                {saved?.current && saved.draft && !widgets ? <button type="button" className={a.cancelBtn} disabled={busy}
                    onClick={() => library.resume(saved)}>{title('resume')}</button>
                  : saved?.current ? <span className={s.active}><Icon name="check" size={15} />{title('installed')}</span>
                  : saved ? <button type="button" disabled={busy} className={a.saveBtn}
                    onClick={() => library.pull(saved, theme)}>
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
              </div>}
            </article>}
          </VirtualRow>;
        })}
      </div>
      {query.hasNextPage && <button type="button" disabled={query.isFetching} className={a.cancelBtn}
        onClick={() => void query.fetchNextPage()}>{title('more')}</button>}
    </>}
  </>;
}

export function ThemeActions({ label, children }: { label: string; children: () => ReactNode }) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  useEffect(() => {
    const element = menu.current!;
    function beforeToggle(event: Event) {
      const opening = (event as ToggleEvent).newState === 'open';
      if (opening) setVisited(true);
      setOpen(opening);
    }
    element.addEventListener('beforetoggle', beforeToggle);
    return () => element.removeEventListener('beforetoggle', beforeToggle);
  }, []);
  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const element = menu.current;
    const anchor = trigger.current.getBoundingClientRect();
    const margin = 8, gap = 4;
    const below = window.innerHeight - anchor.bottom - margin - gap;
    const above = anchor.top - margin - gap;
    element.style.maxHeight = '';
    const flip = element.offsetHeight > below && above > below;
    element.style.maxHeight = Math.max(0, flip ? above : below) + 'px';
    element.style.left = Math.max(margin, Math.min(anchor.right - element.offsetWidth, window.innerWidth - element.offsetWidth - margin)) + 'px';
    element.style.top = (flip ? anchor.top - element.offsetHeight - gap : anchor.bottom + gap) + 'px';
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const dismiss = (event: Event) => { if (!event.composedPath().includes(element)) element.hidePopover(); };
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [open]);
  function close() {
    menu.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  return <>
    <button ref={trigger} type="button" className={s.moreButton} title={label} aria-label={label}
      aria-controls={id} aria-expanded={open} popoverTarget={id}>
      <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true">
        <circle cx="4" cy="10" r="1.5" /><circle cx="10" cy="10" r="1.5" /><circle cx="16" cy="10" r="1.5" />
      </svg>
    </button>
    <div ref={menu} id={id} {...{ popover: 'auto' }} data-native-overlay role="group" aria-label={label}
      className={`${menuStyle.menu} ${s.extraActions}`} onClick={event => {
        if ((event.target as Element).closest('button')) close();
      }} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      }}>
      {visited && children()}
    </div>
  </>;
}

export function PreviewIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function DraftActions({ profile, snapshot, disabled, hasEffectCode, onPreview, onApply }: {
  profile: AppearanceProfile;
  hasEffectCode?: boolean;
  snapshot: string;
  disabled: boolean;
  onPreview: () => Promise<void>;
  onApply: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const status = useDraftStatus(profile.id, snapshot);
  const [pending, setPending] = useState(false);
  if (status.isError) return <span className={s.error}>{t('appearance.draftInvalid')}</span>;
  if (!status.data) return null;
  const busy = pending || disabled || status.isFetching;
  const start = async (action: () => Promise<void>) => {
    setPending(true);
    try { await action(); } finally { setPending(false); }
  };
  return <div className={s.draftChanges}>
    <span>{t('appearance.draftChanged')}</span>
    {hasEffectCode && !profile.effectSource && <ThemeCodeNotice />}
    <div className={s.libraryInfo}>
      <button type="button" className={a.cancelBtn} disabled={busy} title={t('appearance.preview')}
        aria-label={t('appearance.preview') + ' · ' + profile.name} onClick={() => void start(onPreview)}>
        <PreviewIcon />
      </button>
      <button type="button" className={a.saveBtn} disabled={busy} onClick={() => void start(onApply)}>
        {t('appearance.applyDraft')}
      </button>
    </div>
  </div>;
}

export function LibraryActions({ library, profile, disabled, editing }: {
  library: Props['library'];
  profile: Parameters<Props['library']['updateFor']>[0];
  disabled: boolean;
  editing?: boolean;
}) {
  const { t } = useTranslation();
  const version = library.updateFor(profile);
  return <>
    {library.linked(profile.id) && <button type="button" className={menuStyle.item}
      disabled={library.busy || disabled}
      onClick={() => library.confirm({ kind: 'detach', theme: profile })}>
      {t('appearance.library.detach')}
    </button>}
    {library.ownLink(profile) && !version && <button type="button" className={menuStyle.item}
      disabled={library.busy || disabled || editing}
      onClick={() => library.confirm({ kind: 'update', theme: profile, link: library.ownLink(profile)! })}>
      {t('appearance.library.update')}
    </button>}
    <button type="button" className={menuStyle.item}
      disabled={library.busy || disabled || editing}
      onClick={() => library.confirm({ kind: 'upload', theme: profile })}>
      {t(library.ownLink(profile) ? 'appearance.library.newCopy' : 'appearance.library.upload')}
    </button>
  </>;
}
