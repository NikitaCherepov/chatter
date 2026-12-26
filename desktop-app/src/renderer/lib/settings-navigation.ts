import { CHAT_LAYOUT_OPTIONS, CHAT_LAYOUT_SIDEBAR_WIDTH } from './chat-layout-schema';
import fieldEntries from './settings-search-entries.json';

export type SettingsSection =
  | 'account'
  | 'personas'
  | 'memory'
  | 'intuition'
  | 'autoConfirmation'
  | 'connections'
  | 'prompt'
  | 'data'
  | 'voice'
  | 'app'
  | 'chatLayout'
  | 'admin'
  | 'storage'
  | 'limits'
  | 'billing'
  | 'macros'
  | 'pc'
  | 'mcp'
  | 'skills'
  | 'browser'
  | 'servers'
  | 'runbooks'
  | 'sshkeys'
  | 'mail'
  | 'smart_home'
  | 'restrictions'
  | 'agents'
  | 'agentSessions'
  | 'models'
  | 'themes'
  | 'themePermissions'
  | 'shells'
  | 'widgets'
  | 'learning'
  | 'about';

export const SETTINGS_GROUPS: { id: string; sections: SettingsSection[] }[] = [
  { id: 'profile', sections: ['account', 'personas', 'memory', 'connections', 'limits', 'storage'] },
  { id: 'ai', sections: ['models', 'agents', 'agentSessions', 'prompt', 'voice', 'intuition', 'restrictions'] },
  {
    id: 'automation',
    sections: ['autoConfirmation', 'macros', 'skills', 'runbooks', 'pc', 'browser', 'mcp', 'servers', 'sshkeys', 'mail', 'smart_home'],
  },
  { id: 'access', sections: ['data', 'billing'] },
  { id: 'application', sections: ['app', 'themes', 'themePermissions', 'chatLayout', 'shells', 'widgets', 'admin', 'learning', 'about'] },
];

export function settingsSectionKey(section: SettingsSection): string {
  if (section === 'themes') return 'settings.app.layout.appearance';
  if (section === 'chatLayout') return 'chatLayout.title';
  return `settings.sections.${section === 'smart_home' ? 'smartHome' : section}`;
}

export function agentSessionsHelp(t: (key: string) => string): string {
  return [t('settings.agents.sessions.help'), t('settings.agents.sessions.guide')].join(' ');
}

export type SettingsSearchEntry = { section: SettingsSection; key: string; relatedKeys?: string[]; label?: string; relatedText?: string[] };
export type SettingsSearchResult = SettingsSearchEntry & { title: string; sectionTitle: string };

/** Static labels shared by desktop search and the settings assistant. */
export function desktopSettingsFieldEntries(isWindows: boolean): SettingsSearchEntry[] {
  return [
    ...fieldEntries as SettingsSearchEntry[],
    ...Object.entries(CHAT_LAYOUT_OPTIONS).map(([field, options]): SettingsSearchEntry => ({
      section: 'chatLayout',
      key: 'chatLayout.fields.' + field,
      relatedKeys: [
        ...options.map(value => 'chatLayout.options.' + value),
        ...(field === 'tools' ? ['chatLayout.railHint'] : []),
      ],
    })),
    {
      section: 'chatLayout', key: 'chatLayout.width',
      relatedKeys: ['chatLayout.options.top', 'chatLayout.libraryWidth'],
      relatedText: [`${CHAT_LAYOUT_SIDEBAR_WIDTH.min}–${CHAT_LAYOUT_SIDEBAR_WIDTH.max} px`],
    },
    ...(isWindows ? [{ section: 'app' as const, key: 'settings.app.startAtLogin', relatedKeys: ['settings.app.startup'] }] : []),
  ];
}

export function normalizeSettingsSearch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Index only UI copy from the current locale, never values from user forms. */
export function searchSettings(
  query: string,
  entries: readonly SettingsSearchEntry[],
  translate: (key: string) => string,
  isAdmin: boolean
): SettingsSearchResult[] {
  const tokens = normalizeSettingsSearch(query).split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const results: (SettingsSearchResult & { score: number })[] = [];
  for (const entry of entries) {
    if (entry.section === 'admin' && !isAdmin) continue;
    const title = entry.label ?? translate(entry.key);
    if (!title || title === entry.key) continue;
    const sectionTitle = translate(settingsSectionKey(entry.section));
    const heading = normalizeSettingsSearch(title);
    const help = entry.key === 'settings.sections.agentSessions' ? agentSessionsHelp(translate)
      : entry.key === 'settings.sections.themePermissions'
        ? ['navigate', 'desktop', 'windows'].map(key => translate('themePermissions.' + key)).join(' ') : '';
    const corpus = normalizeSettingsSearch(
      [title, sectionTitle, help, ...(entry.relatedKeys ?? []).map(translate), ...(entry.relatedText ?? [])].join(' ')
    );
    if (!tokens.every((token) => corpus.includes(token))) continue;
    const score =
      heading === normalizeSettingsSearch(query)
        ? 0
        : tokens.every((token) => heading.includes(token))
          ? 1
          : 2;
    results.push({ ...entry, title, sectionTitle, score });
  }
  return results.sort((a, b) => a.score - b.score).map(({ score: _, ...entry }) => entry);
}
