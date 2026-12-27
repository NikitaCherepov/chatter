import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  agentSessionsHelp,
  searchSettings,
  desktopSettingsFieldEntries,
  normalizeSettingsSearch,
  SETTINGS_GROUPS,
  settingsSectionKey,
} = require('../src/renderer/lib/settings-navigation.ts');
const fields = desktopSettingsFieldEntries(false);
const en = require('../src/renderer/i18n/locales/en/translation.json');
const ru = require('../src/renderer/i18n/locales/ru/translation.json');
const translate = (data: any) => (key: string) =>
  key.split('.').reduce((v: any, k: string) => v?.[k], data) ?? key;
const entries = [
  ...SETTINGS_GROUPS.flatMap((group: any) =>
    group.sections.map((section: string) => ({ section, key: settingsSectionKey(section) }))
  ),
  ...fields,
];
const find = (q: string, lang: any = ru, admin = false) => searchSettings(q, entries, translate(lang), admin);
const sections = SETTINGS_GROUPS.flatMap((group: any) => group.sections);
const extensions = SETTINGS_GROUPS.find((group: any) => group.id === 'extensions').sections;
assert.deepEqual(extensions, ['themes', 'shells', 'widgets', 'wallpapers', 'themePermissions']);
assert.equal(find('рабочего стола')[0]?.section, 'wallpapers');
assert.equal(find('рабочий стол')[0]?.section, 'wallpapers');
assert.equal(find('обои импорт zip')[0]?.key, 'desktopWallpaper.add');
assert.equal(find('live wallpapers', en)[0]?.section, 'wallpapers');
assert.equal(find('магазин обои')[0]?.section, 'wallpapers');
assert.equal(find('widgets store', en)[0]?.section, 'widgets');
assert.equal(find('управление сторонними окнами')[0]?.section, 'themePermissions');
assert.equal(find('theme permissions', en)[0]?.section, 'themePermissions');
assert.equal(sections.indexOf('agentSessions'), sections.indexOf('agents') + 1);
assert.equal(find('диалоги из оболочек')[0]?.section, 'agentSessions');
assert.equal(find('shell conversations', en)[0]?.section, 'agentSessions');
assert.equal(sections.indexOf('learning'), sections.indexOf('about') - 1);
assert.equal(find('пройти весь тур')[0]?.section, 'learning');
assert.equal(new Set(sections).size, sections.length);
assert(SETTINGS_GROUPS.find((g: any) => g.id === 'profile').sections.includes('limits'));
assert(SETTINGS_GROUPS.find((g: any) => g.id === 'ai').sections.includes('restrictions'));
assert(SETTINGS_GROUPS.find((g: any) => g.id === 'automation').sections.includes('skills'));
assert(!SETTINGS_GROUPS.find((g: any) => g.id === 'access').sections.includes('restrictions'));
assert.deepEqual(SETTINGS_GROUPS.find((g: any) => g.id === 'profile').sections.slice(0, 3), ['account', 'personas', 'memory']);
assert.equal(find('горячая память').find((item: any) => item.key === 'settings.account.personas.coreMemory')?.section, 'personas');
assert.equal(find('name in chat', en).find((item: any) => item.key === 'settings.account.redesign.chatName')?.section, 'personas');
assert.equal(find('пароль').find((item: any) => item.key === 'settings.account.changePassword')?.section, 'account');
assert.equal(find('модель субагентов').find((item: any) => item.key === 'settings.app.subagentModel')?.section, 'agents');
assert.equal(find('квоты').find((item: any) => item.key === 'quota.title')?.section, 'limits');

assert.equal(find('компоновка')[0]?.section, 'chatLayout');
assert.equal(find('панель инструментов')[0]?.key, 'chatLayout.fields.tools');
assert.equal(find('сайдбар')[0]?.section, 'chatLayout');
assert.equal(find('вкладки сверху')[0]?.key, 'chatLayout.fields.chatSide');
assert.equal(find('ширина списка чатов')[0]?.key, 'chatLayout.width');
assert.equal(find('side rail', en)[0]?.key, 'chatLayout.fields.tools');
assert.equal(find('внешний вид')[0]?.section, 'themes');
assert.equal(find('с перелётом')[0]?.section, 'themes');
assert.equal(find('из центра')[0]?.section, 'themes');
assert.equal(find('оболочки')[0]?.section, 'shells');
assert.equal(find('дополнительные библиотеки')[0]?.section, 'shells');
assert.equal(find('shells', en)[0]?.section, 'shells');
assert.equal(find('chat layout', en)[0]?.section, 'chatLayout');
assert.equal(find('темы')[0]?.section, 'themes');
assert.equal(find('SKILL.md')[0]?.section, 'skills');
assert.equal(find('Codex', en)[0]?.section, 'skills');
assert.equal(find('по расписанию').find((item: any) => item.key === 'settings.app.theme')?.section, 'themes');
assert.equal(find('импорт оформления').find((item: any) => item.key === 'appearance.title')?.section, 'themes');
assert.equal(find('темы')[0]?.section, 'themes');
assert.equal(find('по расписанию').find((item: any) => item.key === 'settings.app.theme')?.section, 'themes');
assert.equal(find('импорт оформления').find((item: any) => item.key === 'appearance.title')?.section, 'themes');
assert.equal(find('масштаб')[0].key, 'settings.app.zoom');
assert.equal(find('scale', en)[0].key, 'settings.app.zoom');
assert.equal(find('Whisper', en)[0].key, 'settings.voice.recognitionSource');
assert.equal(find('пРИЛОЖЕНИЕ   масштаб')[0].key, 'settings.app.zoom');
assert.equal(find('объём').length, find('объем').length);
assert.equal(normalizeSettingsSearch('  ÉЁ  '), 'eе');
assert.equal(find('  ').length, 0);
assert.equal(find('never-match-123').length, 0);
assert.equal(
  find('chatgpt', en, false).some((e: any) => e.section === 'admin'),
  false
);
assert.equal(
  find('chatgpt', en, true).some((e: any) => e.section === 'admin'),
  true
);
assert.equal(find('settings.app.zoom', en).length, 0, 'do not search untranslated key paths');
assert.equal(find('PRIVATE_USER_NAME', en).length, 0, 'no user values in index');
const catalogEntries = [{ section: 'agents', key: 'subagent:custom_id', label: 'Server helper', relatedText: ['Converts unusual formats'] }];
assert.equal(searchSettings('unusual', catalogEntries, translate(en), false)[0]?.title, 'Server helper');
assert.equal(searchSettings('custom_id', catalogEntries, translate(en), false).length, 0, 'do not search technical catalog IDs');

assert(find('пароль').some((e: any) => e.key === 'settings.account.changePassword'));
for (const field of fields) {
  assert.notEqual(translate(en)(field.key), field.key, field.key);
  assert(!translate(en)(field.key).includes('{{'), field.key + ' has dynamic placeholders');
}
for (const lang of ['cs', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'tr', 'zh-CN']) {
  const dict = require(`../src/renderer/i18n/locales/${lang}/translation.json`);
  for (const section of extensions) {
    assert.equal(typeof dict.settings.sections[section], 'string', lang + ':' + section);
    assert.equal(typeof dict.settings.extensions[section], 'string', lang + ':' + section);
  }
  for (const key of Object.keys(en.desktopWallpaper))
    assert.equal(typeof dict.desktopWallpaper[key], 'string', lang + ':desktopWallpaper.' + key);
  for (const key of Object.keys(en.settings.extensions))
    assert.equal(typeof dict.settings.extensions[key], 'string', lang + ':settings.extensions.' + key);
  const help = agentSessionsHelp(translate(dict));
  assert(!help.includes('settings.agents.sessions.') && help.length <= 500, lang);
  assert.equal(typeof dict.settings.navigation.search, 'string', lang);
  for (const g of SETTINGS_GROUPS)
    assert.equal(typeof dict.settings.navigation.groups[g.id], 'string', lang + ':' + g.id);
}
console.log(
  'Settings navigation: grouping, localized labels/help, ranking, multi-word search and admin visibility passed.'
);

assert.equal(find('MCP')[0]?.section, 'mcp');
