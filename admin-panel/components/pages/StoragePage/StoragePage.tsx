'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePanelDirty } from '../../../lib/hooks/usePanelDirty';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api';
import { Card } from '../../ui/Card/Card';
import { SizeChoice, MiB, useSizeLabel } from './SizeChoice';
import { Select } from '../../ui/Select/Select';
import grid from '../../ui/PageGrid/PageGrid.module.css';
import styles from './StoragePage.module.css';

type Config = { poolMiB: number; reserveMiB: number; fileMiB: number; analysisMiB: number };
type User = {
  id: number;
  name: string;
  plan: string;
  usedBytes: number;
  limitMiB: number;
  overrideMiB: number | null;
};
type Snapshot = {
  config: Config;
  usedBytes: number;
  users: User[];
  disk: {
    totalBytes: number;
    availableBytes: number;
    dbBytes: number;
    uploadsBytes?: number;
    backupsBytes?: number;
    logsBytes?: number;
    otherBytes?: number;
  };
};

const bounds: Record<keyof Config, [number, number]> = {
  poolMiB: [1, 1048576],
  reserveMiB: [0, 1048576],
  fileMiB: [1, 4096],
  analysisMiB: [1, 25],
};
function Usage({ used, limit }: { used: number; limit: number }) {
  const format = useSizeLabel();
  const { t } = useTranslation();
  const ratio = limit ? used / limit : 0;
  return (
    <div className={styles.storage__usage}>
      <div className={styles.storage__line}>
        <span>
          {t('storage.used', { used: format(used), total: limit ? format(limit) : t('storage.unlimited') })}
        </span>
        {!!limit && <strong>{ratio > 0 && ratio < 0.01 ? '<1' : Math.floor(ratio * 100)}%</strong>}
      </div>
      {!!limit && (
        <div className={styles.storage__bar}>
          <span
            style={{
              width: Math.min(100, ratio * 100) + '%',
              background:
                ratio >= 1 ? 'var(--color-error)' : ratio >= 0.9 ? 'var(--color-warning)' : 'var(--accent)',
              minWidth: used ? 2 : 0,
            }}
          />
        </div>
      )}
    </div>
  );
}

function Overview({ data, busy, refresh }: { data: Snapshot; busy: boolean; refresh: () => void }) {
  const { t } = useTranslation();
  const format = useSizeLabel();
  const { disk, config, usedBytes } = data;
  const pool = config.poolMiB * MiB;
  const reserve = config.reserveMiB * MiB;
  const freeDisk = disk.availableBytes - reserve;
  const freePool = pool - usedBytes;
  const available = Math.max(0, Math.min(freeDisk, freePool));
  const parts = [
    ['other', disk.otherBytes, 'var(--accent)'],
    ['backups', disk.backupsBytes, '#527dc3'],
    ['database', disk.dbBytes, '#119388'],
    ['uploads', disk.uploadsBytes, '#9672c1'],
    ['logs', disk.logsBytes, '#ce841e'],
    ['available', disk.availableBytes, 'var(--border-light)'],
  ] as const;
  return (
    <div className={styles.storage__overview}>
      <Card
        title={t('storage.pool')}
        aside={
          <button type="button" className="buttonSecondary" disabled={busy} onClick={refresh}>
            {t('storage.refresh')}
          </button>
        }
      >
        <div className={styles.storage__summary}>
          <div className={styles.storage__hero} data-full={!available}>
            <strong>{format(available)}</strong> {t('storage.remaining')}
          </div>
          <Usage used={usedBytes} limit={pool} />
          <p role="status">
            {t(
              'storage.' +
                (freeDisk <= 0
                  ? 'blockedDisk'
                  : freePool <= 0
                    ? 'blockedPool'
                    : freeDisk < freePool
                      ? 'diskBound'
                      : 'poolHint'),
              { reserve: format(reserve) },
            )}
          </p>
        </div>
      </Card>
      <Card title={t('storage.disk')}>
        <div className={styles.storage__summary}>
          <div className={styles.storage__hero}>
            <strong>{format(disk.availableBytes)}</strong>{' '}
            {t('storage.freeOf', { total: format(disk.totalBytes) })}
          </div>
          <div className={styles.storage__bar}>
            {parts.map(([key, n, color]) =>
              n ? (
                <span
                  key={key}
                  style={{ width: (n / Math.max(1, disk.totalBytes)) * 100 + '%', background: color }}
                />
              ) : null,
            )}
          </div>
          <div className={styles.storage__legend}>
            {parts.map(([key, n, color]) =>
              n === undefined ? null : (
                <span key={key}>
                  <i style={{ background: color }} />
                  {t('storage.' + key)} <b>{format(n)}</b>
                </span>
              ),
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

export function StoragePage({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const [data, setData] = useState<Snapshot | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const refresh = useCallback(async () => {
    setBusy(true);
    setMessage('');
    try {
      const next = await api<Snapshot>('/api/storage');
      setData(next);
      setConfig(next.config);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function save(payload: { config: Config } | { userId: number; overrideMiB: number | null }) {
    setBusy(true);
    setMessage('');
    try {
      const next = await api<Snapshot>('/api/storage', { method: 'PUT', body: JSON.stringify(payload) });
      setData(next);
      if ('config' in payload) setConfig(next.config);
      setMessage(t('common.settingsApplied'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const format = useSizeLabel();
  const dirty =
    config && data && (Object.keys(bounds) as (keyof Config)[]).some((k) => config[k] !== data.config[k]);
  usePanelDirty(onDirtyChange, !!dirty);
  return (
    <div className={grid.stack}>
      {!data && (
        <button className="buttonSecondary" disabled={busy} onClick={refresh}>
          {t(busy ? 'storage.loading' : 'storage.refresh')}
        </button>
      )}
      {data && <Overview data={data} busy={busy} refresh={refresh} />}
      {message && (
        <span className={styles.storage__notice} role="status">
          {message}
        </span>
      )}
      {config && data && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save({ config });
          }}
        >
          <Card title={t('storage.configuration')}>
            <div className={styles.storage__fields}>
              {(Object.keys(bounds) as (keyof Config)[]).map((key) => (
                <div key={key} data-admin-field={key} className={styles.storage__field}>
                  <SizeChoice
                    key={data.config[key]}
                    label={t('storage.' + key)}
                    value={config[key]}
                    used={key === 'poolMiB' ? data.usedBytes : undefined}
                    scale={
                      key === 'poolMiB'
                        ? Math.max(
                            data.config.poolMiB,
                            (data.disk.availableBytes + data.usedBytes) / MiB - (config.reserveMiB || 0),
                          )
                        : key === 'reserveMiB'
                          ? Math.max(data.config.reserveMiB, data.disk.availableBytes / MiB)
                          : undefined
                    }
                    min={bounds[key][0]}
                    max={bounds[key][1]}
                    disabled={busy}
                    onChange={(v) => {
                      setMessage('');
                      setConfig({ ...config, [key]: v });
                    }}
                  />
                  {!(key === 'poolMiB' && config.poolMiB * MiB <= data.usedBytes) && (
                    <p>
                      {t('storage.' + key + 'Hint', {
                        left: format(Math.max(0, data.disk.availableBytes - (config.reserveMiB || 0) * MiB)),
                      })}
                    </p>
                  )}
                </div>
              ))}
            </div>
            {dirty && (
              <div className={styles.storage__actions}>
                <span>
                  {t('storage.afterSave', {
                    size: format(
                      Math.max(
                        0,
                        Math.min(
                          (config.poolMiB || 0) * MiB - data.usedBytes,
                          data.disk.availableBytes - (config.reserveMiB || 0) * MiB,
                        ),
                      ),
                    ),
                  })}
                </span>
                <button
                  type="button"
                  className="buttonSecondary"
                  disabled={busy}
                  onClick={() => setConfig(data.config)}
                >
                  {t('common.cancel')}
                </button>
                <button type="submit" className="buttonPrimary" disabled={busy}>
                  {t('storage.save')}
                </button>
              </div>
            )}
          </Card>
        </form>
      )}
      {data && (
        <Card title={t('storage.users')} description={t('storage.usersHint')}>
          {[...data.users]
            .sort((a, b) => b.usedBytes - a.usedBytes || a.id - b.id)
            .map((user) => (
              <UserStorage
                key={user.id + ':' + user.overrideMiB}
                user={user}
                busy={busy}
                onSave={(overrideMiB) => save({ userId: user.id, overrideMiB })}
              />
            ))}
          {!data.users.length && <p>{t('storage.empty')}</p>}
        </Card>
      )}
    </div>
  );
}

function UserStorage({
  user,
  busy,
  onSave,
}: {
  user: User;
  busy: boolean;
  onSave: (value: number | null) => Promise<void>;
}) {
  const { t } = useTranslation();
  const saved = user.overrideMiB === null ? 'plan' : user.overrideMiB === 0 ? 'unlimited' : 'custom';
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState(saved);
  const [amount, setAmount] = useState(user.limitMiB || 500);
  return (
    <div className={styles.storage__row}>
      <div className={styles.storage__user}>
        <div>
          <strong>{user.name || '#' + user.id}</strong>
          <p>
            #{user.id} · {user.plan === 'standart' ? 'Standard' : (user.plan || 'free').toUpperCase()}
          </p>
        </div>
        <Usage used={user.usedBytes} limit={user.limitMiB * MiB} />
        <button
          type="button"
          className="buttonSecondary"
          aria-expanded={editing}
          disabled={busy}
          onClick={() => {
            setMode(saved);
            setAmount(user.limitMiB || 500);
            setEditing(!editing);
          }}
        >
          {editing ? t('common.cancel') : t('storage.' + saved)}
        </button>
      </div>
      {editing && (
        <form
          className={styles.storage__editor}
          onSubmit={(e) => {
            e.preventDefault();
            void onSave(mode === 'plan' ? null : mode === 'unlimited' ? 0 : amount);
          }}
        >
          <Select
            aria-label={t('storage.limitMode')}
            value={mode}
            disabled={busy}
            onChange={setMode}
            options={['plan', 'custom', 'unlimited'].map((value) => ({
              value,
              label: t('storage.' + value),
            }))}
          />
          {mode === 'custom' && (
            <SizeChoice
              label={t('storage.custom')}
              value={amount}
              used={user.usedBytes}
              scale={Math.max(user.limitMiB * 2, 4096, user.usedBytes / MiB)}
              disabled={busy}
              onChange={setAmount}
            />
          )}
          <button
            className="buttonPrimary"
            type="submit"
            disabled={busy || (saved === mode && (mode !== 'custom' || amount === user.overrideMiB))}
          >
            {t('storage.save')}
          </button>
        </form>
      )}
    </div>
  );
}
