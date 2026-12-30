import React, { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { parseVisibility, type DesktopVisibility } from '../../main/desktop-visibility';
import { getDesktopVisibility, saveAppLocalSetting, subscribeAppSettings } from '../lib/app-settings';
import { Select } from './Select';
import rows from './RestrictionsSettings.module.scss';
import layout from './AppSettings.module.scss';

export function DesktopVisibilitySettings() {
  const { t } = useTranslation();
  const label = (key: string) => t('settings.app.effectsPolicy.' + key);
  const policy = parseVisibility(useSyncExternalStore(subscribeAppSettings, getDesktopVisibility));
  const [apps, setApps] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const options = (keys: string[]) => keys.map(value => ({ value, label: label(value) }));
  function save(next: DesktopVisibility) {
    try { saveAppLocalSetting('desktopVisibility', JSON.stringify(next)); }
    catch { toast.error(t('settings.toasts.saveSettingFailed')); }
  }
  function add(app: string) {
    const current = parseVisibility(getDesktopVisibility());
    if (current.rules.some(item => item.app.toLowerCase() === app.toLowerCase())) return toast.info(label('duplicate'));
    save({ ...current, rules: [...current.rules, { app, hide: true }] });
    setApps(undefined);
  }
  async function pick(browse: boolean) {
    setBusy(true);
    try {
      const names = await window.electronAPI.effectApplications(browse);
      if (browse) { if (names[0]) add(names[0]); }
      else setApps(names);
    } catch { toast.error(label('failed')); }
    finally { setBusy(false); }
  }
  const available = apps?.filter(name => !policy.rules.some(item => item.app.toLowerCase() === name.toLowerCase()));
  return <section className={rows.group}>
    <h3>{label('title')}</h3>
    <div className={layout.effectsPolicy}>
      <span className={rows.label}>{label('mode')}</span>
      <Select ariaLabel={label('mode')} value={policy.mode} options={options(['games', 'fullscreen', 'never'])}
        onChange={mode => save({ ...policy, mode: mode as DesktopVisibility['mode'] })} />
      <p className={layout.hint}>{label('help')}</p>
      <strong className={rows.label}>{label('exceptions')}</strong>
      <p className={layout.hint}>{label('scope')}</p>
      {policy.rules.map(({ app, hide }) => <div key={app} className={layout.effectsRule}>
        <span className={rows.label}>{app}</span>
        <Select ariaLabel={app} value={hide ? 'hide' : 'show'} options={options(['hide', 'show'])}
          onChange={value => save({ ...policy, rules: policy.rules.map(r => r.app === app ? { app, hide: value === 'hide' } : r) })} />
        <button type="button" className={rows.details} aria-label={label('remove') + ' ' + app}
          onClick={() => save({ ...policy, rules: policy.rules.filter(r => r.app !== app) })}>{label('remove')}</button>
      </div>)}
      <div className={layout.effectsActions}>
        <button type="button" className={rows.details} disabled={busy}
          onClick={() => apps ? setApps(undefined) : void pick(false)}>{apps ? t('common.cancel') : label('running')}</button>
        <button type="button" className={rows.details} disabled={busy} onClick={() => void pick(true)}>{label('browse')}</button>
      </div>
      {available && (available.length ? <Select searchable value="" ariaLabel={label('pick')} placeholder={label('pick')}
        options={available.map(value => ({ value, label: value }))} onChange={add} /> : <p className={layout.hint}>{label('empty')}</p>)}
    </div>
  </section>;
}
