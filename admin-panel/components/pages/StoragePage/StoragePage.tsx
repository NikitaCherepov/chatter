'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api';
import { Card } from '../../ui/Card/Card';
import { FormField } from '../../ui/FormField/FormField';
import { Input } from '../../ui/Input/Input';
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
const MiB = 1024 * 1024;
const bounds: Record<keyof Config, [number, number]> = {
  poolMiB: [1, 1048576],
  reserveMiB: [0, 1048576],
  fileMiB: [1, 4096],
  analysisMiB: [1, 25],
};
const bytes = (value: number) =>
  value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GiB` : `${(value / MiB).toFixed(1)} MiB`;

export function StoragePage() {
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

  const diskItems = data
    ? ([
        ['total', data.disk.totalBytes],
        ['available', data.disk.availableBytes],
        ['database', data.disk.dbBytes],
        ['uploads', data.disk.uploadsBytes],
        ['backups', data.disk.backupsBytes],
        ['logs', data.disk.logsBytes],
        ['other', data.disk.otherBytes],
      ] as const)
    : [];

  return (
    <div className={grid.stack}>
      <div className={styles['storage__toolbar']}>
        <button type="button" className="buttonSecondary" disabled={busy} onClick={() => void refresh()}>
          {t('storage.refresh')}
        </button>
        {busy && <span role="status">{t('storage.loading')}</span>}
        {message && <span role="status">{message}</span>}
      </div>
      {data && (
        <>
          <Card title={t('storage.disk')} description={t('storage.diskHint')}>
            <dl className={styles['storage__metrics']}>
              {diskItems.map(([key, value]) =>
                value === undefined ? null : (
                  <div key={key}>
                    <dt>{t(`storage.${key}`)}</dt>
                    <dd>{bytes(value)}</dd>
                  </div>
                ),
              )}
            </dl>
          </Card>
          <Card title={t('storage.pool')} description={t('storage.poolHint')}>
            <p>
              {bytes(data.usedBytes)} / {bytes(data.config.poolMiB * MiB)}
            </p>
            <progress
              className={styles['storage__progress']}
              value={Math.min(data.usedBytes, data.config.poolMiB * MiB)}
              max={data.config.poolMiB * MiB}
              aria-label={t('storage.pool')}
            />
          </Card>
        </>
      )}
      {config && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save({ config });
          }}
        >
          <Card title={t('storage.configuration')}>
            <div className={styles['storage__fields']}>
              {(Object.keys(bounds) as (keyof Config)[]).map((key) => (
                <FormField key={key} label={t(`storage.${key}`)}>
                  <Input
                    type="number"
                    required
                    min={bounds[key][0]}
                    max={bounds[key][1]}
                    step={1}
                    value={Number.isNaN(config[key]) ? '' : config[key]}
                    disabled={busy}
                    onChange={(event) => setConfig({ ...config, [key]: event.target.valueAsNumber })}
                  />
                </FormField>
              ))}
            </div>
            <button type="submit" className="buttonPrimary" disabled={busy}>
              {t('storage.save')}
            </button>
          </Card>
        </form>
      )}
      {data && (
        <Card title={t('storage.users')} description={t('storage.usersHint')}>
          <div className={styles['storage__users']}>
            {[...data.users]
              .sort((a, b) => b.usedBytes - a.usedBytes || a.id - b.id)
              .map((user) => (
                <UserStorage
                  key={`${user.id}:${user.overrideMiB}`}
                  user={user}
                  busy={busy}
                  onSave={(overrideMiB) => save({ userId: user.id, overrideMiB })}
                />
              ))}
            {!data.users.length && <p>{t('storage.empty')}</p>}
          </div>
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
  const [mode, setMode] = useState(
    user.overrideMiB === null ? 'plan' : user.overrideMiB === 0 ? 'unlimited' : 'custom',
  );
  const [amount, setAmount] = useState(user.overrideMiB || user.limitMiB || 500);
  function submit(event: FormEvent) {
    event.preventDefault();
    void onSave(mode === 'plan' ? null : mode === 'unlimited' ? 0 : amount);
  }
  return (
    <form className={styles['storage__user']} onSubmit={submit}>
      <div>
        <strong>{user.name || `#${user.id}`}</strong>
        <p>
          #{user.id} · {user.plan} · {bytes(user.usedBytes)} /{' '}
          {user.limitMiB === 0 ? t('storage.unlimited') : bytes(user.limitMiB * MiB)}
        </p>
      </div>
      <Select
        aria-label={t('storage.limitMode')}
        value={mode}
        disabled={busy}
        onChange={setMode}
        options={['plan', 'custom', 'unlimited'].map((value) => ({ value, label: t(`storage.${value}`) }))}
      />
      {mode === 'custom' && (
        <Input
          aria-label={t('storage.planLimit')}
          type="number"
          min={1}
          max={1048576}
          step={1}
          required
          value={Number.isNaN(amount) ? '' : amount}
          disabled={busy}
          onChange={(event) => setAmount(event.target.valueAsNumber)}
        />
      )}
      <button className="buttonSecondary" type="submit" disabled={busy}>
        {t('storage.save')}
      </button>
    </form>
  );
}
