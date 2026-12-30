import { usesWallpaper } from '../../main/wallpaper-selection';
import { useContext, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useDesktopWallpaperSources } from '../lib/useDesktopWallpaperSources';
import { exportProfile, localAppearance, readLocalDraft, uploadAppearanceImage, useAppearance } from '../lib/appearance-service';
import { newAppearance, type AppearanceProfile } from '../lib/appearance-schema';
import { formatAppearanceDiagnostic } from '../lib/appearance-validation';
import { formatSize } from '../lib/attachment-files';
import { useThemeLibrary } from '../lib/theme-library';
import { DesktopContext } from './DesktopLayer';
import { Select } from './Select';
import { wallpaperFpsOptions } from '../lib/app-settings-fields';
import { getWallpaperFps, getPauseWallpaperFullscreen, saveAppLocalSetting, subscribeAppSettings } from '../lib/app-settings';
import { useMonitors, wallpaperFor } from '../lib/wallpaper-layout';
import { MonitorLayout } from './MonitorLayout';
import switches from './MemoryPopover.module.scss';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { Loader } from './Loader';
import { WallpaperSample } from './WallpaperSample';
import { ExtensionHeader, ExtensionPanel } from './ExtensionHeader';
import { DraftActions, LibraryActions, ThemeActions, ThemeLibrary, ThemeTransferProgress } from './ThemeLibrary';
import { ThemeCodeNotice } from './ThemePackageNotice';
import { ThemeCover } from './ThemeCover';
import cover from './ThemeCover.module.scss';
import gallery from './AppearancePanel.module.scss';
import menu from './TextContextMenu.module.scss';
import { useExtensionSearch } from './ExtensionSearch';
import { VirtualRow } from './VirtualRows';
import panel from './SettingsModal.module.scss';
import rows from './RestrictionsSettings.module.scss';
import s from './WallpaperPanel.module.scss';

type Item = { id: string; name: string };
const empty = () => null;
const idle = () => () => {};

function WallpaperCover({ profile }: { profile?: AppearanceProfile }) {
  // A native theme can also provide a wallpaper. Cache that view separately from its chat cover.
  const background = useMemo(() => profile && (profile.wallpaper ? profile : {
    ...profile, wallpaper: true as const, backgroundLight: undefined, backgroundDark: undefined,
  }), [profile]);
  const placeholder = <div className={cover.placeholder}><Icon name={profile?.effectSource ? 'code' : 'monitor'} size={30}/></div>;
  return background ? <ThemeCover profile={background}>{placeholder}</ThemeCover>
    : <div className={cover.cover}>{placeholder}</div>;
}

export default function WallpaperPanel({ initialUpdates = false }: { initialUpdates?: boolean } = {}) {
  const { t } = useTranslation();
  const query = useAppearance();
  const desk = useContext(DesktopContext);
  const fps = useSyncExternalStore(subscribeAppSettings, getWallpaperFps);
  const pause = useSyncExternalStore(subscribeAppSettings, getPauseWallpaperFullscreen);
  const paused = useSyncExternalStore(desk?.subscribe ?? idle, desk?.wallpaperPaused ?? empty);
  const available = useSyncExternalStore(desk?.subscribe ?? idle, desk?.wallpaperSources ?? empty);
  const unavailable = useSyncExternalStore(desk?.subscribe ?? idle, desk?.wallpaperUnavailable ?? empty);
  const sources = available?.filter(source => !source.standalone && !source.denied) ?? [];
  const image = useRef<HTMLInputElement>(null);
  const archive = useRef<HTMLInputElement>(null);
  const [saving, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState<Item>();
  const [preview, setPreview] = useState<{ id: string; draft?: AppearanceProfile }>();
  const [editing, setEditing] = useState<{ profile: AppearanceProfile; name: string }>();
  const draftCode = useMemo(() => new Set(query.workspace?.drafts.filter(p => p.hasEffectCode).map(p => p.id)), [query.workspace?.drafts]);
  const { data, workspace } = query;
  const library = useThemeLibrary(workspace, {
    kind: 'wallpaper',
    open: draft => setPreview({ id: draft.id, draft }),
    save: async command => {
      await query.change(command);
      setPreview(undefined);
    },
  });
  const busy = saving || query.saving || library.busy;
  const screens = useMonitors(window.electronAPI?.platform === 'win32');
  const mode = workspace?.wallpaperMode ?? 'mirror';
  const [target, setTarget] = useState<string>();
  const screen = screens.find(d => d.display_id === target) ?? screens.find(d => d.primary) ?? screens[0];
  const displayId = mode === 'separate' ? screen?.display_id : undefined;
  const selected = wallpaperFor(workspace, displayId);
  const projects = useMemo(() => new Map(workspace?.profiles.map(p => [p.id, p])), [workspace?.profiles]);
  const saved = useMemo(() => data?.profiles.filter(p => p.wallpaper) ?? [], [data?.profiles]);
  const updates = new Map(saved.map(p => [p.id, library.updateFor(p)] as const).filter(([, update]) => !!update));
  const search = useExtensionSearch(t('settings.sections.wallpapers'), [...updates.keys()], initialUpdates);
  const drafts = useMemo(() => workspace?.drafts.filter(p => p.wallpaper && !projects.has(p.id))
    .map(p => ({ id: p.id, name: p.name || p.id })) ?? [], [workspace?.drafts, projects]);
  const { data: themes = [], isSuccess: themesReady } = useDesktopWallpaperSources(query);
  const themePapers = useMemo(() => {
    const ids = new Set(themes);
    return data?.profiles.filter(p => ids.has(p.id)) ?? [];
  }, [themes, data?.profiles]);
  const visibleDrafts = search.updatesOnly ? [] : drafts.filter(search.matches);
  const visibleSaved = saved.filter(search.matches);
  const visibleThemes = search.updatesOnly ? [] : themePapers.filter(search.matches);
  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await operation(); }
    catch (e: any) {
      setError(e.diagnostics?.map(formatAppearanceDiagnostic).join('\n') ||
        t(['appearance_image_invalid', 'appearance_video_invalid'].includes(e.message)
          ? 'desktopWallpaper.mediaError' : 'appearance.failed'));
    } finally { setBusy(false); }
  };
  const choose = (id?: string | null) => run(async () => {
    if (!data) return;
    await query.change({ action: 'wallpaper', id, displayId, revision: data.revision });
    setPreview(undefined);
  });
  const addMedia = (type: 'image' | 'video', file?: File) => run(async () => {
    const result = file ? await uploadAppearanceImage(file) : await localAppearance('pick-video');
    if (!result) return;
    search.clear();
    const duplicate = saved.find(p => !p.effectSource && p.background.image === result.image);
    if (duplicate) return setPreview({ id: duplicate.id });
    const profile = newAppearance(crypto.randomUUID());
    profile.name = (file?.name ?? result.name).slice(0, 80);
    profile.wallpaper = true;
    profile.background = { ...profile.background, type, image: result.image, dim: 0 };
    await query.change({ action: 'save', profile, apply: false });
    setPreview({ id: profile.id });
  });
  const draft = (id: string, apply: boolean) => run(async () => {
    const profile = await readLocalDraft(id, 'appearance');
    if (!profile.wallpaper) throw Error('appearance_kind_mismatch');
    if (!apply) return setPreview({ id, draft: profile });
    await query.change({ action: 'save', profile, displayId, apply: true });
    setPreview(undefined);
  });
  const actions = (item: Item, profile?: AppearanceProfile) => {
    const { id, name } = item;
    const active = selected === id;
    const sample = preview?.id === id ? preview.draft ?? profile : undefined;
    const open = !!sample;
    return <VirtualRow key={id} id={id} revision={profile ?? item} observeHeight estimatedHeight="auto"
      className={open ? s.expanded : gallery.galleryTile} keepMounted={open}>
      {() => {
        const draftPreview = open && !!preview?.draft;
        const own = !profile || profile.wallpaper;
        const info = projects.get(id);
        const update = updates.get(id);
        const publication = own && profile && library.publicationFor(profile);
        return <article className={gallery.card} data-active={active} data-wallpaper={id}>
        {open ? <WallpaperSample key={id} profile={sample} /> : <WallpaperCover profile={profile} />}
        <div className={gallery.libraryTitle}>
          <div className={gallery.name}>{sample?.name || name}{draftPreview && ' · ' + t('appearance.draftLabel')}</div>
          {info && <span className={gallery.projectSize}>{formatSize(info.bytes)}</span>}
          {publication && <button className={gallery.moreButton} title={t('appearance.library.publishUpdate')}
            aria-label={t('appearance.library.publishUpdate') + ' · ' + name} onClick={() => library.confirm(publication)}>
            <Icon name="upload" size={15} /></button>}
        </div>
        {profile && !profile.effectSource && <span className={gallery.codeNotice}>
          <Icon name={profile.background.type === 'video' ? 'play' : 'image'} size={14} />{t('appearance.values.' + profile.background.type)}
        </span>}
        {(profile?.effectSource || !profile && draftCode.has(id)) && <ThemeCodeNotice />}
        {own && profile && info && <DraftActions profile={profile} snapshot={info.directory}
          hasEffectCode={draftCode.has(id)} disabled={busy} onApply={() => draft(id, true)} onPreview={() => draft(id, false)} />}
        {update && <div className={gallery.libraryInfo}>
          <div className={gallery.hint}>{t('appearance.library.newVersion')}
            {!!update.hasEffectCode && !profile?.effectSource && <ThemeCodeNotice />}</div>
          <button className={panel.saveBtn} onClick={() => library.pull(item, update)}>
            {t(active ? 'appearance.library.pullActive' : 'appearance.library.pull')}
          </button>
        </div>}
        {library.transfer?.id === id ? <ThemeTransferProgress {...library.transfer} /> : <div className={`${gallery.actions} ${s.controls}`}>
          {draftPreview && profile ? null : active ? <span className={s.current}><Icon name={paused ? 'pause' : 'check'} size={15}/>
            {t(paused ? 'desktopWallpaper.pausedLabel' : 'appearance.active')}</span>
            : <button className={panel.saveBtn} onClick={() => profile ? choose(id) : draft(id, true)}>
              {t(profile ? 'appearance.apply' : 'appearance.saveApply')}</button>}
          <button className={panel.cancelBtn} aria-expanded={open} onClick={() => {
            if (open || profile) setPreview(open ? undefined : { id });
            else void draft(id, false);
          }}>{t(open ? 'desktopWallpaper.hide' : 'desktopWallpaper.preview')}</button>
          {own && <ThemeActions label={t('common.actions') + ' · ' + name}>{() => <>
            <button className={menu.item} onClick={() => run(async () => {
              if (profile) await query.manage('prepare', { id });
              await query.manage('open', { id });
            })}>{t('appearance.openFiles')}</button>
            {info?.hasPrevious && <button className={menu.item} onClick={() => run(async () => {
              await query.change({ action: 'rollback', id, revision: data!.revision });
              setPreview(undefined);
            })}>{t('appearance.previousVersion')}</button>}
            {profile && <>
              <button className={menu.item} onClick={() => setEditing({ profile, name })}>{t('workspace.rename')}</button>
              <button className={menu.item} onClick={() => run(() => exportProfile(profile))}>{t('appearance.export')}</button>
              <LibraryActions library={library} profile={profile} disabled={busy} />
              <button className={menu.item} onClick={() => run(() => query.change({ action: 'save', apply: false,
                profile: { ...profile, id: crypto.randomUUID(), revision: 0, name: name.slice(0, 60) + ' · ' + t('appearance.copy') },
              }))}>{t('appearance.copy')}</button>
            </>}
            <button className={menu.item} onClick={() => setRemoving(item)}>{t('common.delete')}</button>
          </>}</ThemeActions>}
        </div>}
      </article>;
      }}
    </VirtualRow>;
  };
  const win = window.electronAPI?.platform === 'win32';
  return <ExtensionPanel section="wallpapers">
    <div className={gallery.section} data-wallpaper-panel aria-busy={busy}>
      <ExtensionHeader section="wallpapers" library={library} disabled={busy || !data} onSwitch={() => {
        search.clear();
        setError('');
        setPreview(undefined);
      }}>
        {win && <>
          <input ref={image} type="file" accept=".png,.jpg,.jpeg,.webp,.gif" hidden onChange={e => {
            const file = e.target.files?.[0]; e.target.value = '';
            if (file) void addMedia('image', file);
          }} />
          <input ref={archive} type="file" accept=".zip" hidden onChange={e => {
            const file = e.target.files?.[0]; e.target.value = '';
            if (file) void run(async () => {
              const p = await query.importBundle(file);
              if (!p.wallpaper) setError(t('desktopWallpaper.wrongType'));
              else search.clear();
            });
          }} />
          <button className={panel.cancelBtn} disabled={busy || !data} onClick={() => image.current?.click()}><Icon name="image" />{t('appearance.values.image')}</button>
          <button className={panel.cancelBtn} disabled={busy || !data} onClick={() => addMedia('video')}><Icon name="play" />{t('appearance.values.video')}</button>
          <button className={panel.cancelBtn} disabled={busy || !data} onClick={() => archive.current?.click()}><Icon name="upload" />{t('desktopWallpaper.archive')}</button>
        </>}
      </ExtensionHeader>
      {!win ? <p className={rows.error}>{t('desktopWallpaper.unsupported')}</p> : query.isPending ?
        <Loader>{t('common.loading')}</Loader> : !data || !workspace ?
        <button className={panel.cancelBtn} onClick={() => void query.refetch()}>{t('common.tryAgain')}</button> : <>
        <ThemeLibrary library={library} downloadsDisabled={false} />
        {library.view === 'local' && <fieldset className={s.library} disabled={busy}>
          <MonitorLayout screens={screens} current={screen} mode={mode} select={setTarget}
            change={next => run(async () => {
              if (next !== mode) await query.change({ action: 'wallpaper-layout', mode: next, revision: data.revision });
            })} />
          <div className={s.options}>
            {(['auto', 'system'] as const).map(key => {
              const id = key === 'auto' ? undefined : null;
              return <button key={key} className={s.choice} aria-pressed={selected === id} onClick={() => choose(id)}>
                <strong><Icon name={selected === id ? 'check' : key === 'auto' ? 'monitor' : 'image'} size={17} />
                  {t('desktopWallpaper.' + key)}</strong>
                <span>{t(displayId && key === 'system' ? 'desktopWallpaper.systemHere' : 'desktopWallpaper.' + key + 'Help')}</span>
              </button>;
            })}
          </div>
          <div className={rows.row}>
            <div className={rows.text}>
              <span className={rows.label}>{t('desktopWallpaper.fps')}</span>
              <p>{t('desktopWallpaper.fpsHelp')}</p>
            </div>
            <Select floating className={s.fps} value={fps} options={wallpaperFpsOptions(t)} ariaLabel={t('desktopWallpaper.fps')}
              onChange={value => {
                try { saveAppLocalSetting('wallpaperFps', value); }
                catch { setError(t('common.error')); }
              }} />
          </div>
          <div className={rows.row}>
            <div className={rows.text}>
              <span className={rows.label} id="wallpaper-pause-label">{t('desktopWallpaper.pauseFullscreen')}</span>
              <p id="wallpaper-pause-help" role="status">{t(paused ? 'desktopWallpaper.paused' : 'desktopWallpaper.pauseHelp')}</p>
            </div>
            <button type="button" role="switch" aria-checked={pause} aria-labelledby="wallpaper-pause-label"
              aria-describedby="wallpaper-pause-help" className={`${switches.toggle} ${pause ? switches.toggleActive : ''}`}
              onClick={() => {
                try { saveAppLocalSetting('pauseWallpaperFullscreen', !pause); }
                catch { setError(t('common.error')); }
              }}><span /></button>
          </div>
          {unavailable && <div className={gallery.libraryInfo} role="alert">
            <p className={s.error}>{t('desktopWallpaper.unavailable')}</p>
            <button type="button" className={panel.cancelBtn} onClick={desk?.retryWallpaper}>{t('desktopWallpaper.retry')}</button>
          </div>}
          {selected === undefined && sources.length > 0 && <p className={s.hint}>
            {t(sources.length > 1 ? 'desktopWallpaper.sources' : 'desktopWallpaper.source', { count: sources.length, name: sources[0].name })}
          </p>}
          {selected && (!projects.has(selected) || themesReady && !projects.get(selected)?.wallpaper && !themes.includes(selected)) && <p role="alert" className={rows.error}>{t('desktopWallpaper.invalid')}</p>}
          {available?.some(o => o.denied && (o.selected || selected === undefined && !sources.length)) && <p className={s.hint}>{t('desktopWallpaper.permission')}</p>}
          {(saving || !paused && !displayId) && <p className={s.hint}>{saving ? t('desktopWallpaper.busy') : t('desktopWallpaper.help')}</p>}
          {error && <p className={s.error} role="alert">{error}</p>}
          {(drafts.length + saved.length + themePapers.length > 0 || search.query || search.updatesOnly) && <div className={rows.group}>{search.input}</div>}
          {(search.query || search.updatesOnly) && !visibleDrafts.length && !visibleSaved.length && !visibleThemes.length &&
            <p className={s.hint} role="status">{t('common.nothingFound')}</p>}
          {visibleDrafts.length > 0 && <section className={rows.group}>
            <h3>{t('appearance.localDrafts')}</h3>
            <div className={gallery.grid}>{visibleDrafts.map(p => actions(p))}</div>
          </section>}
          {visibleSaved.length > 0 && <section className={rows.group}>
            <h3>{t('desktopWallpaper.standalone')}</h3>
            <div className={gallery.grid}>{visibleSaved.map(p => actions(p, p))}</div>
          </section>}
          {visibleThemes.length > 0 && <section className={rows.group}>
            <h3>{t('desktopWallpaper.themes')}</h3>
            <p className={s.hint}>{t('desktopWallpaper.themesHelp')}</p>
            <div className={gallery.grid}>{visibleThemes.map(p => actions(p, p))}</div>
          </section>}
        </fieldset>}
        {editing && <ConfirmDialog open title={t('workspace.rename')} confirmTone="primary"
          confirmDisabled={busy || !editing.name.trim() || editing.name.trim() === editing.profile.name}
          input={{ value: editing.name, placeholder: t('appearance.name'), maxLength: 80,
            onChange: name => setEditing({ ...editing, name }) }}
          confirmLabel={t('common.save')} onCancel={() => setEditing(undefined)} onConfirm={() => void run(async () => {
            const profile = { ...editing.profile, name: editing.name.trim() };
            setEditing(undefined);
            await query.change({ action: 'save', profile, apply: usesWallpaper(workspace, profile.id) });
            if (preview?.id === profile.id) setPreview(undefined);
          })} />}
        {removing && <ConfirmDialog open title={t('desktopWallpaper.confirm', { name: removing.name })}
          text={usesWallpaper(workspace, removing.id) ? t('desktopWallpaper.confirmText') : undefined}
          confirmLabel={t('common.delete')} onCancel={() => setRemoving(undefined)} onConfirm={() => void run(async () => {
            setRemoving(undefined);
            await query.change({ action: 'delete', id: removing.id, revision: data.revision });
            library.forget(removing.id);
            if (preview?.id === removing.id) setPreview(undefined);
          })} />}
      </>}
    </div>
  </ExtensionPanel>;
}
