import { usesWallpaper } from '../../main/wallpaper-selection';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { useWidgets } from '../lib/widgets';
import { WidgetImage } from './WidgetImage';
import { starterCover } from '../assets/starter-widgets/covers';
import { widgetEffectProfile } from '../../main/widget-effects';
import { useAppearance } from '../lib/appearance-service';
import { useDesktopWallpaperSources } from '../lib/useDesktopWallpaperSources';
import {
  permissionIdentity, permissionState, setPermission, subscribePermissions, themeCodeVersion, wallpaperPermissionId,
  themePermissions, type ThemePermission,
} from '../lib/theme-permissions';
import { Loader } from './Loader';
import { useInView } from 'framer-motion';
import { AnimatedDetails } from './AnimatedDisclosure';
import { SegmentedControl } from './SegmentedControl';
import { SavedCover } from './ThemeCover';
import s from './ThemePermissions.module.scss';
import panel from './SettingsModal.module.scss';
import rows from './RestrictionsSettings.module.scss';
import switches from './MemoryPopover.module.scss';
import styles from './AppearancePanel.module.scss';

function PermissionRow({ identity, kind, wallpaper }: {
  identity: ReturnType<typeof permissionIdentity>;
  kind: ThemePermission;
  wallpaper?: 'mixed' | 'standalone';
}) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(subscribePermissions, () => permissionState(identity, kind));
  const checked = state !== 'off';
  const label = t(wallpaper ? 'settings.sections.wallpapers' : 'themePermissions.' + kind);
  return <div className={rows.row}>
    <div className={rows.text}>
      <span className={rows.label}>{label}</span>
      {state === 'session' && <span className={rows.inherited}>{t('themePermissions.session')}</span>}
      <p>{t(wallpaper === 'mixed' ? 'settings.extensions.mixedWallpaperAccess'
        : wallpaper ? 'settings.extensions.wallpaperAccess' : 'themePermissions.' + kind + 'Help')}</p>
    </div>
    <button type="button" role="switch" aria-label={label} aria-checked={checked}
      className={`${switches.toggle} ${checked ? switches.toggleActive : ''}`}
      onClick={() => {
        try { setPermission(identity, kind, !checked); }
        catch { toast.error(t('settings.toasts.saveSettingFailed')); }
      }}><span /></button>
  </div>;
}

type AccessRow = Parameters<typeof PermissionRow>[0];

function Granted({ items }: { items: AccessRow[] }) {
  const { t } = useTranslation();
  const states = useSyncExternalStore(subscribePermissions,
    () => items.map(item => permissionState(item.identity, item.kind)).join(',')).split(',');
  const grants = items.filter((_, i) => states[i] !== 'off');
  if (!grants.length) return <span className={s.empty}>{t('themePermissions.none')}</span>;
  return <span className={s.grants}>{grants.map(item =>
    <span key={item.wallpaper || item.kind}>{t(item.wallpaper ? 'settings.sections.wallpapers' : 'themePermissions.short.' + item.kind)}</span>
  )}</span>;
}

function PermissionCard({ profile, scope, hasWallpaper, badge, cover }: {
  profile: AppearanceProfile; scope: string; hasWallpaper: boolean; badge?: string; cover?: string;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const nearby = useInView(ref, { once: true, margin: '240px' });
  const [code, setCode] = useState<{ profile: AppearanceProfile; version?: string }>();
  useEffect(() => {
    if (!nearby) return;
    let live = true;
    themeCodeVersion(profile).then(version => { if (live) setCode({ profile, version }); },
      () => { if (live) setCode({ profile }); });
    return () => { live = false; };
  }, [profile, nearby]);
  const version = code?.profile === profile && code.version;
  const items: AccessRow[] = [];
  if (version) {
    const identity = permissionIdentity(scope, profile.id, version);
    if (!profile.wallpaper) for (const kind of themePermissions) items.push({ identity, kind });
    if (hasWallpaper) items.push({ identity: permissionIdentity(scope, wallpaperPermissionId(profile), version),
      kind: 'desktop', wallpaper: profile.wallpaper ? 'standalone' : 'mixed' });
  }
  const hue = Array.from(profile.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0);
  const initials = profile.name.match(/[\p{L}\p{N}]+/gu)?.slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase() || Array.from(profile.name)[0];
  const fallback = <span className={s.initials} style={{ background: 'linear-gradient(130deg,hsl(' + hue + ' 48% 35%),hsl(' + (hue + 42) + ' 50% 21%))' }}>{initials}</span>;
  return <div ref={ref}>
    <AnimatedDetails lazy className={s.card} summary={<>
      <span className={s.cover} aria-hidden="true">{cover ? <WidgetImage src={cover}>{fallback}</WidgetImage> : nearby && !profile.shell
        ? <SavedCover profile={profile}>{fallback}</SavedCover> : fallback}</span>
      <span className={s.info}>
        <span className={s.title}><span>{profile.name}</span>{badge && <small>{badge}</small>}</span>
        {version ? <Granted items={items} /> : code?.profile === profile
          ? <span role="alert" className={styles.error}>{t('appearance.localReadFailed')}</span> : null}
      </span>
    </>}>
      <div className={s.controls}>{items.map(item => <PermissionRow key={item.wallpaper || item.kind} {...item} />)}</div>
    </AnimatedDetails>
  </div>;
}

export function ThemePermissions({ scope }: { scope: string }) {
  const { t } = useTranslation();
  const query = useAppearance();
  const { data: mixed = [] } = useDesktopWallpaperSources(query);
  const themes = query.data?.profiles.filter(p => !p.shell && p.effectSource) ?? [];
  const widgets = useWidgets(false);
  const groups = [
    ['themes', themes.filter(p => !p.wallpaper)],
    ['widgets', (widgets.data?.profiles ?? []).flatMap(p => widgetEffectProfile(p) ?? [])],
    ['wallpapers', themes.filter(p => p.wallpaper)],
  ] as const;
  const scroller = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState('');
  const available = groups.filter(([, profiles]) => profiles.length);
  const current = available.find(([key]) => key === tab) ?? available[0];
  const activeTheme = (profile: AppearanceProfile) => !query.shellActive && profile.id === query.baseId;
  const selected = (profile: AppearanceProfile) => profile.shell
    ? !!widgets.data?.instances.some(i => 'widget:' + i.projectId === profile.id)
    : activeTheme(profile) || usesWallpaper(query.workspace, profile.id);
  return <div ref={scroller} className={panel.panel}>
    <div className={panel.panelTitle}>{t('settings.sections.themePermissions')}</div>
    <p className={rows.intro}>{t('themePermissions.help')}</p>
    {query.isPending ? <Loader>{t('common.loading')}</Loader>
      : query.isError ? <div role="alert" className={rows.error}>
        <p>{t('appearance.localReadFailed')}</p>
        <button className={panel.cancelBtn} onClick={() => void query.refetch()}>{t('common.tryAgain')}</button>
      </div>
      : !current ? <p className={styles.hint}>{t('themePermissions.empty')}</p>
      : <div className={s.list}>
        <SegmentedControl label={t('settings.sections.themePermissions')} value={current[0]} onChange={value => {
            setTab(value);
            scroller.current?.scrollTo({ top: 0 });
          }}
          options={available.map(([value, profiles]) => ({ value, label: t('settings.sections.' + value) + ' · ' + profiles.length }))} />
        {current[1].sort((a, b) => Number(selected(b)) - Number(selected(a))).map(profile =>
          <PermissionCard key={profile.id} profile={profile} scope={profile.shell ? widgets.scope : scope}
            cover={profile.shell ? starterCover(widgets.data?.projects.find(p => 'widget:' + p.id === profile.id)) : undefined}
            hasWallpaper={!!profile.wallpaper || mixed.includes(profile.id)}
            badge={activeTheme(profile) ? t('themePermissions.active') : selected(profile)
              ? t(profile.shell ? 'themePermissions.activeWidget' : profile.wallpaper ? 'settings.extensions.activeWallpaper' : 'settings.sections.wallpapers') : undefined} />)}
      </div>}
  </div>;
}
