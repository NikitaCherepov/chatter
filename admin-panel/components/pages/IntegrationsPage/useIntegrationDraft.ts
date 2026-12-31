import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { usePanelDirty } from '../../../lib/hooks/usePanelDirty';

// Keep unsaved credentials scoped to this form. Runtime switches save independently.
export function useIntegrationDraft<T extends object>(
  provider: string, saved: T, update: (patch: Partial<T>) => void,
  onDirtyChange?: (dirty: boolean) => void, busy = false,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Partial<T>>({});
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState('');
  const settings = { ...saved, ...draft };
  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);
  usePanelDirty(onDirtyChange, dirty || saving || busy);
  function patch(changes: Partial<T>) {
    setSaveState('');
    setDraft(current => ({ ...current, ...changes }));
  }
  async function onSave(event: FormEvent) {
    event.preventDefault();
    if (busy || saving || !dirty) return;
    setSaving(true);
    setSaveState('');
    try {
      const result = await api<Partial<T>>('/api/' + provider + '/settings', {
        method: 'PUT', body: JSON.stringify(draft),
      });
      update(result);
      void queryClient.invalidateQueries({ queryKey: ['integration-api-keys'] });
      setDraft(current => current === draft ? {} : current);
      setSaveState(t('common.settingsApplied'));
    } catch (error) {
      const message = (error as Error).message;
      setSaveState(t('common.error') + ': ' + (message === 'provider_key_required_for_new_url'
        ? t('integrations.secretField.newUrl') : message));
    } finally { setSaving(false); }
  }
  return {
    settings, draft, patch, dirty,
    form: {
      saving, saveState, onSave, saveDisabled: busy || !dirty,
      saveActionLabel: t('common.save'), saveSavingLabel: t('common.savingChanges'),
    },
  };
}
