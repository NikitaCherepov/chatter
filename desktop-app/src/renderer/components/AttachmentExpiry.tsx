import { useTranslation } from 'react-i18next';
import { Select } from './Select';

type Props = { days: number; onChange: (days: number) => void; disabled?: boolean; compact?: boolean };

export function AttachmentExpiry({ days, onChange, disabled, compact }: Props) {
  const { t } = useTranslation();
  return <Select
    ariaLabel={t('attach.expiry')}
    value={String(days)}
    onChange={value => onChange(Number(value))}
    disabled={disabled}
    compact={compact}
    floating
    options={[0, 1, 7, 30].map(day => ({
      value: String(day),
      label: day ? t('attach.days', { count: day }) : t('attach.forever'),
    }))}
  />;
}
