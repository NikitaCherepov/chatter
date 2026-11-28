import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const {
  parseSettingsRequest,
  validChatPreferences,
  CHAT_PREFERENCE_KEYS,
} = require('../src/main/settings-request-types.ts');
const { parseAppearanceShellAction } = require('../src/main/appearance-shell-types.ts');
const preferences = {
  memory_mode: 'both',
  write_target: 'chat',
  message_search_scope: 'current',
  roleplay_mode: 1,
  prompt_injection_protection: 'automatic',
  automatic_memory_mode: 'automatic',
  memory_result_limit: null,
  persona_override_id: null,
};
const raw = (operation: string, params: any) => ({
  method: 'settings',
  requestId: 'request',
  editorId: 'editor',
  sectionId: 'memory',
  operation,
  params,
});
assert.ok(parseSettingsRequest(raw('getChatSettings', { chatId: 4 })));
assert.equal(parseSettingsRequest(raw('getChatSettings', { chatId: -1 })), null);
assert.ok(validChatPreferences(preferences));
assert.equal(validChatPreferences({ ...preferences, user_id: 2 }), false);
assert.equal(validChatPreferences({ ...preferences, memory_result_limit: 21 }), false);
assert.equal(
  parseSettingsRequest(
    raw('saveChatSettings', { chatId: 4, settings: { ...preferences, persona_override_id: '' } }),
  ),
  null,
);
assert.ok(
  parseAppearanceShellAction({
    type: 'search',
    query: 'test',
    filters: { promptId: -1001, model: null, hasFiles: true },
  }),
);
assert.equal(
  parseAppearanceShellAction({ type: 'search', query: 'test', filters: { hasFiles: 'true' } }),
  null,
);
assert.equal(
  parseAppearanceShellAction({ type: 'search', query: 'test', filters: { userId: 20 } }),
  null,
);

const load = (file: string, modules: Record<string, unknown>, globals: object = {}) => {
  const exports: any = {};
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports,
      require: (name: string) => {
        if (name in modules) return modules[name];
        throw new Error(name);
      },
      ...globals,
    },
  );
  return exports;
};
let active = true,
  delayed: Promise<void> | undefined;
const calls: any[] = [],
  cached: any[] = [],
  events: any[] = [];
const memory: any = {
  4: {
    ...preferences,
    general_space_id: 1,
    chat_space_id: 44,
    user_id: 900,
    user_instructions: 'private text',
    effective: {
      automaticMemory: true,
      resultLimit: 8,
      inheritedResultLimit: 8,
      inheritedAutomaticMemory: true,
      secret: 'omit',
    },
  },
  5: { ...preferences, general_space_id: 1, chat_space_id: 55 },
};
const prompts: any = {
  4: { prompt_id: null, room_enabled: false },
  5: { prompt_id: 3, room_enabled: true },
};
const api = {
  apiFetch: async (url: string, options: any = {}) => {
    calls.push({ url, options });
    if (delayed) await delayed;
    if (url === '/api/v1/prompts')
      return { prompts: [{ id: 1, name: 'Character', description: 'Hint' }], custom_prompts: [] };
    if (url === '/api/v1/memory/personas')
      return {
        personas: [
          {
            id: 2,
            name: 'Player',
            description: 'Profile',
            is_primary: 1,
            is_default: 1,
            image_url: null,
            core_memory: 'private',
          },
        ],
      };
    const match = url.match(/chats\/(\d+)\/(.*)/)!;
    assert.ok(match);
    const id = Number(match[1]),
      p = options.body ? JSON.parse(options.body) : {};
    if (match[2] === 'memory-settings') {
      if (options.method === 'PATCH') Object.assign(memory[id], p);
      return { settings: structuredClone(memory[id]) };
    }
    if (options.method === 'PATCH') Object.assign(prompts[id], p);
    return { settings: structuredClone(prompts[id]) };
  },
};
const { createChatSettingsRequests } = load(
  '../src/renderer/lib/theme-chat-settings.ts',
  { './api': api, '../../main/settings-request-types': { CHAT_PREFERENCE_KEYS } },
  {
    window: { dispatchEvent: (event: any) => events.push(event) },
    CustomEvent: class {
      constructor(
        public type: string,
        public options: any,
      ) {}
    },
  },
);
const handler = createChatSettingsRequests({
  client: {
    setQueryData: (...args: any[]) => cached.push(args),
    invalidateQueries: async (...args: any[]) => cached.push(args),
  },
  base: 'server',
  userId: 1,
  current: () => active,
});
const signal = new AbortController().signal,
  request = (operation: string, params: any) =>
    handler(operation, params, () => true, signal).then((r: any) => r.result);
await assert.rejects(
  request('saveChatSettings', { chatId: 4, settings: preferences }),
  /settings_read_required/,
);
const read = await request('getChatSettings', { chatId: 4 });
assert.equal(read.chatId, 4);
assert.equal(read.settings.user_id, undefined);
assert.equal(read.settings.user_instructions, undefined);
assert.equal(read.settings.effective.secret, undefined);
assert.equal(read.personas[0].core_memory, undefined);
assert.equal(calls.filter((call) => call.options.method === 'PATCH').length, 0, 'read never saves');
memory[4].message_search_scope = 'all'; // Native edit after the draft's original read.
const saved = await request('saveChatSettings', {
  chatId: 4,
  settings: { ...preferences, memory_result_limit: 3, persona_override_id: 2 },
});
assert.equal(saved.settings.memory_result_limit, 3);
assert.equal(
  memory[4].message_search_scope,
  'all',
  'saving changed fields preserves unrelated native edits',
);
assert.equal(memory[5].memory_result_limit, null);
assert.ok(events.some((e) => e.options.detail.chatId === 4));
await request('saveChatPrompt', { chatId: 4, promptId: -1001 });
assert.equal(prompts[4].prompt_id, -1001);
assert.ok(
  cached.some(
    (args) => JSON.stringify(args[0]) === JSON.stringify(['chat-prompt', 'server', 1, 4]),
  ),
);
await request('getChatSettings', { chatId: 5 });
await assert.rejects(
  request('saveChatPrompt', { chatId: 5, promptId: 1 }),
  /room_prompt_managed_by_agents/,
);
let resume!: () => void;
delayed = new Promise((resolve) => (resume = resolve));
const late = request('getChatSettings', { chatId: 4 });
active = false;
resume();
await assert.rejects(late, /settings_scope_changed/);
active = true;
delayed = undefined;

let instruction = 'Original';
const instructionCalls: any[] = [];
const instructionsApi = {
  getPlayerInstructions: async (target: any) => {
    instructionCalls.push(target);
    return { text: instruction, enabled: true, mode: 'both', surveys: [] };
  },
  savePlayerInstructions: async (target: any, text: string, mode: string, expected: string) => {
    assert.equal(expected, instruction);
    instructionCalls.push({ target, mode });
    instruction = text;
  },
  createPlayerSurvey: async (target: any, _brief: any, history: any) => ({
    survey: {
      id: 'survey',
      ...target,
      questionnaire: { id: 'q', title: 'Q', questions: [] },
      include_history: history,
    },
  }),
};
const { createPersonaInstructionRequests } = load(
  '../src/renderer/lib/theme-persona-instructions.ts',
  {
    './player-instructions-api': instructionsApi,
    './message-questionnaires': {
      parseQuestionnaire: (v: any) => v,
      validateQuestionnaireAnswers: () => ({}),
    },
  },
);
const instructions = createPersonaInstructionRequests({
  scope: 'chat',
  requirePersona: () => {},
  validateModel: () => {},
  changed: async () => {},
});
await instructions('getPersonaInstructions', { id: 4 }, () => true, signal);
await instructions(
  'savePersonaInstructions',
  { id: 4, text: 'Chat only', mode: 'off' },
  () => true,
  signal,
);
assert.equal(instruction, 'Chat only');
assert.equal(instructionCalls[0].scope, 'chat');
assert.deepEqual(JSON.parse(JSON.stringify(instructionCalls[1])), {
  target: { scope: 'chat', target_id: 4 },
  mode: 'off',
});
const survey = await instructions(
  'createPersonaSurvey',
  { id: 4, includeHistory: true },
  () => true,
  signal,
);
assert.equal(survey.result.survey.scope, 'chat');
assert.equal(survey.result.survey.include_history, true);
instructionsApi.createPlayerSurvey = async () =>
  ({
    survey: {
      id: 'wrong',
      scope: 'persona',
      target_id: 4,
      questionnaire: { id: 'q', title: 'Q', questions: [] },
    },
  }) as any;
await assert.rejects(
  instructions('createPersonaSurvey', { id: 4 }, () => true, signal),
  /settings_entity_unavailable/,
);
const configs = new Map<any, any>([
  [
    undefined,
    {
      revision: 2,
      settings: { mode: 'enabled', historyMessages: 4, questions: null },
      available: true,
      defaults: [],
      effective: { enabled: true, historyMessages: 4, questions: [] },
    },
  ],
  [
    4,
    {
      revision: 7,
      settings: { mode: 'inherit', historyMessages: null, questions: null },
      available: true,
      defaults: [],
      inherited: { historyMessages: 4, questions: [] },
      effective: { enabled: true, historyMessages: 4, questions: [] },
    },
  ],
]);
const intuitionCalls: any[] = [];
const intuitionApi = {
  getIntuition: async (id: any) => structuredClone(configs.get(id)),
  saveIntuition: async (id: any, settings: any, revision: any) => {
    const data = configs.get(id);
    if (data.revision !== revision) throw new Error('intuition_settings_changed');
    const next = { ...data, settings, revision: revision + 1 };
    configs.set(id, next);
    return next;
  },
  suggestIntuition: async (...args: any[]) => {
    intuitionCalls.push(args);
    return { questions: [] };
  },
};
const { createThemeSettingsRequests } = load('../src/renderer/lib/theme-settings-requests.ts', {
  '../../main/settings-request-types': { settingsOperations: () => [] },
  './settings-core-requests':{createCoreSettingsRequests:()=>({})},
  './settings-automation-requests':{createAutomationSettingsRequests:()=>({})},
  './settings-connections-requests':{createConnectionSettingsRequests:()=>({})},
  './settings-import-requests':{createImportSettingsRequests:()=>({})},
  './theme-profile-settings': { createThemeProfileRequests: () => ({}) },
  './theme-chat-settings': { createChatSettingsRequests: () => () => {} },
  './theme-room-requests': { createChatRoomRequests: () => () => {} },
  './api': {},
  './memory-settings-service': {},
  './intuition-service': intuitionApi,
  './memory-queries': {},
  './appearance-schema': {},
  './appearance-service': {},
  './appearance-runtime': {},
  './appearance-validation': {},
});
const intuition = createThemeSettingsRequests({
  client: {
    fetchQuery: async (q: any) => q.queryFn(),
    setQueryData: (...args: any[]) => cached.push(args),
    invalidateQueries: async () => {},
  },
  base: 'server',
  userId: 1,
  current: () => true,
  t: (key: string) => key,
}).intuition.request;
await intuition('getIntuitionConfig', {}, () => true, signal);
await intuition('getIntuitionConfig', { chatId: 4 }, () => true, signal);
await intuition(
  'saveIntuitionConfig',
  { chatId: 4, settings: { mode: 'disabled', historyMessages: null, questions: null } },
  () => true,
  signal,
);
assert.equal(configs.get(undefined).settings.mode, 'enabled');
assert.equal(configs.get(4).settings.mode, 'disabled');
assert.ok(
  cached.some((args) => JSON.stringify(args[0]) === JSON.stringify(['intuition', 'server', 1, 4])),
);
await intuition(
  'suggestIntuitionQuestions',
  { chatId: 4, brief: 'History', includeHistory: true },
  () => true,
  signal,
);
assert.equal(intuitionCalls[0][0], 4);
assert.equal(intuitionCalls[0][2], true);
configs.get(4).revision++;
await assert.rejects(
  intuition(
    'saveIntuitionConfig',
    { chatId: 4, settings: configs.get(4).settings },
    () => true,
    signal,
  ),
  /intuition_settings_changed/,
);
await assert.rejects(
  intuition(
    'saveIntuitionConfig',
    { chatId: 4, settings: configs.get(4).settings },
    () => true,
    signal,
  ),
  /settings_read_required/,
);
await intuition(
  'saveIntuitionConfig',
  { settings: { mode: 'enabled', historyMessages: 5, questions: null } },
  () => true,
  signal,
);
assert.equal(configs.get(undefined).settings.historyMessages, 5);
console.log(
  'PASS: typed filters/preferences, native per-chat reads and explicit writes, public DTOs, room restrictions, cache/events, stale scope rejection, chat instruction modes/history and survey target isolation',
);
