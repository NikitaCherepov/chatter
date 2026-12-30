import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import s from './ExtensionHeader.module.scss';
import settings from './SettingsModal.module.scss';

export function useExtensionSearch(label: string, updateIds: string[] = [], initialUpdates = false) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [updatesOnly, setUpdatesOnly] = useState(initialUpdates);
  const updates = new Set(updateIds);
  const term = query.trim().toLocaleLowerCase();
  const matches = ({ name, id }: { name: string; id: string }) =>
    (!updatesOnly || updates.has(id)) && (!term || name.toLocaleLowerCase().includes(term) || id.toLocaleLowerCase().includes(term));
  const input = <input type="search" className={settings.fieldInput} value={query}
    aria-label={label + ' · ' + t('common.search')} placeholder={t('common.searchPlaceholder')}
    onChange={event => setQuery(event.target.value)} />;
  const toolbar = updates.size || updatesOnly ? <div className={s.search}>
    {input}
    <button type="button" aria-pressed={updatesOnly} onClick={() => setUpdatesOnly(value => !value)}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <path d="M8 1v9M4 6l4 4 4-4M2 10v4h12v-4" />
      </svg>
      {t('appearance.library.updates')} · {updates.size}
    </button>
  </div> : input;
  return { input: toolbar, matches, query, updatesOnly, clear: () => { setQuery(''); setUpdatesOnly(false); } };
}
