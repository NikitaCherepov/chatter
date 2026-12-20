import { Loader } from './Loader';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { AnimatedCollapse } from './AnimatedDisclosure';
import menuStyle from './TextContextMenu.module.scss';
import { useTranslation } from 'react-i18next';
import { localAppearance, useAppearance, useThemePackageSettings } from '../lib/appearance-service';
import { getResolvedTheme, type ResolvedTheme } from '../lib/theme';
import { ThemePackageNotice } from './ThemePackageNotice';
import {
  APPEARANCE_FONTS,
  APPEARANCE_CAPABILITIES,
  APPEARANCE_MOTION_PRESETS,
  appearanceMotionValues,
  parseAppearanceMotion,
  type AppearanceMotion,
  DEFAULT_MATERIAL,
  type AppearanceMaterial,
  DEFAULT_APPEARANCE,
  newAppearance,
  parseAppearanceProfile,
  type AppearanceProfile,
} from '../lib/appearance-schema';
import {
  APPEARANCE_APPLIED_EVENT,
  animateMessageArrival,
  finishAppearancePreview,
  getAppearancePreview,
  previewAppearance,
} from '../lib/appearance-runtime';
import { THEME_ARCHIVE_BYTES, isAppearanceAssetURL } from '../../main/appearance-project';
import { formatSize } from '../lib/attachment-files';
import { VideoWallpaper } from './VideoWallpaper';
import { appearanceColors, materialColors } from '../lib/appearance-colors';
import { resolveAuthenticatedAssetUrl } from '../lib/api';
import { Select } from './Select';
import Slider from './Slider';
import { AppearanceShellEditor } from './AppearanceShellEditor';
import { ThemeCover, useWarmThemeCovers } from './ThemeCover';
import { SegmentedControl } from './SegmentedControl';
import { ThemeLibrary, ThemeTransferProgress } from './ThemeLibrary';
import { useDraftStatus, useThemeLibrary, type ThemeView } from '../lib/theme-library';
import { VirtualRow } from './VirtualRows';
import { validateAppearanceCode as validateShell } from '../lib/appearance-validation';
import a from './SettingsModal.module.scss';
import rows from './RestrictionsSettings.module.scss';
import s from './AppearancePanel.module.scss';

const motionPresets = ['none', 'fade', 'slide', 'scale'] as const;
type MotionPreset = (typeof motionPresets)[number];

function selectedMotionPreset(motion: AppearanceMotion): MotionPreset | 'custom' {
  if (motion.preset === 'none') return 'none';
  for (const name of ['fade', 'slide', 'scale'] as const) {
    const preset = APPEARANCE_MOTION_PRESETS[name];
    if (
      motion.preset === preset.preset &&
      motion.duration === preset.duration &&
      motion.distance === preset.distance &&
      motion.scale === preset.scale &&
      motion.easing === preset.easing
    )
      return name;
  }
  return 'custom';
}

const STANDARD_SAMPLE = newAppearance();
function LibrarySection({ title, badge, warning, initiallyOpen = false, children }: {
  title: string; badge?: number; warning?: boolean; initiallyOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const id = useId();
  return <section className={s.disclosure}>
    <button type="button" className={s.disclosureToggle} aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(value => !value)}>
      {title}{!!badge && <span className={warning ? s.issueCount : s.count}>{badge}</span>}
    </button>
    <div id={id}><AnimatedCollapse open={open}>{children}</AnimatedCollapse></div>
  </section>;
}

function ThemeActions({ label, children }: { label: string; children: () => ReactNode }) {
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

function PreviewIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function DraftActions({ profile, snapshot, disabled, onPreview, onApply }: {
  profile: AppearanceProfile;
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

function DraftList({ drafts, profiles, onEdit, onPreview, onFiles }: {
  drafts: { id: string; name?: string }[]; profiles: AppearanceProfile[];
  onEdit: (id: string) => void; onPreview: (id: string) => void; onFiles: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const term = search.trim().toLocaleLowerCase();
  const names = new Map(profiles.map(profile => [profile.id, profile.name]));
  const visible = drafts.map(({ id, name }) => ({ id, name: name || names.get(id) || id, saved: names.has(id) }))
    .filter(({ id, name }) => !term || [id, name].some(value => value.toLocaleLowerCase().includes(term)))
    .sort((a, b) => Number(a.saved) - Number(b.saved));
  return <div className={s.draftContent}>
    {(drafts.length > 8 || search) && <input className={a.fieldInput} type="search" value={search}
      aria-label={t('appearance.localDrafts') + ' · ' + t('common.search')} placeholder={t('common.searchPlaceholder')}
      onChange={event => setSearch(event.target.value)} />}
    <div className={s.draftList}>
      {visible.map(({ id, name, saved }) => <div key={id} className={s.draftRow}>
        <button type="button" className={s.draftPreview} title={name + ' · ' + id}
          aria-label={t('appearance.edit') + ' · ' + name} onClick={() => onEdit(id)}>
          <span>{name}</span>
          <small>{t(saved ? 'appearance.workingCopy' : 'appearance.draftLabel')}</small>
        </button>
        <button type="button" className={s.rowIcon} title={t('appearance.preview')}
          aria-label={t('appearance.preview') + ' · ' + name} onClick={() => onPreview(id)}>
          <PreviewIcon />
        </button>
        <button type="button" className={s.rowIcon} title={t('appearance.openFiles')}
          aria-label={t('appearance.openFiles') + ' · ' + name} onClick={() => onFiles(id)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M3 19V5h6l2 3h10v11H3Z" strokeLinejoin="round" />
          </svg>
        </button>
      </div>)}
      {!visible.length && <p className={s.hint}>{t('common.nothingFound')}</p>}
    </div>
  </div>;
}
function sampleColors(profile: AppearanceProfile, mode: ResolvedTheme, scope?: string) {
  const { background } = profile;
  const colors = appearanceColors(
    (background.type === 'image' || background.type === 'video') && !background.image
      ? { ...profile, background: { ...background, type: 'solid' } }
      : profile,
    mode,
    resolveAuthenticatedAssetUrl,
    scope,
  );
  const panel = profile.materials?.panels
    ? materialColors(
        profile[mode],
        profile.materials.panels,
        profile[mode].surface ?? colors.panel['--bg-secondary'],
      )
    : null;
  const composer = profile.materials?.composer
    ? materialColors(
        profile[mode],
        profile.materials.composer,
        profile[mode].surface ?? colors.panel['--bg-input'],
      )
    : null;
  return { colors, panel, composer };
}

function ChatSample({ profile, mode, onVideoError }: { profile: AppearanceProfile; mode: ResolvedTheme; onVideoError: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const { colors, composer } = sampleColors(profile, mode, '#' + CSS.escape(id));
  const input = composer?.tokens ?? colors.panel;
  const { typography, geometry } = profile;
  return (
    <div id={id} className={s.chatSample} aria-hidden="true" style={{
      backgroundColor: colors.chat['--bg-secondary'],
      backgroundImage: colors.background,
      backgroundPosition: profile.background.position,
      color: colors.chat['--text-body'],
      fontFamily: colors.fontFamily(typography.messageFont) + ', system-ui, sans-serif',
      fontSize: typography.messageSize * .9,
      lineHeight: typography.lineHeight,
      gap: 12 * geometry.density,
    }}>
      {colors.css && <style>{colors.css}</style>}
      {profile.background.type === 'video' && profile.background.image &&
        <VideoWallpaper value={profile.background} overlay={colors.background} onError={onVideoError} />}
      <div className={s.sampleQuestion} data-appearance-part="message-user" style={{
        background: colors.chat['--bg-bubble'], borderRadius: geometry.radius,
      }}>{t('appearance.sampleQuestion')}</div>
      <div className={s.sampleReply}>
        <span data-message-avatar style={{ background: colors.chat['--accent'], color: colors.chat['--accent-contrast'],
          borderRadius: geometry.radius }}><Icon name="chat" size={16} /></span>
        <div><strong data-appearance-part="message-name">Chatter</strong>
          <div data-appearance-part="message-assistant">{t('appearance.sampleReply')}</div></div>
      </div>
      <div className={s.sampleInput} data-appearance-part="composer" style={{
        fontFamily: colors.fontFamily(typography.uiFont) + ', system-ui, sans-serif',
        fontSize: typography.uiSize * .85,
        background: composer?.fill ?? input['--bg-input'],
        color: input['--text-muted'],
        borderColor: composer?.border ?? input['--border-input'],
        borderRadius: composer?.radius ?? geometry.radius,
        backdropFilter: composer?.filter,
        boxShadow: composer?.shadow,
      }}>
        <div data-appearance-part="composer-input">{t('chat.composer.placeholder')}</div>
        <span data-appearance-part="send-button" style={{ background: input['--accent'], color: input['--accent-contrast'], borderRadius: geometry.radius }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 2 11 13M22 2 15 22 11 13 2 9Z" />
          </svg>
        </span>
      </div>
    </div>
  );
}

function EditorDetails({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return <LibrarySection title={t('appearance.advanced')}>
    <div className={s.advanced}>{children}</div>
  </LibrarySection>;
}

export const AppearanceSample = memo(function AppearanceSample({
  profile,
}: {
  profile: AppearanceProfile;
}) {
  return (
    <div className={s.sample} aria-hidden="true">
      {(['light', 'dark'] as const).map((mode) => {
        const { colors, panel, composer } = sampleColors(profile, mode);
        return (
          <div
            className={s.mini}
            key={mode}
            style={{
              background: `${colors.background === 'none' ? '' : colors.background + ' center/cover '}${colors.chat['--bg-secondary']}`,
              color: colors.chat['--text-body'],
            }}
          >
            <aside
              style={{
                background: panel?.fill ?? colors.panel['--bg-secondary'],
                color: panel?.tokens['--text-body'] ?? colors.panel['--text-body'],
                backdropFilter: panel?.filter,
                boxShadow: panel?.shadow,
              }}
            />
            <div>
              <i />
              <i style={{ background: profile[mode].accent }} />
              <i />
              {composer && (
                <span
                  className={s.materialMini}
                  style={{
                    background: composer.fill,
                    color: composer.tokens['--text-body'],
                    backdropFilter: composer.filter,
                    boxShadow: composer.shadow,
                    borderColor: composer.border,
                    borderRadius: (composer.radius ?? profile.geometry.radius) / 2,
                  }}
                >
                  Aa
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
});
export function AppearancePanel({ initialDraft, onShellPreview, shells = false, onImportOther }: {
  shells?: boolean;
  onImportOther?: (profile: AppearanceProfile) => void;
  initialDraft?: AppearanceProfile;
  onShellPreview?: (profile: AppearanceProfile) => void;
} = {}) {
  const { t } = useTranslation(),
    query = useAppearance(),
    state = query.data ?? DEFAULT_APPEARANCE;
  const profiles = useMemo(() => state.profiles.filter(p => Boolean(p.shell) === shells), [state.profiles, shells]);
  const { shellActive, baseId } = query;
  const selectedId = shells ? state.activeId : baseId;
  useWarmThemeCovers(profiles, shells ? undefined : STANDARD_SAMPLE);
  const downloadsDisabled = useThemePackageSettings().data?.downloadsAllowed === false;
  const [draft, setDraft] = useState<AppearanceProfile | null>(() => initialDraft ? structuredClone(initialDraft) : null),
    [failure, setError] = useState(''),
    [uploading, setUploading] = useState(false);
  const error = failure === 'themePackages.enableHint' ? downloadsDisabled && t(failure) : failure;
  const [palette, setPalette] = useState<ResolvedTheme>(() => getResolvedTheme());
  const compact = !!draft && !draft.shell;
  const editor = useRef<HTMLDivElement>(null);
  const gallery = useRef<HTMLElement>(null);
  const galleryScroll = useRef<number | null>(draft ? 0 : null);
  const savedCard = useRef<string | null>(null);
  const [editCode, setEditCode] = useState(false);
  const editing = Boolean(draft);
  const currentDraft = useRef(draft);
  currentDraft.current = draft;
  const importFile = useRef<HTMLInputElement>(null);
  const backgroundFile = useRef<HTMLInputElement>(null);
  const mediaSources = useRef({ image: '', video: '' });
  const [failedVideo, setFailedVideo] = useState('');
  const motionSample = useRef<HTMLDivElement>(null);
  const sampleAnimation = useRef<Animation | undefined>(undefined);
  const motion = draft ? appearanceMotionValues(draft.motion) : undefined;
  const motionPreset = motion ? selectedMotionPreset(motion) : 'none';
  useEffect(() => () => sampleAnimation.current?.cancel(), [draft?.motion]);
  useEffect(() => {
    const done = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (draft && detail.id === draft.id && detail.revision === draft.revision) {
        savedCard.current = draft.id;
        setDraft(null);
      }
    };
    window.addEventListener(APPEARANCE_APPLIED_EVENT, done);
    return () => window.removeEventListener(APPEARANCE_APPLIED_EVENT, done);
  }, [draft]);
  useEffect(() => {
    if (draft && getAppearancePreview()?.id === draft.id) {
      try {
        previewAppearance(parseAppearanceProfile(draft));
      } catch {}
    }
  }, [draft]);

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
    } catch (e: any) {
      if (/^Additional library downloads (are|were) disabled/.test(e?.message)) {
        setError('themePackages.enableHint');
        return;
      }
      if (Array.isArray(e?.diagnostics)) {
        setError(t('appearance.errors.appearance_build_failed') + '\n' + e.diagnostics
          .map((item: { file: string; line: number; column: number; message: string }) => `${item.file}:${item.line}:${item.column} ${item.message}`).join('\n'));
        return;
      }
      setError(
        t('appearance.errors.' + (e?.data?.error || e?.message), {
          defaultValue: e?.message?.startsWith('theme.json:') ? e.message : t('appearance.failed'),
        }),
      );
    }
  };
  const open = (profile: AppearanceProfile, showCode = false) => {
    mediaSources.current = { image: '', video: '' };
    setFailedVideo('');
    if (Boolean(profile.shell) !== shells && onImportOther) {
      onImportOther(profile);
      return;
    }
    setError('');
    galleryScroll.current = gallery.current?.parentElement?.scrollTop ?? 0;
    setEditCode(showCode);
    setPalette(getResolvedTheme());
    setDraft(structuredClone(profile));
  };
  const library = useThemeLibrary(query.workspace, shells, open, async command => {
    await query.change(command);
    if (library.view !== 'local') savedCard.current = command.profile.id;
  });
  useLayoutEffect(() => {
    const panel = gallery.current?.parentElement;
    if (!panel || library.view !== 'local') return;
    if (editing) {
      if (shells) panel.scrollTop = 0;
      else editor.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
      return;
    }
    if (galleryScroll.current !== null) {
      panel.scrollTop = galleryScroll.current;
      galleryScroll.current = null;
    }
    if (savedCard.current) {
      gallery.current?.querySelector(`[data-virtual-row-id="${CSS.escape(savedCard.current)}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      savedCard.current = null;
    }
  }, [editing, shells, query.isPending, library.view]);
  const importProfile = async (file: File) => {
    await run(async () => {
      if (file.name.toLowerCase().endsWith('.zip')) {
        if (file.size > THEME_ARCHIVE_BYTES) throw new Error('appearance_archive_limit');
        open(await query.manage('import-bundle', { data: new Uint8Array(await file.arrayBuffer()) }));
        return;
      }
      if (file.size > 1_000_000) throw new Error('appearance_invalid');
      const profile = parseAppearanceProfile(JSON.parse((await file.text()).replace(/^\uFEFF/, '')));
      const imported = { ...profile, id: crypto.randomUUID(), revision: 0 };
      await query.saveDraft(imported);
      open(imported);
    });
  };
  const exportProfile = async (profile: AppearanceProfile) => {
    const bytes = await query.manage('export-bundle', { id: profile.id });
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = profile.id + '.zip';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const duplicate = (profile: AppearanceProfile) =>
    open({
      ...profile,
      id: crypto.randomUUID(),
      revision: 0,
      name: profile.name + ' · ' + t('appearance.copy'),
    });
  const previewDraft = (id: string) => run(async () => {
    const profile = await query.previewDraft(id, shells ? 'shell' : 'appearance');
    if (profile.shell) onShellPreview?.(profile);
  });
  const applyDraft = (saved: AppearanceProfile) => run(async () => {
    const profile = parseAppearanceProfile(await localAppearance('read-draft', {
      id: saved.id, kind: shells ? 'shell' : 'appearance',
    }));
    if (profile.revision !== saved.revision) throw Error('appearance_conflict');
    await saveProfile(profile, true);
  });
  const saveProfile = async (profile: AppearanceProfile, apply: boolean) => {
    await query.change({ action: 'save', profile, apply });
    finishAppearancePreview(profile);
    setDraft(null);
  };
  const save = (apply: boolean) => run(async () => {
    if (!draft) return;
    await saveProfile(parseAppearanceProfile(draft), apply);
  });
  const input = (
    label: string,
    value: string | number,
    change: (value: string) => void,
    type = 'text',
    limits: any = {},
  ) => (
    <label key={label} className={s.field}>
      {label}
      <input
        className={a.fieldInput}
        type={type}
        value={value}
        {...limits}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
  const options = (
    label: string,
    value: string,
    values: string[],
    change: (value: string) => void,
  ) => (
    <label className={s.field}>
      {label}
      <Select
        ariaLabel={label}
        value={value}
        options={values.map((value) => ({
          value,
          label: t('appearance.values.' + value, { defaultValue: value }),
        }))}
        onChange={change}
      />
    </label>
  );
  const part = <K extends 'typography' | 'geometry' | 'background' | 'motion'>(
    key: K,
    value: Partial<AppearanceProfile[K]>,
  ) => setDraft(draft ? { ...draft, [key]: { ...draft[key], ...value } } : null);
  const editMotion = (patch: Partial<AppearanceMotion>) => {
    if (motion) part('motion', { ...motion, ...patch, preset: 'custom' });
  };
  const playMotion = () => {
    if (!draft || !motionSample.current) return;
    const element = motionSample.current;
    sampleAnimation.current?.cancel();
    void run(async () => {
      sampleAnimation.current = animateMessageArrival(element, parseAppearanceMotion(draft.motion));
    });
  };
  const material = (region: 'panels' | 'composer', value: AppearanceMaterial | undefined) => {
    if (!draft) return;
    const materials = { ...draft.materials };
    if (value) materials[region] = value;
    else delete materials[region];
    const updated = { ...draft };
    if (Object.keys(materials).length) updated.materials = materials;
    else delete updated.materials;
    setDraft(updated);
  };
  const pickVideo = async () => {
    setUploading(true);
    await run(async () => {
      const result = await query.manage('pick-video');
      if (result) setFailedVideo('');
      if (result) setDraft(current => current && current.id === draft?.id && current.background.type === 'video'
        ? { ...current, background: { ...current.background, image: result.image } } : current);
    });
    setUploading(false);
  };
  const upload = async (file: File) => {
    setUploading(true);
    await run(async () => {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('appearance_image_invalid'));
        reader.readAsDataURL(file);
      });
      const result = await query.manage('image', { base64: data });
      setDraft((current) =>
        current && current.id === draft?.id && current.background.type === 'image'
          ? {
              ...current,
              background: { ...current.background, type: 'image', image: result.image },
            }
          : current,
      );
    });
    setUploading(false);
  };
  if (query.isPending) return <Loader>{t('common.loading')}</Loader>;
  if (query.isError)
    return (
      <div className={s.section}>
        <p className={s.error}>{t('appearance.localReadFailed')}</p>
        <button className={a.cancelBtn} onClick={() => void query.refetch()}>
          {t('common.tryAgain')}
        </button>
        <button className={a.cancelBtn} onClick={() => void run(() => query.manage('open'))}>
          {t('appearance.openDirectory')}
        </button>
        {error && <p role="alert" className={s.error}>{error}</p>}
      </div>
    );
  const activate = (id: string | null) => void run(async () => {
    await query.change({ action: 'activate', id, revision: state.revision, keepShell: !shells && shellActive });
    previewAppearance(null);
  });
  const applyControl = (id: string | null) => selectedId === id
    ? <span className={s.active}><Icon name="check" size={15} />{t('appearance.active')}</span>
    : <button type="button" className={`${a.cancelBtn} ${s.apply}`} disabled={query.saving}
        onClick={() => activate(id)}>
        {t('appearance.apply')}
      </button>;

  const diskDrafts = (query.workspace?.drafts ?? []).filter(item =>
    (item.shell ?? Boolean(state.profiles.find(p => p.id === item.id)?.shell)) === shells);
  const importLabel = t(shells ? 'appearance.shellImport' : 'appearance.import');
  const fileIssues = [...(query.workspace?.migrationErrors ?? []), ...(query.workspace?.issues ?? [])];
  const colorChoice = (key: string, label: string, value: string, change: (color: string) => void, ariaLabel = label) => (
    <label className={compact ? s.swatch : s.color} key={key}>
      <span>{label}{compact && <small>{value.toUpperCase()}</small>}</span>
      <input type="color" aria-label={ariaLabel} value={value} onChange={event => change(event.target.value)} />
    </label>
  );
  const basicColors = (profile: AppearanceProfile, mode: ResolvedTheme) =>
    (['background', 'text', 'accent'] as const).map(key => {
      const label = t('appearance.' + (key === 'background' ? 'shellBackground' : key));
      return colorChoice(key, label, profile[mode][key],
        value => setDraft({ ...profile, [mode]: { ...profile[mode], [key]: value } }),
        t('appearance.' + mode) + ' ' + label);
    });
  const localImage = isAppearanceAssetURL(draft?.background.image);
  const missingVideo = draft?.background.type === 'video' && (!draft.background.image || failedVideo === draft.background.image);
  const video = draft?.background.type === 'video';
  const selectBackground = (type: string) => {
    setError('');
    if (draft) mediaSources.current[video ? 'video' : 'image'] = draft.background.image;
    part('background', { type: type as AppearanceProfile['background']['type'],
      image: mediaSources.current[type === 'video' ? 'video' : 'image'] });
  };
  const backgrounds = ['solid', 'gradient', 'image', ...(!shells ? ['video'] : [])];
  const background = draft && (
    <>
      {compact ? (
        <div className={s.backgroundChoice}>
          <span>{t('appearance.background')}</span>
          <SegmentedControl label={t('appearance.backgroundType')} value={draft.background.type}
            options={backgrounds.map(value => ({ value, label: t('appearance.values.' + value) }))}
            onChange={selectBackground} />
        </div>
      ) : <h4>{t('appearance.background')}</h4>}
      {!compact && options(
        t('appearance.backgroundType'),
        draft.background.type,
        backgrounds,
        selectBackground,
      )}
      {draft.background.type === 'gradient' && (
        <div className={s.gradientFields}>
          {(['color', 'color2'] as const).map(key => colorChoice(
            key, t('appearance.' + key), draft.background[key],
            value => part('background', { [key]: value }),
          ))}
          {input(
            t('appearance.angle'),
            draft.background.angle,
            (v) => part('background', { angle: Number(v) }),
            'number',
            { min: 0, max: 360 },
          )}
        </div>
      )}
      {(draft.background.type === 'image' || video) && (
        <div className={s.imageFields}>
          {video ? <>
            <span className={s.videoHint + ' ' + s.hint}>{t('appearance.videoHelp')}</span>
            <button type="button" className={a.cancelBtn + ' ' + s.uploadImage}
              disabled={uploading} onClick={() => void pickVideo()}>
              <Icon name="upload" size={15} />
              {t(uploading ? 'common.loading' : draft.background.image ? 'appearance.replaceVideo' : 'appearance.pickVideo')}
            </button>
          </> : <>
          <div className={s.imageSource}>
            {input(
              t('appearance.image'),
              localImage ? '' : draft.background.image,
              image => part('background', { image }),
              'url',
              { placeholder: localImage ? t('appearance.localImage') : 'https://…', disabled: uploading },
            )}
            {localImage && <button type="button" className={s.rowIcon} disabled={uploading}
              title={t('common.clear')} aria-label={t('common.clear') + ' · ' + t('appearance.localImage')}
              onClick={() => part('background', { image: '' })}>
              <Icon name="close" size={16} />
            </button>}
          </div>
          <input ref={backgroundFile} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              if (file.size > 8 * 1024 * 1024) setError(t('appearance.errors.appearance_image_invalid'));
              else void upload(file);
            }} />
          <button type="button" className={`${a.cancelBtn} ${s.uploadImage}`}
            disabled={uploading} onClick={() => backgroundFile.current?.click()}>
            <Icon name="upload" size={15} />
            {uploading ? t('common.loading') : t('appearance.upload')}
          </button>
          </>}
          {options(
            t('appearance.position'),
            draft.background.position,
            ['center', 'top', 'bottom'],
            (v) => part('background', { position: v as AppearanceProfile['background']['position'] }),
          )}
          <Slider
            mode="numeric" layout="stacked"
            label={t('appearance.dim')}
            min={0}
            max={0.9}
            step={0.05}
            value={draft.background.dim}
            formatValue={v => Math.round(v * 100) + '%'}
            onChange={(v) => part('background', { dim: v ?? 0 })}
          />
        </div>
      )}
      {!video && (!compact || draft.background.type !== 'solid') && (
        <p className={s.hint}>{t('appearance.backgroundHelp')}</p>
      )}
    </>
  );
  return (
    <section ref={gallery} data-shell={shells || undefined} className={editing ? `${s.section} ${s.editingSection}` : s.section}>
      {!editing && <>
      {shellActive && <div className={s.libraryInfo}>
        <span className={s.hint}>{t('appearance.shellBaseHint', {
          name: state.profiles.find(p => p.id === baseId)?.name ?? t('appearance.standard'),
        })}</span>
        {shells && <button type="button" className={a.cancelBtn} disabled={query.saving}
          onClick={() => activate(baseId)}>{t('appearance.shellDisable')}</button>}
      </div>}
      <div className={`${rows.group} ${s.galleryHeader}`}>
        <div className={s.libraryTabs}>
          {!shells && <h3>{t('appearance.title')}</h3>}
          <SegmentedControl label={t(shells ? 'settings.sections.shells' : 'appearance.title')} value={library.view}
            disabled={Boolean(draft) || library.busy}
            options={['local', 'mine', 'catalog'].map(value => ({ value, label: t('appearance.library.' + value) }))}
            onChange={value => { setError(''); library.switchView(value as ThemeView); }} />
        </div>
        {library.view === 'local' && <>
        <input ref={importFile} type="file" accept=".json,.zip,application/json,application/zip" hidden
          aria-label={importLabel}
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) void importProfile(file);
            event.target.value = '';
          }} />
        <div className={s.actions}>
          <button type="button" className={a.cancelBtn} onClick={() => importFile.current?.click()}>
            {importLabel}
          </button>
          <button
            className={a.saveBtn}
            disabled={query.saving}
            onClick={() => {
              const profile = newAppearance(crypto.randomUUID());
              profile.name = t(shells ? 'appearance.shellNewName' : 'appearance.newName');
              open(shells ? parseAppearanceProfile({ ...profile, shell: APPEARANCE_CAPABILITIES.shell.project.template }) : profile, true);
            }}
          >
            {t(shells ? 'appearance.shellCreate' : 'appearance.create')}
          </button>
        </div>
        </>}
      </div>
      <ThemeLibrary library={library} shells={shells} downloadsDisabled={downloadsDisabled} sample={profile => <AppearanceSample profile={profile} />} />
      {library.view === 'local' && <>
      {error && !draft && (
        <p role="alert" className={s.error}>
          {error}
        </p>
      )}
      {shells && !profiles.length && <p className={s.hint}>{t('appearance.shellEmpty')}</p>}
      {diskDrafts.length > 0 && <div className={s.utilities} data-theme-drafts>
        <LibrarySection title={t('appearance.localDrafts')} badge={diskDrafts.length}>
          <DraftList drafts={diskDrafts} profiles={profiles}
            onEdit={id => void run(async () => open(parseAppearanceProfile(await query.manage('read-draft', { id }))))}
            onPreview={previewDraft}
            onFiles={id => void run(() => query.manage('open', { id }))} />
        </LibrarySection>
      </div>}
      <div className={s.grid}>
        {!shells && <article className={s.card} data-active={!selectedId}>
          <ThemeCover profile={STANDARD_SAMPLE}><AppearanceSample profile={STANDARD_SAMPLE} /></ThemeCover>
          <div className={s.name}>{t('appearance.standard')}</div>
          <div className={s.actions}>{applyControl(null)}</div>
        </article>}
        {profiles.map((profile) => {
          const saved = query.workspace?.profiles.find(item => item.id === profile.id);
          const bytes = saved?.bytes;
          const version = library.updateFor(profile);
          const publication = library.publicationFor(profile);
          return <VirtualRow key={profile.id} id={profile.id} revision={profile}>
          {() => <article className={s.card} data-active={selectedId === profile.id}>
            <ThemeCover profile={profile}><AppearanceSample profile={profile} /></ThemeCover>
            <div className={s.libraryTitle}>
              <div className={s.name}>{profile.name}</div>
              {bytes !== undefined && <span className={s.projectSize}>
                {profile.background.type === 'video' && t('appearance.values.video') + ' · '}{formatSize(bytes)}
              </span>}
              {publication && <button type="button" className={s.moreButton}
                title={t('appearance.library.publishUpdate')} aria-label={t('appearance.library.publishUpdate') + ' · ' + profile.name}
                disabled={query.saving || library.busy || editing}
                onClick={() => library.confirm(publication)}><Icon name="upload" size={15} /></button>}
            </div>
            <ThemePackageNotice shell={profile.shell} downloadsDisabled={downloadsDisabled} />
            {saved && <DraftActions profile={profile} snapshot={saved.directory} disabled={query.saving || library.busy}
              onPreview={() => previewDraft(profile.id)} onApply={() => applyDraft(profile)} />}
            {version && <div className={s.libraryInfo}>
              <span className={s.hint}>{t('appearance.library.newVersion')}</span>
              <button type="button" className={a.saveBtn} disabled={library.busy || query.saving}
                onClick={() => library.pull(profile, version)}>
                {t(library.active(profile.id) ? 'appearance.library.pullActive' : 'appearance.library.pull')}
              </button>
            </div>}
            {library.transfer?.id === profile.id ? <ThemeTransferProgress {...library.transfer} /> : <div className={s.actions}>
              {applyControl(profile.id)}
              <button className={a.cancelBtn} disabled={query.saving || library.busy} onClick={() => open(profile, true)}>
                {t('appearance.edit')}
              </button>
              <ThemeActions label={t('common.actions') + ' · ' + profile.name}>{() => <>
                <button type="button" className={menuStyle.item} onClick={() => void run(async () => {
                  await query.manage('prepare', { id: profile.id });
                  await query.manage('open', { id: profile.id });
                })}>{t('appearance.openFiles')}</button>
                {saved?.hasPrevious &&
                  <button type="button" className={menuStyle.item} disabled={query.saving} onClick={() => void run(async () => {
                    await query.change({ action: 'rollback', id: profile.id, revision: state.revision });
                    previewAppearance(null);
                  })}>{t('appearance.previousVersion')}</button>}
                <button type="button" className={menuStyle.item} onClick={() => void run(() => exportProfile(profile))}>
                  {t('appearance.export')}
                </button>
                {library.linked(profile.id) && <button type="button" className={menuStyle.item}
                  disabled={library.busy || query.saving}
                  onClick={() => library.confirm({ kind: 'detach', theme: profile })}>
                  {t('appearance.library.detach')}
                </button>}
                {library.ownLink(profile) && !version && <button type="button" className={menuStyle.item}
                  disabled={library.busy || query.saving || Boolean(draft)}
                  onClick={() => library.confirm({ kind: 'update', theme: profile, link: library.ownLink(profile)! })}>
                  {t('appearance.library.update')}
                </button>}
                <button type="button" className={menuStyle.item}
                  disabled={library.busy || query.saving || Boolean(draft)}
                  onClick={() => library.confirm({ kind: 'upload', theme: profile })}>
                  {t(library.ownLink(profile) ? 'appearance.library.newCopy' : 'appearance.library.upload')}
                </button>
                <button
                  className={menuStyle.item}
                  disabled={query.saving}
                  onClick={() => duplicate(profile)}
                >
                  {t('appearance.copy')}
                </button>
                <button
                  className={menuStyle.item}
                  disabled={query.saving}
                  onClick={() =>
                    void run(async () => {
                      await query.change({
                        action: 'delete',
                        id: profile.id,
                        revision: state.revision,
                      });
                    })
                  }
                >
                  {t('common.delete')}
                </button>
              </>}</ThemeActions>
            </div>}
          </article>}
          </VirtualRow>;
        })}
      </div>
      <div className={s.utilities}>
        <div data-theme-files><LibrarySection title={t('appearance.localDirectory')} badge={fileIssues.length} warning>
        <div className={s.fileContent}>
          {query.workspace && <code className={s.localPath}>{query.workspace.directory}</code>}
          <p className={s.hint}>{t('appearance.localHelp')}</p>
          {query.workspace && !query.workspace.migrationComplete && <div className={s.actions}>
            <span className={s.hint}>{t('appearance.migrationPending')}</span>
            <button type="button" className={a.cancelBtn} onClick={() => void query.refetch()}>{t('appearance.retryMigration')}</button>
          </div>}
          <div className={s.actions}>
            <button type="button" className={a.cancelBtn} onClick={() => void run(() => query.manage('open'))}>{t('appearance.openDirectory')}</button>
            <button type="button" className={a.cancelBtn} onClick={() => void run(() => query.manage('choose-directory'))}>{t('appearance.chooseDirectory')}</button>
            {shells && <button type="button" className={a.cancelBtn} onClick={() => void run(async () => {
              const id = 'theme-' + Date.now().toString(36);
              await query.manage('prepare', { id, project: true });
              await query.manage('open', { id });
            })}>{t('appearance.createProject')}</button>}
          </div>
          {fileIssues.length > 0 && <p role="alert" className={s.error}>{t('appearance.migrationNotice')}<br />{fileIssues.join('\n')}</p>}
        </div>
        </LibrarySection></div>
      </div>
      <p className={s.hint}>{t('appearance.recoveryHint')}</p>
      </>}
      </>}
      {draft && (
        <div ref={editor} className={s.compactEditor}>
          <div className={s.heading}>
            <input className={a.fieldInput} aria-label={t('appearance.name')} placeholder={t('appearance.name')}
              value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
            {compact && <SegmentedControl label={t('appearance.light') + ' / ' + t('appearance.dark')} value={palette}
              options={[{ value: 'light', label: t('settings.app.themeLight') },
                { value: 'dark', label: t('settings.app.themeDark') }]}
              onChange={value => setPalette(value as ResolvedTheme)} />}
            <button
              className={a.cancelBtn}
              disabled={query.saving}
              onClick={() => {
                previewAppearance(null);
                setError('');
                setDraft(null);
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
          {diskDrafts.some(item => item.id === draft.id) && !draft.revision && (
            <p className={s.hint}>{t('appearance.draftHelp')}</p>
          )}
          {compact ? <>
            <ChatSample profile={draft} mode={palette} onVideoError={() => {
              setFailedVideo(draft.background.image);
              setError(t('appearance.errors.appearance_video_codec'));
            }} />
            <div className={s.swatches}>{basicColors(draft, palette)}</div>
            {background}
          </> : <>
            <ThemePackageNotice shell={draft.shell} downloadsDisabled={downloadsDisabled} />
            <p className={s.hint}>{t('appearance.shellWarning')}</p>
            {draft.shell && <LibrarySection title={t('appearance.shellCode') + ' · ' + draft.shell.language.toUpperCase()} initiallyOpen={editCode}>
              <div className={s.advanced}>
                <p className={s.hint}>{t('appearance.shellHelp')}</p>
                {options(t('appearance.shellScope'), draft.shell.scope ?? 'navigator', ['navigator', 'workspace'],
                  scope => setDraft({ ...draft, shell: { ...draft.shell!, scope: scope as 'navigator' | 'workspace' } }))}
                <AppearanceShellEditor key={draft.id} shell={draft.shell}
                  onChange={shell => setDraft({ ...draft, shell })} />
              </div>
            </LibrarySection>}
          </>}
          <EditorDetails>
          <div className={s.pairs}>
            {(compact ? [palette] : ['light', 'dark'] as const).map((mode) => (
              <div className={s.colors} key={mode}>
                <strong>{t('appearance.' + mode)}</strong>
                {!compact && basicColors(draft, mode)}
                {(['surface', 'chat'] as const).map((key) => {
                  const colors = appearanceColors(draft, mode);
                  const label = t(
                    'appearance.' + (key === 'surface' ? 'panelBackground' : 'chatSolid'),
                  );
                  const fallback =
                    key === 'surface'
                      ? colors.panel['--bg-secondary']
                      : colors.chat['--bg-secondary'];
                  return (
                    <div className={s.color} key={key}>
                      <label>
                        {label}
                        <input
                          type="color"
                          aria-label={t('appearance.' + mode) + ' ' + label}
                          value={draft[mode][key] ?? fallback}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              [mode]: { ...draft[mode], [key]: event.target.value },
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className={a.cancelBtn}
                        disabled={draft[mode][key] === undefined}
                        aria-label={
                          t('appearance.' + mode) + ' ' + label + ' ' + t('appearance.auto')
                        }
                        onClick={() => {
                          const palette = { ...draft[mode] };
                          delete palette[key];
                          setDraft({ ...draft, [mode]: palette });
                        }}
                      >
                        {t('appearance.auto')}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p className={s.hint}>{t('appearance.paletteHelp')}</p>
          <h4>{t('appearance.typography')}</h4>
          <div className={s.fields}>
            {(['uiFont', 'messageFont', 'codeFont'] as const).map((key) => (
              <label className={s.field} key={key}>
                {t('appearance.' + key)}
                <input
                  className={a.fieldInput}
                  list="appearance-fonts"
                  value={draft.typography[key]}
                  onChange={(e) => part('typography', { [key]: e.target.value })}
                />
              </label>
            ))}
            <datalist id="appearance-fonts">
              {[...new Set([...Object.keys(draft.fonts ?? {}), ...APPEARANCE_FONTS])].map((font) => (
                <option key={font} value={font} />
              ))}
            </datalist>
          </div>
          <div className={s.fields}>
            {(['uiSize', 'messageSize', 'codeSize', 'lineHeight'] as const).map((key) =>
              input(
                t('appearance.' + key),
                draft.typography[key],
                (v) => part('typography', { [key]: Number(v) }),
                'number',
                {
                  min: key === 'lineHeight' ? 1.2 : key === 'codeSize' ? 11 : 12,
                  max:
                    key === 'lineHeight' ? 2 : key === 'uiSize' ? 20 : key === 'codeSize' ? 24 : 28,
                  step: key === 'lineHeight' ? 0.1 : 1,
                },
              ),
            )}
          </div>
          <p className={s.hint}>{t('appearance.fontHelp')}</p>
          <div className={s.pairs}>
            <Slider
              mode="numeric" layout="stacked"
              label={t('appearance.radius')}
              min={0}
              max={24}
              step={1}
              value={draft.geometry.radius}
              onChange={(v) => part('geometry', { radius: v ?? 8 })}
            />
            <Slider
              mode="numeric" layout="stacked"
              label={t('appearance.density')}
              min={0.7}
              max={1.4}
              step={0.05}
              value={draft.geometry.density}
              formatValue={(v) => Math.round(v * 100) + '%'}
              onChange={(v) => part('geometry', { density: v ?? 1 })}
            />
          </div>
          <h4>{t('appearance.materialsTitle')}</h4>
          <p className={s.hint}>{t('appearance.materialsHelp')}</p>
          {draft.materials && (
            <>
              <p
                className={`${s.hint} ${s.materialReducedNotice}`}
                data-material-fallback="reduced"
                role="status"
              >
                {t('appearance.materialReducedNotice')}
              </p>
              <p className={`${s.hint} ${s.materialUnsupportedNotice}`} role="status">
                {t('appearance.materialUnsupportedNotice')}
              </p>
            </>
          )}

          <div className={s.pairs}>
            {(['panels', 'composer'] as const).map((region) => {
              const value = draft.materials?.[region];
              const change = (patch: Partial<AppearanceMaterial>) =>
                material(region, { ...(value ?? DEFAULT_MATERIAL), ...patch });
              return (
                <div className={s.colors} key={region}>
                  <div className={s.heading}>
                    <strong>{t('appearance.materialRegions.' + region)}</strong>
                    <button
                      type="button"
                      className={a.cancelBtn}
                      aria-label={
                        t('appearance.materialRegions.' + region) + ' ' + t('appearance.auto')
                      }
                      disabled={!value}
                      onClick={() => material(region, undefined)}
                    >
                      {t('appearance.auto')}
                    </button>
                  </div>
                  <button
                    type="button"
                    className={a.cancelBtn}
                    disabled={!!value}
                    onClick={() =>
                      material(region, {
                        ...DEFAULT_MATERIAL,
                        opacity: 0.8,
                        blur: 16,
                        shadow: 'soft',
                      })
                    }
                  >
                    {value ? t('appearance.materialCustom') : t('appearance.materialEnable')}
                  </button>
                  {value && (
                    <>
                      {(['light', 'dark'] as const).some((mode) => {
                        const colors = appearanceColors(draft, mode);
                        const fill =
                          region === 'panels'
                            ? (draft[mode].surface ?? colors.panel['--bg-secondary'])
                            : (draft[mode].surface ?? colors.panel['--bg-input']);
                        return materialColors(draft[mode], value, fill).contrastRisk;
                      }) && (
                        <p className={s.hint} role="status">
                          {t('appearance.materialContrastHint')}
                        </p>
                      )}
                      <Slider
                        mode="numeric" layout="stacked"
                        label={t('appearance.materialOpacity')}
                        min={0.55}
                        max={1}
                        step={0.05}
                        value={value.opacity}
                        formatValue={(v) => Math.round(v * 100) + '%'}
                        onChange={(v) => change({ opacity: v ?? 1 })}
                      />
                      <Slider
                        mode="numeric" layout="stacked"
                        label={t('appearance.materialBlur')}
                        min={0}
                        max={32}
                        step={1}
                        value={value.blur}
                        formatValue={(v) => v + ' px'}
                        onChange={(v) => change({ blur: v ?? 0 })}
                      />
                      {options(
                        t('appearance.materialShadow'),
                        value.shadow,
                        ['none', 'soft', 'medium', 'strong'],
                        (v) => change({ shadow: v as AppearanceMaterial['shadow'] }),
                      )}
                      {options(
                        t('appearance.materialBorder'),
                        value.border,
                        ['none', 'subtle', 'defined'],
                        (v) => change({ border: v as AppearanceMaterial['border'] }),
                      )}
                      <Slider
                        mode="numeric" layout="stacked"
                        label={t('appearance.materialRadius')}
                        min={0}
                        max={24}
                        step={1}
                        value={value.radius ?? draft.geometry.radius}
                        onChange={(v) => change({ radius: v ?? draft.geometry.radius })}
                      />
                      <button
                        type="button"
                        className={a.cancelBtn}
                        disabled={value.radius === undefined}
                        onClick={() => {
                          const next = { ...value };
                          delete next.radius;
                          material(region, next);
                        }}
                      >
                        {t('appearance.materialRadiusAuto')}
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {!compact && background}
          <h4>{t('appearance.motion')}</h4>
          {motion && (
            <>
              <div className={s.fields}>
                {options(
                  t('appearance.motionPreset'),
                  motionPreset,
                  motionPreset === 'custom' ? [...motionPresets, 'custom'] : [...motionPresets],
                  (value) => {
                    if (value !== 'custom')
                      part('motion', APPEARANCE_MOTION_PRESETS[value as MotionPreset]);
                  },
                )}
                {motion.preset !== 'none' && options(
                  t('appearance.easing'),
                  motion.easing,
                  ['ease-out', 'ease-in-out', 'linear'],
                  (value) => editMotion({ easing: value as AppearanceMotion['easing'] }),
                )}
              </div>
              {motion.preset !== 'none' && (
                <div className={s.fields}>
                  {input(
                    t('appearance.duration'),
                    motion.duration,
                    (v) => editMotion({ duration: Number(v) }),
                    'number',
                    { min: 0, max: 800, step: 1 },
                  )}
                  {input(
                    t('appearance.distance'),
                    motion.distance,
                    (v) => editMotion({ distance: Number(v) }),
                    'number',
                    { min: 0, max: 40, step: 'any' },
                  )}
                  {input(
                    t('appearance.scale'),
                    motion.scale,
                    (v) => editMotion({ scale: Number(v) }),
                    'number',
                    { min: 0.9, max: 1, step: 0.01 },
                  )}
                </div>
              )}
              <div className={s.motionPreview}>
                <div ref={motionSample} data-motion-sample className={s.motionMessage}>
                  <strong>Vega</strong>
                  <p>{t('appearance.motionExample')}</p>
                </div>
                <button
                  type="button"
                  className={a.cancelBtn}
                  onClick={playMotion}
                  disabled={motion.preset === 'none' || motion.duration === 0}
                >
                  {t('appearance.motionPlay')}
                </button>
              </div>
            </>
          )}
          <p className={s.hint}>{t('appearance.motionHelp')}</p>
          </EditorDetails>
          <div className={`${s.actions} ${s.editorActions}`}>
            {error && <p role="alert" className={s.error}>{error}</p>}
            <button
              className={a.cancelBtn}
              disabled={missingVideo || uploading || query.saving}
              onClick={() =>
                void run(async () => {
                  const profile = parseAppearanceProfile(draft);
                  await validateShell(profile);
                  previewAppearance(profile);
                  const instance = getAppearancePreview();
                  await query.saveDraft(profile);
                  if (currentDraft.current === draft && getAppearancePreview() === instance) {
                    previewAppearance(profile, profile.id);
                    if (profile.shell) onShellPreview?.(profile);
                  }
                })
              }
            >
              {t('appearance.preview')}
            </button>
            {selectedId !== draft.id && (
              <button
                className={a.cancelBtn}
                disabled={missingVideo || uploading || query.saving}
                onClick={() => void save(false)}
              >
                {t('appearance.save')}
              </button>
            )}
            <button
              className={a.saveBtn}
              disabled={missingVideo || uploading || query.saving}
              onClick={() => void save(true)}
            >
              {t('appearance.saveApply')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
