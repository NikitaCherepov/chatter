'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api';
import { Card } from '../../ui/Card/Card';
import { Checkbox } from '../../ui/Checkbox/Checkbox';
import grid from '../../ui/PageGrid/PageGrid.module.css';

type ThemeSettings = { serverLogicEnabled: boolean };
const queryKey = ['theme-settings'];
const endpoint = '/api/themes/settings';

export function ThemesPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const settings = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<ThemeSettings>(endpoint, { signal, cache: 'no-store' }),
  });
  const save = useMutation({
    mutationFn: (serverLogicEnabled: boolean) => api<ThemeSettings>(endpoint, {
      method: 'PUT', body: JSON.stringify({ serverLogicEnabled }),
    }),
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: data => { client.setQueryData(queryKey, data); },
    onError: () => client.invalidateQueries({ queryKey }),
  });

  return (
    <div className={grid.stack}>
      <Card title={t('themes.sessions')} description={t('themes.description')}>
        {settings.isPending ? <div className="loader" /> : settings.isError ? (
          <button type="button" className="buttonSecondary" disabled={settings.isFetching}
            onClick={() => void settings.refetch()}>{t('themes.retry')}</button>
        ) : (
          <div className={grid.fields}>
            <Checkbox
              checked={save.isPending ? save.variables : settings.data.serverLogicEnabled}
              disabled={save.isPending || settings.isFetching}
              onChange={enabled => save.mutate(enabled)}
              label={t('themes.allow')}
            />
            {save.isPending && <span role="status">{t('common.savingChanges')}</span>}
            {save.isError && <span role="alert">{t('themes.saveError')}</span>}
          </div>
        )}
      </Card>
    </div>
  );
}
