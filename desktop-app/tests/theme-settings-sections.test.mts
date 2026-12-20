import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), ts = require('typescript');
const { ThemeSettingsController } = require('../src/renderer/lib/theme-settings-controller.ts');
const { settingsFields } = require('../src/renderer/lib/settings-fields.ts');
const { SECTION_SETTING_KEYS } = require('../src/renderer/lib/settings-field-keys.ts');
const kittenVoices = require('../src/main/kitten-voices.ts');
const { KITTEN_MODEL_IDS, KITTEN_MODEL_VOICES } = kittenVoices;
const speechCatalog = require('../src/main/local-speech-catalog.ts');
const fixturePackageId = 'fixture-local-package';
const isDownloadableSpeechId = (id: unknown) => id === fixturePackageId || speechCatalog.isDownloadableSpeechId(id);
const installedVoicePackages = new Set<string>(['piper']);
const queriedVoicePackages = new Set<string>();
const { WAKE_WORD_CHOICES } = require('../src/main/wakeword-config.ts');
const en = require('../src/renderer/i18n/locales/en/translation.json');
const t = (key: string) => key.split('.').reduce((value: any, part: string) => value?.[part], en) ?? key;
const writes: any[] = [], patches: any[] = [], cache: any[] = [];
let active = true, available = true, contextCap = 30000, offline = false;
let wakeEnabled = false, wake = { words: ['alexa'], sensitivity: 50 };
let browser = { concurrency: 2, searchEnabled: true, readerEnabled: true };
let memory = { automatic_memory: false, result_limit: null as number | null, admin_result_limit: 7, effective_result_limit: 7 };
let ui = { show_tokens: true, browser_confirm_open: true, browser_confirm_click: true, browser_confirm_fill: true, browser_human_typing: true };
let tts = { modelId: 'piper', voiceId: 'ru', volume: 0.3, sfxVolume: 0.3, warmOnStartup: false, parallelPhrases: false };
let recognitionSource = 'local', dictationWarmOnStartup = false;
const recognitionLanguages: Record<string, string> = { local: 'ja', 'gigaam-multi': 'fr' };
let gigaInstalled = false, multiInstalled = false, multiRuntimeAvailable = true;
let previewedVoice: [string, string] | undefined;
let previewSignal: AbortSignal | null = null, previewFailure = false;
let user = { id: 4, name: 'Before', timezone_offset: null as number | null, timezone_confirmed: false };
let contextTokens = 20000, attachmentTokens = 15000, agentModel: string | null = 'smart', reasoning: string | null = 'high';
let modelCatalog = [{ id: 'smart', name: 'Smart', reasoning_levels: ['high'] }, { id: 'simple', name: 'Simple', reasoning_levels: [] }];
let voices = [{ id: 'piper', name: 'Piper', voices: [{ id: 'ru', name: 'Ruslan', lang: 'ru', gender:'masculine', description:'Warm voice',tagline:'Warm guide' }] },
  { id: 'builtin', name: 'Builtin', voices: [{ id: 'en', name: 'English', lang: 'en' }] },
  { id: 'chimera', name: 'Chimera', voices: [{ id: 'ru-female', name: 'Russian', lang: 'ru' }] },
  { id: fixturePackageId, name: 'Local package', voices: [{ id: 'fixture-ru', name: 'Russian', lang: 'ru' }] },
  ...KITTEN_MODEL_IDS.map((id: string) => ({ id, name: t('tts.' + id), voices: KITTEN_MODEL_VOICES[id] }))];
const api = {
  patchMemoryPreferences: async (patch: any) => { writes.push(['memory', patch]); memory = { ...memory, ...patch }; return { preferences: { ...memory } }; },
  fetchTranscriptionStatus: async () => ({ available }), fetchMe: async () => ({ ...user }),
  setUserName: async (name: string) => { writes.push(['name', name]); user.name = name; return { name }; },
  setUserTimezone: async (offset: number) => { writes.push(['timezone', offset]); user.timezone_offset = offset; user.timezone_confirmed = true; return { timezone_offset: offset, timezone_confirmed: true }; },
  setContextTokenLimit: async (value: number) => { writes.push(['context', value]); contextTokens = Math.min(contextCap, value); return { max_context_tokens: contextTokens, max_context_tokens_limit: contextCap }; },
  setAttachmentTokenLimit: async (value: number) => { writes.push(['attachment', value]); attachmentTokens = Math.min(value, Math.floor(contextTokens * 0.9)); return { attachment_max_tokens: attachmentTokens }; },
  setSubagentModel: async (value: string | null) => { writes.push(['agentModel', value]); agentModel = value; return { subagent_model: value }; },
  setSubagentReasoningLevel: async (value: string | null) => { writes.push(['reasoning', value]); reasoning = value; return { reasoning_level: value }; },
};
const reads = {
  context: async () => ({ max_context_tokens: contextTokens, max_context_tokens_limit: contextCap }),
  attachment: async () => ({ attachment_max_tokens: attachmentTokens === 0 ? 0 : Math.min(attachmentTokens, Math.floor(contextTokens * 0.9)) }),
  desktopBrowser: async () => ({ ...browser }),
  memoryPreferences: async () => ({ preferences: { ...memory } }), ui: async () => ({ settings: { ...ui } }),
  models: async () => ({ models: modelCatalog, auto_reasoning_levels: ['high'] }),
  agentModel: async () => ({ subagent_model: agentModel }), agentReasoning: async () => ({ reasoning_level: reasoning }),
};
const module: any = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/renderer/lib/theme-settings-sections.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: module.exports, window: { electronAPI: {
  localVoicePackageStatus: async (id: string) => {
    queriedVoicePackages.add(id);
    return { installed: installedVoicePackages.has(id) };
  },
  speechModelStatus: async () => ({ gigaam: { installed: gigaInstalled }, local: { installed: true },
    'gigaam-multi': { installed: multiInstalled, runtimeAvailable: multiRuntimeAvailable } }),
  getDesktopBrowserSettings: async () => ({ ...browser }), setDesktopBrowserSettings: async (value: any) => { writes.push(['browser', value]); browser = value; return { ...browser }; },
} }, require: (name: string) => {
  if (name === './api') return api;
  if (name === './settings-service') return { settingsReads: reads };
  if (name === './settings-fields') return { settingsFields };
  if (name === './settings-field-keys') return { SECTION_SETTING_KEYS };
  if (name === './app-settings') return { saveAppUiSettings: async (patch: any) => { writes.push(['ui', patch]); ui = { ...ui, ...patch }; return { settings: { ...ui } }; } };
  if (name.endsWith('/i18n')) return { default: { resolvedLanguage: 'en' } };
  if (name === './tts') return { fetchLocalTtsModels: async () => voices.filter(model => model.id !== 'builtin'), fetchRemoteTtsProviders: async () => { if (offline) throw new Error('offline'); return []; }, getTtsModels: () => voices,
    supportsParallelSpeech: () => false, isServerSpeechModel: () => false,
    isLocalTtsModel: (id: string) => voices.some(model => model.id === id),
    isLocalSpeechEngine: (id: string) => speechCatalog.isLocalSpeechId(id) || id === fixturePackageId,
    getTtsSettings: () => ({ ...tts }), setTtsSettings: (value: any) => { writes.push(['tts', { ...value }]); tts = value; },
    ttsStopPreview: () => {}, ttsPreview: async (_model: string, _voice: string, options: any) => {
      if (previewFailure) throw new Error('preview failure'); previewSignal = options.signal; previewedVoice = [_model, _voice];
      await new Promise<void>(resolve => options.signal.addEventListener('abort', () => resolve(), { once: true }));
    } };
  if (name === './speechRecognition') return {
    getDictationWarmOnStartup: () => dictationWarmOnStartup,
    setDictationWarmOnStartup: (enabled: boolean) => { dictationWarmOnStartup = enabled; },
    getDictationLanguageOptions: (source: string) => ({ local: ['ja', 'ru'], 'gigaam-multi': ['fr', 'kk'], server: ['ru'] }[source as 'local'] ?? []).map(value => ({ value, label: value })),
    getSpeechRecognitionLanguage: (source = recognitionSource) => recognitionLanguages[source] ?? 'auto', getSpeechRecognitionSource: () => recognitionSource,
    setSpeechRecognitionLanguage: (value: string, source = recognitionSource) => { recognitionLanguages[source] = value; writes.push(['language', source, value]); },
    setSpeechRecognitionSource: (value: string) => { recognitionSource = value; writes.push(['source', value]); } };
  if (name.endsWith('/local-speech-catalog')) return { ...speechCatalog, isDownloadableSpeechId };
  if (name.endsWith('/wakeword-config')) return { WAKE_WORD_CHOICES };
  if (name === './wakeWordToggle') return { getWakeWordEnabled: () => wakeEnabled, getWakeWordConfig: () => wake,
    setWakeWordEnabled: (value: boolean) => { writes.push(['wakeEnabled', value]); wakeEnabled = value; },
    setWakeWordConfig: (value: any) => { writes.push(['wakeConfig', value]); wake = value; } };
  throw new Error(name);
} });
const sections = module.exports.createThemeSettingsSections({ client: {
  fetchQuery: async ({ queryFn }: any) => queryFn(), setQueryData: (...args: any[]) => cache.push(args), invalidateQueries: async () => {},
}, base: 'fixture', userId: 4, current: () => active, t, patchUser: (patch: any) => patches.push(patch) });
const controller = new ThemeSettingsController({ catalog: { groups: [], sections: Object.keys(sections).map(id => ({ id, groupId: '', label: id, mode: 'hybrid' })) },
  sections, search: () => [], error: (code: string) => code });
const action = (action: string, sectionId: string, extras: any = {}) => controller.handle({ type: 'settingsAction', action, sectionId, editorId: controller.getState().editor?.id, ...extras });
const edit = (section: string, fieldId: string, value: any) => action('edit', section, { fieldId, value });
const field = (id: string) => controller.getState().editor.fields.find((field: any) => field.id === id);

await action('open', 'memory'); assert.equal(field('resultLimit').value, 'automatic'); await edit('memory', 'resultLimit', '15'); await edit('memory', 'automaticMemory', true); await action('save', 'memory');
assert.equal(memory.result_limit, 15); assert.equal(memory.automatic_memory, true);
await edit('memory', 'resultLimit', '21'); assert.ok(field('resultLimit').error); await action('discard', 'memory');
await edit('memory', 'resultLimit', 'automatic'); await action('save', 'memory'); assert.equal(memory.result_limit, null);
await action('open', 'browser'); assert.equal(field('autoOpen').value, false); await edit('browser', 'autoOpen', true); await edit('browser', 'humanTyping', false); await action('save', 'browser');
assert.equal(ui.browser_confirm_open, false); assert.equal(ui.browser_confirm_click, true); assert.equal(ui.browser_human_typing, false); assert.equal(ui.show_tokens, true);
assert.ok(field('autoFill').help.includes(t('settings.browser.sensitiveFieldsNote')));

const beforeVoice = writes.length; await action('open', 'voice'); assert.equal(writes.length, beforeVoice);
const voiceOption=field('voiceId').options.find((option:any)=>option.value==='ru');
assert.equal(voiceOption.language,'ru');assert.equal(voiceOption.gender,'masculine');
assert.equal(voiceOption.description,'Warm voice');assert.equal(voiceOption.tagline,'Warm guide');
const preview = action('run', 'voice', { actionId: 'previewVoice' });
await new Promise<void>(resolve => setImmediate(resolve));
assert.equal(controller.getState().editor.actions.find((item: any) => item.id === 'previewVoice').active, true);
assert.equal(await action('run', 'voice', { actionId: 'arbitrary' }), false);
await action('run', 'voice', { actionId: 'stopPreview' }); await preview; assert.equal(previewSignal!.aborted, true); assert.equal(writes.length, beforeVoice);
const editingPreview = action('run', 'voice', { actionId: 'previewVoice' }); await new Promise<void>(resolve => setImmediate(resolve)); await edit('voice', 'volume', 0.4); await editingPreview;
assert.equal(previewSignal!.aborted, true); await action('discard', 'voice');
previewFailure = true; assert.equal(await action('run', 'voice', { actionId: 'previewVoice' }), false); assert.equal(controller.getState().editor.error, 'action'); previewFailure = false;
await edit('voice', 'wakeEnabled', true); await edit('voice', 'wake_alexa', false);
assert.ok(field('wake_alexa').error); assert.equal(await action('save', 'voice'), false);
await edit('voice', 'wake_hey_jarvis', true); await action('save', 'voice'); assert.equal(wakeEnabled, true); assert.equal(wake.words.join(','), 'hey_jarvis');
assert.equal(writes.find(([id]) => id === 'wakeEnabled')[1], true);
assert.equal(field('recognitionSource').options.find((option: any) => option.value === 'server').disabled, false);
assert.equal(field('recognitionSource').options.find((option: any) => option.value === 'gigaam').disabled, true);
gigaInstalled = true; await action('reload', 'voice');
await edit('voice', 'recognitionSource', 'gigaam');
assert.equal(await action('save', 'voice'), true);
assert.equal(recognitionSource, 'gigaam');
assert.equal(field('recognitionLanguage').visible, false);
const multiOption = () => field('recognitionSource').options.find((option: any) => option.value === 'gigaam-multi');
assert.equal(multiOption().disabled, true, 'multilingual package needs to be installed');
multiInstalled = true; multiRuntimeAvailable = false; await action('reload', 'voice');
assert.equal(multiOption().disabled, true, 'multilingual package needs its runtime');
multiRuntimeAvailable = true; await action('reload', 'voice');
await edit('voice', 'recognitionSource', 'gigaam-multi');
assert.equal(field('recognitionLanguage').value, 'fr');
assert.equal(field('recognitionLanguage').options.some((option: any) => option.value === 'kk'), true);
assert.equal(field('recognitionLanguage').options.some((option: any) => option.value === 'ja'), false);
await edit('voice', 'recognitionLanguage', 'kk');
assert.equal(await action('save', 'voice'), true);
assert.equal(recognitionSource, 'gigaam-multi');
assert.equal(recognitionLanguages['gigaam-multi'], 'kk');
await edit('voice', 'recognitionSource', 'local');
assert.equal(field('recognitionLanguage').value, 'ja');
await action('save', 'voice');
assert.equal(recognitionLanguages.local, 'ja');
assert.equal(field('dictationWarmOnStartup').visible, true);
assert.equal(field('dictationWarmOnStartup').value, false);
await edit('voice', 'dictationWarmOnStartup', true);
assert.equal(dictationWarmOnStartup, false);
await action('save', 'voice');
assert.equal(dictationWarmOnStartup, true);
await edit('voice', 'recognitionSource', 'server');
assert.equal(field('dictationWarmOnStartup').visible, false);
await action('discard', 'voice');
await edit('voice', 'modelId', 'builtin'); assert.equal(field('voiceId').value, 'en'); assert.equal(tts.modelId, 'piper');
await action('save', 'voice'); assert.equal(tts.modelId, 'builtin'); assert.equal(tts.voiceId, 'en');
assert.ok(writes.filter(([id]) => id === 'tts').every(([, value]) => value.modelId === 'builtin' && value.voiceId === 'en'), 'never save an incompatible model/voice pair');
await edit('voice', 'volume', '0.35'); await action('save', 'voice'); assert.equal(tts.volume, 0.35);
await edit('voice', 'recognitionSource', 'server'); available = false;
assert.equal(await action('save', 'voice'), false, 'server availability is rechecked before persisting'); assert.equal(recognitionSource, 'local');
await action('discard', 'voice'); await action('reload', 'voice');
tts.modelId = 'removed-provider'; tts.voiceId = 'removed-voice'; await action('reload', 'voice');
assert.equal(field('modelId').value, 'removed-provider'); assert.equal(field('modelId').error, null);
await edit('voice', 'sfxVolume', 0.5); await action('save', 'voice'); assert.equal(tts.sfxVolume, 0.5); assert.equal(tts.modelId, 'removed-provider', 'reading/volume changes do not replace unavailable saved voices');
offline = true; await action('reload', 'voice'); await edit('voice', 'volume', 0.4); assert.equal(await action('save', 'voice'), true); assert.equal(tts.volume, 0.4, 'local voice settings work when the remote catalog fails');

const kittenOption = (id: string) => field('modelId').options.find((option: any) => option.value === id);
for (const id of KITTEN_MODEL_IDS) assert.equal(kittenOption(id).disabled, id !== 'kitten-nano');
assert.equal(kittenOption('chimera').disabled, false, 'available bundled engines do not need a package');
assert.equal(kittenOption(fixturePackageId).disabled, true, 'package gating applies beyond Kitten');
const manageLink = () => controller.getState().editor.links.find((link: any) => link.id === 'downloadKitten');
assert.equal(manageLink().label, t('settings.voice.localVoiceManageInNative'));
installedVoicePackages.add('kitten');
await action('reload', 'voice');
assert.equal(kittenOption('kitten').disabled, false);
assert.equal(kittenOption('kitten-nano').disabled, false);
assert.equal(kittenOption('kitten-pico').disabled, true);
await edit('voice', 'modelId', 'kitten-nano');
assert.equal(field('voiceId').value, KITTEN_MODEL_VOICES['kitten-nano'][0].id);
assert.equal(field('voiceId').options.some((option: any) => option.value === 'en:frank'), false);
const nanoPreview = action('run', 'voice', { actionId: 'previewVoice' });
await new Promise<void>(resolve => setImmediate(resolve));
assert.deepEqual([...previewedVoice!], ['kitten-nano', KITTEN_MODEL_VOICES['kitten-nano'][0].id]);
await action('run', 'voice', { actionId: 'stopPreview' });
await nanoPreview;
await action('save', 'voice'); assert.equal(tts.modelId, 'kitten-nano');
installedVoicePackages.add('kitten-pico'); await action('reload', 'voice');
assert.equal(kittenOption('kitten-pico').disabled, false);
await edit('voice', 'modelId', 'kitten-pico');
assert.equal(field('voiceId').options.some((option: any) => option.value === 'en:frank'), true);
installedVoicePackages.delete('kitten-pico');
assert.equal(await action('save', 'voice'), false, 'a stale draft cannot enable an independently removed variant');
assert.equal(tts.modelId, 'kitten-nano'); await action('discard', 'voice');
installedVoicePackages.add(fixturePackageId); await action('reload', 'voice');
await edit('voice', 'modelId', fixturePackageId);
assert.equal(field('voiceId').value, 'fixture-ru');
installedVoicePackages.delete(fixturePackageId);
assert.equal(await action('run', 'voice', { actionId: 'previewVoice' }), false, 'preview rechecks the selected package');
assert.equal(await action('save', 'voice'), false, 'a downloadable engine cannot be saved after removal');
await action('discard', 'voice');

const originalCatalog = voices;
voices = voices.filter(model => ![fixturePackageId, 'kitten-pico'].includes(model.id));
queriedVoicePackages.clear();
await action('reload', 'voice');
assert.equal(manageLink(), undefined, 'absent runtime packages do not prompt downloads');
assert.deepEqual([...queriedVoicePackages], ['piper', 'kitten']);
voices = originalCatalog;
await edit('voice', 'modelId', 'piper'); await action('save', 'voice');
installedVoicePackages.delete('piper');
await action('reload', 'voice');
assert.equal(field('modelId').value, 'piper', 'a removed saved package stays selected');
assert.equal(field('voiceId').value, 'ru');
assert.equal(field('modelId').error, null);
assert.equal(controller.getState().editor.actions.find((item: any) => item.id === 'previewVoice').disabled, true);
await edit('voice', 'sfxVolume', 0.6); assert.equal(await action('save', 'voice'), true);
assert.equal(tts.modelId, 'piper');
installedVoicePackages.add('piper'); await action('reload', 'voice');
assert.equal(field('warmOnStartup').visible, true);
assert.equal(field('warmOnStartup').value, false);
await edit('voice', 'warmOnStartup', true);
assert.equal(tts.warmOnStartup, false);
await action('save', 'voice'); assert.equal(tts.warmOnStartup, true);
await edit('voice', 'modelId', 'builtin');
assert.equal(field('warmOnStartup').visible, false);
await action('save', 'voice'); assert.equal(tts.warmOnStartup, true);

await action('open', 'account'); assert.equal(field('name').type, 'text'); assert.equal(field('timezone').value, 'auto');
await edit('account', 'name', '  After  '); await edit('account', 'timezone', '5.75');
await action('save', 'account'); assert.equal(user.name, 'After'); assert.equal(user.timezone_offset, 5.75); assert.equal(user.timezone_confirmed, true);
await edit('account', 'name', ''); assert.ok(field('name').error); await action('discard', 'account');
await edit('account', 'name', 'My draft'); user.name = 'External'; assert.equal(await action('save', 'account'), false); assert.equal(field('name').value, 'My draft'); await action('discard', 'account');

await action('open', 'limits'); await edit('limits', 'contextTokens', 10000); assert.equal(field('attachmentTokens').max, 9000);
assert.equal(await action('save', 'limits'), true); assert.equal(field('attachmentTokens').value, 9000, 'refresh dependent effective values after context reduction');
await edit('limits', 'contextTokens', 20000); await edit('limits', 'attachmentTokens', 17000); assert.equal(await action('save', 'limits'), true);
assert.equal(attachmentTokens, 17000); await edit('limits', 'attachmentTokens', 0); await action('save', 'limits'); assert.equal(field('attachmentTokens').value, 0);
await edit('limits', 'desktopSearch', false); await edit('limits', 'browserConcurrency', 4); await action('save', 'limits');
assert.equal(browser.searchEnabled, false); assert.equal(browser.readerEnabled, true); assert.equal(browser.concurrency, 4);
await edit('limits', 'contextTokens', 30000); contextCap = 25000; const writeCount = writes.length;
assert.equal(await action('save', 'limits'), false); assert.equal(writes.length, writeCount, 'changed server cap prevents stale draft writes'); await action('discard', 'limits');

await action('open', 'agents'); await edit('agents', 'model', 'simple'); assert.equal(field('reasoning').value, ''); await action('save', 'agents');
assert.equal(agentModel, 'simple'); assert.equal(reasoning, null);
await edit('agents', 'model', 'smart'); await edit('agents', 'reasoning', 'high'); modelCatalog = modelCatalog.filter(model => model.id !== 'smart');
assert.equal(await action('save', 'agents'), false, 'model catalog is revalidated'); await action('discard', 'agents');
active = false; assert.equal(await action('reload', 'agents'), false); assert.equal(controller.getState().editor.error, 'load'); controller.dispose();
for (const section of Object.values(sections) as any[]) for (const item of section.groups()) assert.notEqual(item.label, undefined);
console.log('PASS: voice dependencies/availability/offline controls, coherent TTS pairs, wake-word validation, account drafts/timezones/conflicts, changing server caps/budgets, desktop runtime, agents, memory defaults, browser permission semantics and scope guards');
