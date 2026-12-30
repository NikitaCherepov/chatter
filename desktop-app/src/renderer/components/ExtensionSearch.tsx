import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import settings from './SettingsModal.module.scss';

export function useExtensionSearch(label: string) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const matches = ({ name, id }: { name: string; id: string }) =>
    !term || name.toLocaleLowerCase().includes(term) || id.toLocaleLowerCase().includes(term);
  const input = <input type="search" className={settings.fieldInput} value={query}
    aria-label={label + ' · ' + t('common.search')} placeholder={t('common.searchPlaceholder')}
    onChange={event => setQuery(event.target.value)} />;
  return { input, matches, query, clear: () => setQuery('') };
}
