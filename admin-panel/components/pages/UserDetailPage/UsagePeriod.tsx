import { useTranslation } from 'react-i18next';
import { Input } from '../../ui/Input/Input';
import styles from './UserDetailPage.module.css';

export type UsageSelection = { mode: 'today' | 'yesterday' | 'dates'; from: string; to: string };
export type UsagePeriodProps = { selection?: UsageSelection; onSelect: (value?: UsageSelection) => void };

function localDate(daysAgo = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

export function UsagePeriod({ selection, onSelect, disabled }: UsagePeriodProps & { disabled: boolean }) {
  const { t } = useTranslation();
  const mode = selection?.mode ?? 'week';
  const today = localDate();
  function select(next: typeof mode) {
    if (next === 'week') return onSelect();
    const date = next === 'yesterday' ? localDate(1) : next === 'dates' && selection ? selection.from : today;
    onSelect({ mode: next, from: date, to: date });
  }

  return (
    <div className={styles.usagePeriod}>
      <div className={styles.usagePeriod__choices} role="group" aria-label={t('users.detail.modelUsage.title')}>
        {(['week', 'today', 'yesterday', 'dates'] as const).map(key => (
          <button key={key} type="button" disabled={disabled} aria-pressed={key === mode}
            onClick={() => (key !== 'dates' || key !== mode) && select(key)}>
            {t('users.detail.modelUsage.' + key)}
          </button>
        ))}
      </div>
      {selection?.mode === 'dates' && (
        <div className={styles.usagePeriod__dates}>
          <label>{t('users.detail.modelUsage.from')}
            <Input type="date" name="from" value={selection.from} max={today} min="1000-01-01" required
              onChange={({ currentTarget: input }) => {
                if (!input.validity.valid) return;
                const from = input.value;
                const to = selection.from === selection.to || from > selection.to ? from : selection.to;
                onSelect({ mode: 'dates', from, to });
              }} />
          </label>
          <label>{t('users.detail.modelUsage.to')}
            <Input type="date" name="to" value={selection.to} min={selection.from} max={today} required
              onChange={({ currentTarget: input }) => {
                if (input.validity.valid) onSelect({ ...selection, to: input.value });
              }} />
          </label>
        </div>
      )}
    </div>
  );
}
