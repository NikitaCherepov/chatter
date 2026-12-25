import { useMemo, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, type SelectOption } from './Select';
import a from './AccountSettings.module.scss';
import s from './SettingsModal.module.scss';
import settingsRows from './RestrictionsSettings.module.scss';
import switchStyles from './MemoryPopover.module.scss';

const COMMON_TIMEZONE_OFFSETS = [
  -12, -11, -10, -9.5, -9, -8, -7, -6, -5, -4, -3.5, -3, -2, -1,
  0, 1, 2, 3, 3.5, 4, 4.5, 5, 5.5, 5.75, 6, 6.5, 7, 8, 8.75,
  9, 9.5, 10, 10.5, 11, 12, 12.75, 13, 13.75, 14,
];

const formatTimezoneOffset = (offset: number) => {
  const sign = offset >= 0 ? '+' : '-';
  const absolute = Math.abs(offset);
  const hours = Math.floor(absolute);
  const minutes = Math.round((absolute - hours) * 60);
  return `UTC${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
};

type Field = { value: string; saving?: boolean; onChange: (value: string) => void; onSave: () => void };
type Props = {
  name: Field & { saved?: string | null };
  timezone: Field & { detected?: number; confirmed: boolean };
  messageTime: { checked: boolean; saving?: boolean; loading?: boolean; onToggle: () => void };
};

export function AccountPreferences({ name, timezone, messageTime }: Props) {
  const { t } = useTranslation();
  const detectedTimezoneOffset = timezone.detected;
  const timezoneOptions = useMemo<SelectOption[]>(() => {
    const offsets = detectedTimezoneOffset === undefined || COMMON_TIMEZONE_OFFSETS.includes(detectedTimezoneOffset)
      ? COMMON_TIMEZONE_OFFSETS
      : [...COMMON_TIMEZONE_OFFSETS, detectedTimezoneOffset].sort((a, b) => a - b);
    return offsets.map(offset => ({
      value: String(offset),
      label: formatTimezoneOffset(offset),
      hint: offset === detectedTimezoneOffset ? t('settings.account.timezoneDevice') : undefined,
    }));
  }, [detectedTimezoneOffset, t]);
  const handleNameKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      name.onSave();
    }
  };

  return <>
    <section className={a.accountFields}>
      <label className={s.fieldLabel} htmlFor="account-display-name">{t('settings.account.personas.accountName')}</label>
      <input id="account-display-name" className={s.fieldInput} type="text" value={name.value} onChange={event => name.onChange(event.target.value)} onKeyDown={handleNameKeyDown} placeholder={t('settings.account.namePlaceholder')} disabled={name.saving} />
      <span className={a.help}>{t('settings.account.redesign.accountNameHelp')}</span>
      <button className={s.saveBtn} onClick={name.onSave} disabled={name.saving || !name.value.trim() || name.value.trim() === name.saved}>{name.saving ? t('common.saving') : t('common.save')}</button>
    </section>
    <section className={a.preferences}>
      <div className={s.fieldGroup}>
        <label className={s.fieldLabel}>{t('settings.account.timezone')}</label>
        <span className={a.help}>{t('settings.account.timezoneHelp')}{!timezone.confirmed ? ` ${t('settings.account.timezoneNotConfigured')}` : ''}</span>
        <Select ariaLabel={t('settings.account.timezone')} options={timezoneOptions} value={timezone.value} onChange={timezone.onChange} searchable maxVisibleItems={7} />
        <button className={s.saveBtn} onClick={timezone.onSave} disabled={timezone.saving || messageTime.saving || !timezone.value}>{timezone.saving ? t('common.saving') : t('common.save')}</button>
      </div>
      <div className={settingsRows.row}>
        <div className={settingsRows.text}>
          <span id="account-messageTime" className={settingsRows.label}>{t('settings.account.messageTime')}</span>
          <p id="account-messageTime-help">{t('settings.account.messageTimeHelp')}{!timezone.confirmed && ` ${t('settings.account.messageTimeNeedsTimezone')}`}</p>
        </div>
        <button type="button" role="switch" aria-labelledby="account-messageTime" aria-describedby="account-messageTime-help"
          aria-checked={messageTime.checked}
          className={`${switchStyles.toggle} ${messageTime.checked ? switchStyles.toggleActive : ''}`}
          disabled={messageTime.saving || timezone.saving || !timezone.confirmed || messageTime.loading}
          onClick={messageTime.onToggle}><span /></button>
      </div>
    </section>
  </>;
}
