import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const {
  parseSettingsRequest,
  settingsOperations,
} = require('../src/main/settings-request-types.ts');
const raw = (operation: string, params: object) => ({
  method: 'settings',
  requestId: 'room',
  editorId: 'editor',
  sectionId: 'memory',
  operation,
  params,
});
for (const operation of ['getChatRoom', 'createChatRoom']) {
  assert(parseSettingsRequest(raw(operation, { chatId: 4 })));
  assert.equal(parseSettingsRequest(raw(operation, { chatId: -1 })), null);
}
assert(parseSettingsRequest(raw('addRoomAgent', { chatId: 4, promptId: -1001, name: 'Guest' })));
assert.equal(
  parseSettingsRequest(raw('updateRoomAgent', { chatId: 4, agentId: 2, fields: { user_id: 9 } })),
  null,
);
assert.equal(
  parseSettingsRequest(raw('updateRoomAgent', { chatId: 4, agentId: 2, fields: {} })),
  null,
);
assert.equal(
  parseSettingsRequest(raw('configureChatRoom', { chatId: 4, settings: { next_agent_id: '2' } })),
  null,
);
assert.equal(parseSettingsRequest(raw('runRoomAgents', { chatId: 4, agentIds: [2, 2] })), null);
assert.equal(parseSettingsRequest(raw('removeRoomAgent', { chatId: 4, agentId: 2 })), null);
assert(parseSettingsRequest(raw('removeRoomAgent', { chatId: 4, agentId: 2, confirmed: true })));
const descriptors = settingsOperations('memory', (key: string) => key);
for (const id of ['createChatRoom', 'addRoomAgent', 'updateRoomAgent', 'configureChatRoom'])
  assert.equal(descriptors.find((d: any) => d.id === id).requiresGesture, false);
assert.equal(descriptors.find((d: any) => d.id === 'runRoomAgents').requiresGesture, true);
let active = true,
  operationActive = true;
const calls: any[] = [],
  events: any[] = [],
  invalidations: any[] = [];
let room: any = {
  enabled: false,
  response_mode: 'manual',
  auto_respond: true,
  next_agent_id: null,
  agents: [],
  members: [{ user_id: 1, name: 'Owner', role: 'admin' }],
};
const api = {
  apiFetch: async (url: string, options: any = {}) => {
    calls.push({ url, ...options });
    if (options.method === 'POST' && url.endsWith('/room')) room.enabled = true;
    if (url.endsWith('/agents') && options.method === 'POST') {
      const data = JSON.parse(options.body);
      room.agents.push({
        id: 2,
        name: data.name ?? 'Guest',
        source_prompt_id: data.prompt_id,
        prompt_content: 'Original',
        owner_user_id: 1,
        access: 'private',
      });
    }
    if (url.endsWith('/agents/2') && options.method === 'PATCH')
      Object.assign(room.agents[0], JSON.parse(options.body));
    if (url.endsWith('/settings')) Object.assign(room, JSON.parse(options.body));
    return url.endsWith('/run') ? { ok: true } : { room: structuredClone(room) };
  },
};
const exports: any = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(new URL('../src/renderer/lib/theme-room-requests.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
  {
    exports,
    require: (name: string) => {
      if (name === './api') return api;
      throw Error(name);
    },
    window: { dispatchEvent: (event: any) => events.push(event) },
    CustomEvent: class {
      constructor(
        public type: string,
        public init: any,
      ) {}
    },
  },
);
const context = {
  client: { invalidateQueries: (key: any) => invalidations.push(key) },
  base: 'server',
  userId: 1,
  current: () => active,
};
const handle = exports.createChatRoomRequests(context);
const invoke = (op: string, p: any = { chatId: 4 }) =>
  handle(op, p, () => operationActive, new AbortController().signal);
await assert.rejects(invoke('createChatRoom'), /settings_read_required/);
let result = await invoke('getChatRoom');
assert.equal(result.result.room.enabled, false);
result = await invoke('createChatRoom');
result.afterReply();
assert.equal(events[0].type, 'chatter:chat-room-changed');
result = await invoke('addRoomAgent', { chatId: 4, promptId: 12, name: 'Bartender' });
result.afterReply();
assert.equal(result.result.room.agents[0].canEdit, true);
result = await invoke('updateRoomAgent', {
  chatId: 4,
  agentId: 2,
  fields: { prompt_content: 'Inside the bar' },
});
assert.equal(result.result.room.agents[0].prompt_content, 'Inside the bar');
assert(
  calls.some((call) => call.url === '/api/v1/chats/4/room/agents/2' && call.method === 'PATCH'),
);
assert(
  calls.every((call) => !call.url.includes('/prompts/')),
  'agent prompt edits never mutate source prompts',
);
result = await invoke('configureChatRoom', { chatId: 4, settings: { next_agent_id: 2 } });
assert.equal(result.result.room.next_agent_id, 2);
assert.equal((await invoke('runRoomAgents', { chatId: 4, agentIds: [2] })).result.ok, true);
await assert.rejects(
  invoke('runRoomAgents', { chatId: 4, agentIds: [999] }),
  /settings_entity_unavailable/,
);
const privateRoom = exports.publicChatRoom(
  {
    ...room,
    members: [{ user_id: 3, name: 'Member', role: 'member' }],
    agents: [{ ...room.agents[0], owner_user_id: 99, access: 'private', prompt_content: 'Secret' }],
  },
  4,
  3,
);
assert.equal(privateRoom.agents[0].canEdit, false);
assert.equal(privateRoom.agents[0].canRun, false);
assert.equal('prompt_content' in privateRoom.agents[0], false);
room.agents[0].owner_user_id = 99;
room.members = [{ user_id: 1, name: 'Former owner', role: 'member' }];
await assert.rejects(
  invoke('updateRoomAgent', { chatId: 4, agentId: 2, fields: { name: 'No' } }),
  /settings_entity_unavailable/,
  'revoked access is rechecked before writing',
);
active = false;
await assert.rejects(invoke('getChatRoom'), /settings_scope_changed/);
const count = events.length;
result.afterReply?.();
assert.equal(events.length, count);
active = true;
operationActive = false;
await assert.rejects(invoke('addRoomAgent', { chatId: 4, promptId: 12 }), /settings_scope_changed/);
console.log(
  'PASS: native room validators, async creation/character workflows, paid-run gesture metadata, access projection, scoped writes, native refresh and per-agent prompt edits',
);

// The headless hook must retain target identity across navigation and async completion.
const { SettingsTask } = require('../src/interactive/settings-store.ts');
let state: any = { scopeId: 'one', activeChatId: 4 };
let refs: any[] = [],
  refIndex = 0;
const tasks = new Map(),
  resources = new Map();
let finish: ((v: any) => void) | undefined;
const pending = new Promise((resolve) => (finish = resolve)),
  hookCalls: any[] = [];
const nativeApi: any = {
  getChatRoom: async ({ chatId }: any) => ({ chatId, room: { chatId, agents: [], members: [] } }),
  addRoomAgent: ({ chatId, promptId }: any) => {
    hookCalls.push([chatId, promptId]);
    return pending;
  },
  runRoomAgents: async (p: any) => {
    hookCalls.push(['run', p.chatId]);
    return { ok: true };
  },
};
const hookExports: any = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(new URL('../src/interactive/chat-settings-sdk.ts', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    },
  ).outputText,
  {
    exports: hookExports,
    require: (name: string) => {
      if (name === 'react')
        return {
          useRef: (value: any) => {
            const i = refIndex++;
            return refs[i] ?? (refs[i] = { current: value });
          },
          useEffect: () => {},
        };
      if (name === './chatter-state') return { useChatterState: () => ({...state,conversation:{viewId:'main',chatId:state.activeChatId}}) };
      if (name === '../main/settings-request-types') return {};
      if (name === './settings-sdk')
        return {
          useSettingsApi: () => nativeApi,
          useSettingsSection: () => ({ ready: true, loading: false }),
          useSettingsQuery: (_s: string, key: string) => {
            if (!resources.has(key)) {
              const id = Number(key.split(':').at(-1));
              resources.set(key, {
                data: { chatId: id, room: { chatId: id, agents: [], members: [] } },
                loading: false,
                error: null,
                receive(value: any) {
                  this.data = value;
                },
                reload: async () => {},
                clearError: () => {},
              });
            }
            return resources.get(key);
          },
          useSettingsTask: (_s: string, key: string) => {
            if (!tasks.has(key)) tasks.set(key, new SettingsTask(() => true));
            const task = tasks.get(key);
            return {
              ...task.getSnapshot(),
              run: (...args: any[]) => task.run(...args),
              clearError: task.clearError,
            };
          },
        };
      throw Error(name);
    },
  },
);
const render = () => {
  refIndex = 0;
  return hookExports.useChatRoom();
};
let hook = render();
assert.equal(hook.chatId, 4);
const oldAdd = hook.add;
const work = hook.add(12);
assert.deepEqual(
  hookCalls,
  [[4, 12]],
  'a known target invokes mutation without an unrelated await',
);
state = { scopeId: 'one', activeChatId: 5 };
render();
finish?.({ chatId: 4, room: { chatId: 4, agents: [{ id: 9 }], members: [] } });
assert.equal((await work).ok, false);
assert.equal(resources.get('chat-room:5').data.room.agents.length, 0);
assert.equal((await oldAdd(99)).ok, false);
assert.equal(hookCalls.length, 1, 'stale callbacks cannot write into a different selected chat');
hook = render();
const running = hook.run([2]);
assert.deepEqual(hookCalls.at(-1), ['run', 5], 'manual run keeps initial user activation');
assert.equal((await running).ok, true);
state = { scopeId: 'two', activeChatId: 5 };
render();
assert.equal((await hook.run([2])).ok, false, 'callbacks from another account are rejected');
console.log(
  'PASS: headless room controller preserves chat/account ownership, rejects late results and keeps manual-run activation',
);

// Invitation controllers reuse the same task lifecycle and preserve activation on writes.
refs = [];
state = { scopeId: 'three', activeChatId: 5 };
const renderInvitation = () => {
  refIndex = 0;
  return hookExports.useRoomInvitation();
};
Object.assign(nativeApi, {
  getRoomInviteInfo: async ({ invite }: any) => {
    hookCalls.push(['inspect', invite]);
    return { chatId: 5, title: 'Room', inviterName: 'Owner' };
  },
  joinRoomInvite: async (params: any) => {
    hookCalls.push(['join', params]);
    return { chatId: 5, room: { chatId: 5, agents: [], members: [] } };
  },
  createRoomInvite: async ({ chatId }: any) => {
    hookCalls.push(['invite', chatId]);
    return { chatId, invites: [{ token: 'abc' }], invite: { token: 'abc' } };
  },
  revokeRoomInvite: async ({ chatId, token }: any) => {
    hookCalls.push(['revoke', chatId, token]);
    return { chatId, invites: [] };
  },
});
let invitation = renderInvitation();
assert.equal(invitation.ready, true);
assert.equal((await invitation.inspect('token')).ok, true);
invitation = renderInvitation();
assert.equal(invitation.info.title, 'Room');
const joining = invitation.join('token', true, false);
assert.equal(hookCalls.at(-1)[0], 'join', 'join reaches bridge during initial activation');
assert.equal(hookCalls.at(-1)[1].open, false);
assert.equal((await joining).ok, true);
state = { scopeId: 'four', activeChatId: 5 };
renderInvitation();
const beforeStale = hookCalls.length;
assert.equal((await invitation.join('token', true)).ok, false);
assert.equal(
  hookCalls.length,
  beforeStale,
  'stale invitation callback cannot join on another account',
);
refs = [];
resources.get('chat-room:5').data.room.canManage = true;
const renderInvites = () => {
  refIndex = 0;
  return hookExports.useRoomInvites();
};
let invites = renderInvites();
const creatingInvite = invites.create();
assert.deepEqual(hookCalls.at(-1), ['invite', 5], 'invite creation preserves initial activation');
assert.equal((await creatingInvite).ok, true);
invites = renderInvites();
assert.equal(invites.items[0].token, 'abc');
assert.equal((await invites.revoke('abc', true)).ok, true);
assert.equal(renderInvites().items.length, 0);
const oldCreateInvite = invites.create;
state = { scopeId: 'four', activeChatId: 6 };
renderInvites();
assert.equal((await oldCreateInvite()).ok, false);
console.log(
  'PASS: invitation hooks expose ready/data, preserve gesture entry and reject stale account/chat callbacks',
);
