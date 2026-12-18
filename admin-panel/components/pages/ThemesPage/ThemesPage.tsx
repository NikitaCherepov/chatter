'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api';
import { Card } from '../../ui/Card/Card';
import { Checkbox } from '../../ui/Checkbox/Checkbox';
import { FormField } from '../../ui/FormField/FormField';
import { Input } from '../../ui/Input/Input';
import grid from '../../ui/PageGrid/PageGrid.module.css';

type ThemeSettings = { serverLogicEnabled: boolean; storageMiB: number };
const queryKey = ['theme-settings'];
const endpoint = '/api/themes/settings';

export function ThemesPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [storageDraft, setStorageDraft] = useState<string>();
  const settings = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<ThemeSettings>(endpoint, { signal, cache: 'no-store' }),
  });
  const save = useMutation({
    mutationFn: (patch: Partial<ThemeSettings>) => api<ThemeSettings>(endpoint, {
      method: 'PUT', body: JSON.stringify(patch),
    }),
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: (data, patch) => {
      client.setQueryData(queryKey, data);
      if (patch.storageMiB !== undefined) setStorageDraft(undefined);
    },
    onError: () => client.invalidateQueries({ queryKey }),
  });
  const disabled = save.isPending || settings.isFetching;
  const pendingLogic = save.isPending ? save.variables.serverLogicEnabled : undefined;
  const saveStatus = save.isPending ? <span role="status">{t('common.savingChanges')}</span>
    : save.isError ? <span role="alert">{t('themes.saveError')}</span> : null;
  const storageValue = storageDraft ?? String(settings.data?.storageMiB ?? '');

  return (
    <div className={grid.stack}>
      <Card title={t('themes.sessions')} description={t('themes.description')}>
        {settings.isPending ? <div className="loader" /> : settings.isError ? (
          <button type="button" className="buttonSecondary" disabled={settings.isFetching}
            onClick={() => void settings.refetch()}>{t('themes.retry')}</button>
        ) : (
          <div className={grid.fields}>
            <Checkbox
              checked={pendingLogic ?? settings.data.serverLogicEnabled}
              disabled={disabled}
              onChange={enabled => save.mutate({ serverLogicEnabled: enabled })}
              label={t('themes.allow')}
            />
            {save.variables?.serverLogicEnabled !== undefined && saveStatus}
          </div>
        )}
      </Card>
      {settings.isSuccess && (
        <Card title={t('themes.storage')}>
          <form className={grid.fields} onSubmit={event => {
            event.preventDefault();
            save.mutate({ storageMiB: Number(storageValue) });
          }}>
            <FormField label={t('themes.storageLimit')} hint={t('themes.storageLimitHint')}>
              <Input type="number" min={1} max={10240} step={1} required value={storageValue}
                disabled={disabled} onChange={event => setStorageDraft(event.target.value)} />
            </FormField>
            <div>
              <button type="submit" className="buttonSecondary"
                disabled={disabled || Number(storageValue) === settings.data.storageMiB}>
                {t('common.save')}
              </button>
            </div>
            {save.variables?.storageMiB !== undefined && saveStatus}
          </form>
        </Card>
      )}
    </div>
  );
}
