import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { useWidgets } from '../lib/widgets';
import { widgetEffectProfile } from '../../main/widget-effects';
import { useAppearance } from '../lib/appearance-service';
import {
  permissionIdentity, permissionState, setPermission, subscribePermissions, themeCodeVersion,
  themePermissions, type ThemePermission,
} from '../lib/theme-permissions';
import { Loader } from './Loader';
import { LibrarySection } from './LibrarySection';
import panel from './SettingsModal.module.scss';
import rows from './RestrictionsSettings.module.scss';
import switches from './MemoryPopover.module.scss';
import styles from './AppearancePanel.module.scss';

function PermissionRow({ identity, kind }: { identity: ReturnType<typeof permissionIdentity>; kind: ThemePermission }) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(subscribePermissions, () => permissionState(identity, kind));
  const checked = state !== 'off';
  const label = t('themePermissions.' + kind);
  return <div className={rows.row}>
    <div className={rows.text}>
      <span className={rows.label}>{label}</span>
      {state === 'session' && <span className={rows.inherited}>{t('themePermissions.session')}</span>}
      <p>{t('themePermissions.' + kind + 'Help')}</p>
    </div>
    <button type="button" role="switch" aria-label={label} aria-checked={checked}
      className={`${switches.toggle} ${checked ? switches.toggleActive : ''}`}
      onClick={() => {
        try { setPermission(identity, kind, !checked); }
        catch { toast.error(t('settings.toasts.saveSettingFailed')); }
      }}><span /></button>
  </div>;
}

function Permissions({ profile, scope }: { profile: AppearanceProfile; scope: string }) {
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
    {themePermissions.map(kind => <PermissionRow key={kind} identity={identity} kind={kind} />)}
  </div>;
}

export function ThemePermissions({ scope }: { scope: string }) {
  const { t } = useTranslation();
  const query = useAppearance();
  const themes = query.data?.profiles.filter(p => !p.shell && p.effectSource) ?? [];
  const widgets = useWidgets(false);
  for (const project of widgets.data?.profiles ?? []) {
    const effect = widgetEffectProfile(project);
    if (effect) themes.push(effect);
  }
  const selected = query.shellActive ? null : query.baseId;
  return <div className={panel.panel}>
    <div className={panel.panelTitle}>{t('settings.sections.themePermissions')}</div>
    <p className={rows.intro}>{t('themePermissions.help')}</p>
    {query.isPending ? <Loader>{t('common.loading')}</Loader>
      : query.isError ? <div role="alert" className={rows.error}>
        <p>{t('appearance.localReadFailed')}</p>
        <button className={panel.cancelBtn} onClick={() => void query.refetch()}>{t('common.tryAgain')}</button>
      </div>
      : !themes.length ? <p className={styles.hint}>{t('themePermissions.empty')}</p>
      : <div className={styles.compactEditor}>
        {themes.sort((a, b) => Number(b.id === selected) - Number(a.id === selected)).map(profile =>
          <LibrarySection key={profile.id} title={profile.shell ? t('themePermissions.widget', { name: profile.name }) : profile.name} initiallyOpen={profile.id === selected}
            badge={profile.id === selected ? t('themePermissions.active') : undefined}>
            <Permissions scope={profile.shell ? widgets.scope : scope} profile={profile} />
          </LibrarySection>)}
      </div>}
  </div>;
}
