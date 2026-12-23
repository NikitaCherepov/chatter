import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '../../ui/Input/Input';
import styles from './StoragePage.module.css';

export const MiB = 1024 ** 2;

export function useSizeLabel() {
  const { t, i18n } = useTranslation();
  return (bytes: number, exact = false) => {
    const unit =
      bytes >= MiB * 1024 && (!exact || bytes % (MiB * 256) === 0)
        ? 3
        : bytes >= MiB || !bytes
          ? 2
          : bytes >= 1024
            ? 1
            : 0;
    const value = bytes / 1024 ** unit;
    return (
      value.toLocaleString(i18n.language, { maximumFractionDigits: unit === 3 ? 2 : 1 }) +
      ' ' +
      t('storage.' + ['b', 'kb', 'mb', 'gb'][unit])
    );
  };
}
export function SizeChoice({
  label,
  value,
  onChange,
  scale,
  used,
  min = 1,
  max = 1048576,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (mib: number) => void;
  scale?: number;
  used?: number;
  min?: number;
  max?: number;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const format = useSizeLabel();
  const [editing, setEditing] = useState(false);
  const [unit, setUnit] = useState(1);
  // Scale from the saved limit and disk snapshot, never the moving thumb.
  const ceiling = Math.min(max, Math.max(min + 1, Math.floor(scale ?? max)));
  const step =
    ceiling <= 25 ? 1 : ceiling <= 1024 ? 10 : ceiling <= 4096 ? 50 : ceiling <= 32768 ? 256 : 1024;
  const ticks = Math.ceil(ceiling / step);
  const selected = Number.isFinite(value) ? Math.max(value, 0) : 0;
  const current = Math.min(
    ticks,
    Math.max(step === 1 ? min : 0, selected >= ceiling ? ticks : Math.round(selected / step)),
  );
  const full = used !== undefined && used >= selected * MiB;
  const taken = Math.min(100, ((used ?? 0) / MiB / ceiling) * 100);
  const fill = Math.max(0, Math.min(100, (selected / ceiling) * 100));
  const track = `linear-gradient(to right,#119388 0 ${Math.min(taken, fill)}%,var(--accent-focus) 0 ${fill}%,var(--color-error) 0 ${taken}%,var(--bg-input) 0)`;
  const invalid = !Number.isInteger(value) || value < min || value > max;
  return (
    <div className={styles.storage__choice}>
      <div className={styles.storage__heading}>
        <strong>{label}</strong>
        <button
          type="button"
          className={styles.storage__value}
          disabled={disabled}
          aria-expanded={editing}
          aria-label={label + ' · ' + format(selected * MiB, true)}
          onClick={() => {
            setUnit(selected >= 1024 && selected % 256 === 0 ? 1024 : 1);
            setEditing(!editing);
          }}
        >
          {format(selected * MiB)} <span aria-hidden="true">✎</span>
        </button>
      </div>
      <div className={styles.storage__track}>
        <div style={{ background: track }} />
        <input
          type="range"
          min={step === 1 ? min : 0}
          max={ticks}
          step={1}
          value={current}
          aria-label={label}
          aria-valuetext={format(selected * MiB, true)}
          disabled={disabled}
          onChange={(event) => onChange(Math.max(min, Math.min(ceiling, event.target.valueAsNumber * step)))}
        />
      </div>

      <div className={styles.storage__line}>
        <span>
          {used === undefined ? (
            format(min * MiB)
          ) : (
            <>
              <i />
              {t('storage.consumed', { size: format(used) })}
            </>
          )}
        </span>
        {used !== undefined && !full && (
          <span>
            <i style={{ background: 'var(--accent-focus)' }} />
            {t('storage.remainingQuota', { size: format(selected * MiB - used) })}
          </span>
        )}
        <span>{format(ceiling * MiB)}</span>
      </div>
      {(editing || invalid) && (
        <div className={styles.storage__amount}>
          <Input
            aria-label={label}
            type="number"
            autoFocus
            required
            disabled={disabled}
            min={min / unit}
            max={max / unit}
            step={1 / unit}
            value={Number.isFinite(value) ? value / unit : ''}
            onChange={(e) => onChange(e.target.valueAsNumber * unit)}
          />
          {max >= 1024 ? (
            <div className={styles.storage__options}>
              {[1, 1024].map((n) => (
                <button
                  type="button"
                  key={n}
                  disabled={disabled}
                  aria-pressed={unit === n}
                  onClick={() => setUnit(n)}
                >
                  {t(n === 1 ? 'storage.mb' : 'storage.gb')}
                </button>
              ))}
            </div>
          ) : (
            t('storage.mb')
          )}
        </div>
      )}
      {full && <p className={styles.storage__warning}>{t('storage.limitReached')}</p>}
    </div>
  );
}
