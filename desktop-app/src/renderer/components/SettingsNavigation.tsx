import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SETTINGS_GROUPS,
  desktopSettingsFieldEntries,
  searchSettings,
  settingsSectionKey,
  type SettingsSection,
  type SettingsSearchEntry,
  type SettingsSearchResult,
} from '../lib/settings-navigation';
import { preloadOnIntent } from './LazyView';

import s from './SettingsNavigation.module.scss';

const ICONS: Record<SettingsSection, string> = {
  account: 'M20 21v-2a7 7 0 0 0-14 0v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  personas: 'M16 21v-2a5 5 0 0 0-10 0v2 M11 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M19 8a3 3 0 0 1 0 6 M22 21v-2a5 5 0 0 0-3-4.6',
  intuition: 'M3 12h4l3-8 4 16 3-8h4',
  autoConfirmation: 'm9 12 2 2 4-4 M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3',
  memory: 'M5 3h14v18l-7-4-7 4z',
  connections: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  agentSessions: 'M4 4h13v10H9l-5 4z M17 8h4v13l-4-4h-5v-3',
  agents: 'M8 8h8v8H8z M12 3v5 M3 12h5 M16 12h5 M12 16v5 M10 3h4 M3 10v4 M21 10v4 M10 21h4',
  models: 'M7 7h10v10H7z M9 1v3m6-3v3M9 20v3m6-3v3M1 9h3m-3 6h3M20 9h3m-3 6h3 M10 10h4v4h-4z',
  prompt: 'M4 3h16v13H9l-5 5z',
  voice: 'M9 3a3 3 0 0 1 6 0v9a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v4m-4 0h8',
  storage: 'M3 5h18v14H3z M3 9h18 M7 14h.01',
  limits: 'M3 18a9 9 0 1 1 18 0 M12 14l5-5 M5 18h14',
  macros: 'M13 2 4 14h7l-1 8 10-13h-7z',
  skills: 'm12 3 10 5-10 5L2 8l10-5z M6 10v6q6 5 12 0v-6 M22 8v7',
  runbooks: 'M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01',
  pc: 'M3 3h18v13H3z M12 16v5m-5 0h10',
  mcp: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  browser: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M3 12h18 M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18',
  servers: 'M3 3h18v7H3z M3 14h18v7H3z M7 6.5h.01M7 17.5h.01',
  sshkeys: 'M14 10a5 5 0 1 0-3 4L3 22l-2-2 8-8 M5 18l2 2',
  mail: 'M3 4h18v16H3z M3 5l9 7 9-7',
  smart_home: 'M3 10l9-8 9 8v12H3z M9 22v-9h6v9',
  data: 'M21 5c0 2-4 4-9 4S3 7 3 5s4-3 9-3 9 1 9 3 M3 5v14c0 2 4 3 9 3s9-1 9-3V5 M3 12c0 2 4 3 9 3s9-1 9-3',
  restrictions: 'M12 2l9 4v6c0 5-9 10-9 10S3 17 3 12V6z M9 12l2 2 4-4',
  billing: 'M3 4h18v16H3z M3 9h18 M7 16h4',
  app: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  themePermissions: 'M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z M9 12l2 2 4-4',
  themes: 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.5 1.5 0 0 1 1-2.8h2.5a4 4 0 0 0 4-4C21 6.3 17 3 12 3z M7.5 10h.01 M10 7h.01 M14 7h.01 M17 10h.01',
  chatLayout: 'M3 4h18v16H3z M9 4v16m0-11h12',
  shells: 'M12 3 2 8l10 5 10-5-10-5z M2 12l10 5 10-5 M2 16l10 5 10-5',
  admin: 'M12 2l9 4v6c0 5-9 10-9 10S3 17 3 12V6z M9 12h6M12 9v6',
  widgets: 'M3 3h7v7H3z M3 14h7v7H3z M14 14h7v7h-7z M17.5 2l4.5 4.5-4.5 4.5L13 6.5z',
  wallpapers: 'M4 3h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M2 15l6-6 7 7 3-3 4 4 M16 8h.01 M8 22h8',
  learning: 'M12 5c-3-2-6-2-10-1v16c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1z M12 5v16',
  about: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 11v6 M12 7h.01',
};

function SectionIcon({ section }: { section: SettingsSection }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[section]} />
    </svg>
  );
}

type Props = {
  section: SettingsSection;
  isAdmin: boolean;
  preloads?: Partial<Record<SettingsSection, () => void>>;
  searchEntries?: SettingsSearchEntry[];
  onSelect: (section: SettingsSection, result?: SettingsSearchResult) => void;
};

export function SettingsNavigation({ section, isAdmin, preloads, searchEntries, onSelect }: Props) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const searching = query.trim().length > 0;
  const results = useMemo(() => {
    if (!query.trim()) return [];
    const sections = SETTINGS_GROUPS.flatMap((group) => group.sections).map((section) => ({
      section,
      key: settingsSectionKey(section),
    }));
    return searchSettings(
      query,
      [...sections, ...desktopSettingsFieldEntries(window.electronAPI?.platform === 'win32'), ...(searchEntries ?? [])],
      (key) => t(key),
      isAdmin
    );
  }, [query, isAdmin, t, i18n.resolvedLanguage, searchEntries]);
  useEffect(() => setSelectedKey(null), [query]);
  useEffect(() => {
    if (searching) return;
    resultsRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [section, searching]);
  const select = (result: SettingsSearchResult) => {
    setSelectedKey(`${result.section}:${result.key}`);
    onSelect(result.section, result);
  };

  return (
    <nav className={s.navigation} data-appearance-part="settings-nav" aria-label={t('settings.title')}>
      <div className={s.search}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 5 5" />
        </svg>
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('settings.navigation.search')}
          aria-label={t('settings.navigation.search')}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.stopPropagation();
              setQuery('');
            }
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              resultsRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
            }
            if (event.key === 'Enter' && results[0]) {
              event.preventDefault();
              select(results[0]);
            }
          }}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            aria-label={t('settings.navigation.clear')}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </div>
      <div className={s.scroll} ref={resultsRef} data-effect-clip>
        {searching ? (
          <>
            <div className={s.groupTitle} role="status">
              {t('settings.navigation.results', { count: results.length })}
            </div>
            {results.length ? (
              results.map((result) => (
                <button
                  type="button"
                  key={`${result.section}:${result.key}`}
                  data-appearance-part="settings-item" data-effect-target={`settings.${result.section}`}
                  data-appearance-active={selectedKey === `${result.section}:${result.key}` && section === result.section || undefined}
                  className={`${s.item} ${selectedKey === `${result.section}:${result.key}` && section === result.section ? s.active : ''}`}
                  {...preloadOnIntent(preloads?.[result.section])}
                  onClick={() => select(result)}
                >
                  <SectionIcon section={result.section} />
                  <span className={s.result}>
                    <span>{result.title}</span>
                    <small>{result.sectionTitle}</small>
                  </span>
                </button>
              ))
            ) : (
              <div className={s.empty}>{t('settings.navigation.noResults')}</div>
            )}
          </>
        ) : (
          SETTINGS_GROUPS.map((group) => (
            <div className={s.group} key={group.id}>
              <div className={s.groupTitle} data-appearance-part="settings-group" data-effect-target={`settings.group.${group.id}`}>{t(`settings.navigation.groups.${group.id}`)}</div>
              {group.sections
                .filter(id => id !== 'admin' || isAdmin)
                .map((id) => (
                  <button
                    type="button"
                    key={id}
                    data-appearance-part="settings-item" data-effect-target={`settings.${id}`}
                    data-appearance-active={section === id || undefined}
                    className={`${s.item} ${section === id ? s.active : ''}`}
                    aria-current={section === id ? 'page' : undefined}
                    {...preloadOnIntent(preloads?.[id])}
                    onClick={() => onSelect(id)}
                  >
                    <SectionIcon section={id} />
                    <span>{t(settingsSectionKey(id))}</span>
                  </button>
                ))}
            </div>
          ))
        )}
      </div>
    </nav>
  );
}
