'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePanelDirty } from '../../../lib/hooks/usePanelDirty';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api';
import { Card } from '../../ui/Card/Card';
import { FormField } from '../../ui/FormField/FormField';
import { Input } from '../../ui/Input/Input';
import grid from '../../ui/PageGrid/PageGrid.module.css';

type Settings = { tailPercent: number; summaryPercent: number };
const queryKey = ['context-settings'];
const endpoint = '/api/context/settings';

export function ContextSettings({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [draft, setDraft] = useState<Partial<Record<keyof Settings, string>>>({});
  const settings = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<Settings>(endpoint, { signal, cache: 'no-store' }),
  });
  const save = useMutation({
    mutationFn: (body: Settings) => api<Settings>(endpoint, {
      method: 'PUT', body: JSON.stringify(body),
    }),
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: data => {
      client.setQueryData(queryKey, data);
      setDraft({});
    },
  });
  const tailPercent = Number(draft.tailPercent ?? settings.data?.tailPercent);
  const summaryPercent = Number(draft.summaryPercent ?? settings.data?.summaryPercent);
  const valid = [tailPercent, summaryPercent].every(v => Number.isInteger(v) && v > 0)
    && tailPercent + summaryPercent <= 80;
  const changed = tailPercent !== settings.data?.tailPercent || summaryPercent !== settings.data?.summaryPercent;
  usePanelDirty(onDirtyChange, !!settings.data && changed);
  const disabled = save.isPending || settings.isFetching;

  return (
    <Card title={t('settings.contextTitle')} description={t('settings.contextHint')}>
      {settings.isPending ? <div className="loader" /> : settings.isError ? (
        <button type="button" className="buttonSecondary" disabled={disabled}
          onClick={() => void settings.refetch()}>{t('themes.retry')}</button>
      ) : (
        <form className={grid.fields} onSubmit={event => {
          event.preventDefault();
          if (valid && changed && !disabled) save.mutate({ tailPercent, summaryPercent });
        }}>
          <div className={grid.twoColumns}>
            {(['tailPercent', 'summaryPercent'] as const).map(key => (
              <FormField key={key} label={t('settings.' + key)}>
                <Input type="number" min={1} max={79} required disabled={disabled}
                  value={draft[key] ?? settings.data[key]}
                  onChange={event => {
                    save.reset();
                    setDraft({ ...draft, [key]: event.target.value });
                  }} />
              </FormField>
            ))}
          </div>
          {!valid && <span role="alert">{t('settings.contextError')}</span>}
          {save.isError && <span role="alert">{t('settings.contextSaveError')}</span>}
          <div>
            <button type="submit" className="buttonSecondary" disabled={!valid || !changed || disabled}>
              {t(save.isPending ? 'common.savingChanges' : 'common.save')}
            </button>
            {save.isSuccess && <span role="status"> {t('common.saved')}</span>}
          </div>
        </form>
      )}
    </Card>
  );
}
