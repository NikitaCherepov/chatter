import { usesWallpaper } from '../../main/wallpaper-selection';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { useWidgets } from '../lib/widgets';
import { widgetEffectProfile } from '../../main/widget-effects';
import { useAppearance } from '../lib/appearance-service';
import { useDesktopWallpaperSources } from '../lib/useDesktopWallpaperSources';
import {
  permissionIdentity, permissionState, setPermission, subscribePermissions, themeCodeVersion, wallpaperPermissionId,
  themePermissions, type ThemePermission,
} from '../lib/theme-permissions';
import { Loader } from './Loader';
import { LibrarySection } from './LibrarySection';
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

function Permissions({ profile, scope, hasWallpaper }: { profile: AppearanceProfile; scope: string; hasWallpaper: boolean }) {
  const { t } = useTranslation();
  const [code, setCode] = useState<{ profile: AppearanceProfile; version?: string }>();
  useEffect(() => {
    let live = true;
    themeCodeVersion(profile).then(version => { if (live) setCode({ profile, version }); },
      () => { if (live) setCode({ profile }); });
    return () => { live = false; };
  }, [profile]);
  if (code?.profile !== profile) return <Loader>{t('common.loading')}</Loader>;
  if (!code.version) return <p role="alert" className={styles.error}>{t('appearance.localReadFailed')}</p>;
  const identity = permissionIdentity(scope, profile.id, code.version);
  return <div className={styles.fileContent}>
    {!profile.wallpaper && themePermissions.map(kind =>
      <PermissionRow key={kind} identity={identity} kind={kind} />)}
    {hasWallpaper && <PermissionRow identity={permissionIdentity(scope, wallpaperPermissionId(profile), code.version)}
      kind="desktop" wallpaper={profile.wallpaper ? 'standalone' : 'mixed'} />}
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
  const activeTheme = (profile: AppearanceProfile) => !query.shellActive && profile.id === query.baseId;
  const selected = (profile: AppearanceProfile) => profile.shell
    ? !!widgets.data?.instances.some(i => 'widget:' + i.projectId === profile.id)
    : activeTheme(profile) || usesWallpaper(query.workspace, profile.id);
  return <div className={panel.panel}>
    <div className={panel.panelTitle}>{t('settings.sections.themePermissions')}</div>
    <p className={rows.intro}>{t('themePermissions.help')}</p>
    {query.isPending ? <Loader>{t('common.loading')}</Loader>
      : query.isError ? <div role="alert" className={rows.error}>
        <p>{t('appearance.localReadFailed')}</p>
        <button className={panel.cancelBtn} onClick={() => void query.refetch()}>{t('common.tryAgain')}</button>
      </div>
      : !groups.some(([, profiles]) => profiles.length) ? <p className={styles.hint}>{t('themePermissions.empty')}</p>
      : <div className={styles.compactEditor}>
        {groups.map(([group, profiles]) => profiles.length > 0 && <section key={group}>
          <h3 className={rows.label}>{t('settings.sections.' + group)} · {profiles.length}</h3>
          {profiles.sort((a, b) => Number(selected(b)) - Number(selected(a))).map(profile =>
          <LibrarySection key={profile.id} title={profile.name} initiallyOpen={!profile.shell && selected(profile)}
            badge={activeTheme(profile) ? t('themePermissions.active') : selected(profile)
              ? t(profile.shell ? 'themePermissions.activeWidget' : profile.wallpaper ? 'settings.extensions.activeWallpaper' : 'settings.sections.wallpapers') : undefined}>
            <Permissions scope={profile.shell ? widgets.scope : scope} profile={profile}
              hasWallpaper={!!profile.wallpaper || mixed.includes(profile.id)} />
          </LibrarySection>)}
        </section>)}
      </div>}
  </div>;
}
