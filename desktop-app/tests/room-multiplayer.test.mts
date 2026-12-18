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
const raw = (operation: string, params: any) => ({
  method: 'settings',
  sectionId: 'memory',
  editorId: 'editor',
  requestId: 'test',
  operation,
  params,
});
for (const op of [
  'joinRoomInvite',
  'revokeRoomInvite',
  'removeRoomMember',
  'leaveChatRoom',
  'deleteChatRoom',
]) {
  const params = { chatId: 4, userId: 2, invite: 'a'.repeat(36), token: 'a'.repeat(36) };
  assert.equal(parseSettingsRequest(raw(op, params)), null);
  assert(parseSettingsRequest(raw(op, { ...params, confirmed: true })));
  const descriptor = settingsOperations('memory', (s: string) => s).find((d: any) => d.id === op);
  assert(descriptor.requiresGesture && descriptor.requiresConfirmation);
}
assert.equal(parseSettingsRequest(raw('orderRoomMembers', { chatId: 4, ids: [1, 1] })), null);
assert.equal(parseSettingsRequest(raw('orderRoomAgents', { chatId: 4, ids: ['1'] })), null);
const token = 'a'.repeat(36),
  base = 'https://room.example';
let revoked = false;
const calls: any[] = [],
  events: any[] = [],
  opened: any[] = [];
let room: any = {
  enabled: true,
  response_mode: 'manual',
  auto_respond: true,
  next_agent_id: 10,
  agents: [
    {
      id: 10,
      name: 'Bartender',
      source_prompt_id: 10,
      owner_user_id: 1,
      sort_order: 0,
      prompt_content: 'Private',
      access: 'private',
    },
  ],
  members: [
    {
      user_id: 1,
      name: 'Owner',
      role: 'admin',
      response_mode: 'manual',
      auto_respond: true,
      next_agent_id: 10,
      sort_order: 0,
      joined_at: 'today',
    },
    {
      user_id: 2,
      name: 'Guest',
      role: 'member',
      response_mode: 'round',
      auto_respond: false,
      next_agent_id: null,
      sort_order: 1,
      joined_at: 'today',
    },
  ],
};
const invite = { token, chat_id: 4, created_by: 1, created_at: 100, expires_at: 1000 };
const api = {
  buildRoomInviteLink: (v: any, b: string) =>
    'chatter://join-room?server=' + encodeURIComponent(b) + '&token=' + v.token,
  apiFetch: async (url: string, options: any = {}) => {
    calls.push({ url, ...options });
    if (url.startsWith('/api/v1/room-invites/')) {
      if (revoked) throw Error('invite_not_found');
      if (options.method === 'POST') {
        if (!room.members.some((m: any) => m.user_id === 3))
          room.members.push({ user_id: 3, name: 'New', role: 'member' });
        return { chat_id: 4, room: structuredClone(room) };
      }
      return { chat_id: 4, title: 'Bar', inviter_name: 'Owner' };
    }
    if (url.endsWith('/invites') && options.method === 'POST') return { invite };
    if (url.includes('/invites/') && options.method === 'DELETE') {
      revoked = true;
      return { ok: true };
    }
    if (url.endsWith('/invites')) return { invites: revoked ? [] : [invite] };
    if (url.endsWith('/leave')) return { ok: true };
    if (url.endsWith('/members/2') && options.method === 'DELETE') {
      room.members = room.members.filter((m: any) => m.user_id !== 2);
      return { ok: true };
    }
    if (url.endsWith('/members/order')) {
      const ids = JSON.parse(options.body).member_ids;
      room.members.sort((a: any, b: any) => ids.indexOf(a.user_id) - ids.indexOf(b.user_id));
    }
    if (url.endsWith('/room') && options.method === 'DELETE') {
      room.enabled = false;
      room.members = [];
    }
    return { room: structuredClone(room) };
  },
};
const exported: any = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(new URL('../src/renderer/lib/theme-room-requests.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText,
  {
    exports: exported,
    URL,
    require: (name: string) => {
      if (name === './api') return api;
      throw Error(name);
    },
    window: { dispatchEvent: (e: any) => events.push(e) },
    CustomEvent: class {
      constructor(
        public type: string,
        public init: any,
      ) {}
    },
  },
);
const link = api.buildRoomInviteLink(invite, base);
assert.equal(exported.resolveRoomInviteToken(link, base), token);
assert.equal(exported.resolveRoomInviteToken(token, base), token);
for (const bad of [
  'https://room.example/?token=' + token,
  'chatter://other?server=' + base + '&token=' + token,
  'chatter://join-room?server=' + base + '&server=' + base + '&token=' + token,
  'chatter://user@join-room?server=' + base + '&token=' + token,
])
  assert.throws(() => exported.resolveRoomInviteToken(bad, base), /room_invite_invalid/);
assert.throws(
  () => exported.resolveRoomInviteToken(link, 'https://other.example'),
  /room_invite_wrong_server/,
);
let active = true;
const context = (userId: number) => ({
  client: { invalidateQueries: () => {} },
  base,
  userId,
  current: () => active,
  chatCreated: (...args: any[]) => opened.push(args),
});
const owner = exported.createChatRoomRequests(context(1)),
  guest = exported.createChatRoomRequests(context(2)),
  newcomer = exported.createChatRoomRequests(context(3));
const call = (handler: any, op: string, p: any = { chatId: 4 }) =>
  handler(op, p, () => true, new AbortController().signal);
await assert.rejects(
  call(newcomer, 'joinRoomInvite', { invite: link, confirmed: true }),
  /settings_read_required/,
);
const info = await call(newcomer, 'getRoomInviteInfo', { invite: link });
assert.equal(info.result.title, 'Bar');
assert.equal(room.members.length, 2, 'inspection never joins');
const joined = await call(newcomer, 'joinRoomInvite', {
  invite: link,
  confirmed: true,
  open: false,
});
joined.afterReply();
assert.equal(room.members.length, 3);
assert.deepEqual(opened, [[4, false]]);
await call(owner, 'getChatRoom');
await call(guest, 'getChatRoom');
const own = await call(owner, 'getChatRoom');
assert.equal(own.result.room.canManage, true);
assert.equal(own.result.room.canLeave, false);
assert.equal(own.result.room.members[1].canRemove, true);
const member = await call(guest, 'getChatRoom');
assert.equal(member.result.room.canLeave, true);
assert.equal(member.result.room.members[1].isSelf, true);
assert.equal(member.result.room.members[1].response_mode, 'round');
assert.equal(member.result.room.agents[0].ownerUserId, 1);
assert(!('prompt_content' in member.result.room.agents[0]));
for (const op of ['listRoomInvites', 'createRoomInvite', 'deleteChatRoom', 'orderRoomMembers'])
  await assert.rejects(
    call(guest, op, { chatId: 4, ids: [1, 2, 3] }),
    /settings_entity_unavailable/,
  );
await assert.rejects(
  call(owner, 'leaveChatRoom', { chatId: 4, confirmed: true }),
  /owner_cannot_leave/,
);
await assert.rejects(
  call(owner, 'removeRoomMember', { chatId: 4, userId: 1, confirmed: true }),
  /settings_entity_unavailable/,
);
await assert.rejects(
  call(owner, 'deleteChatRoom', { chatId: 4, confirmed: true }),
  /room_has_agents/,
);
await assert.rejects(
  call(owner, 'orderRoomMembers', { chatId: 4, ids: [1, 2] }),
  /settings_entity_unavailable/,
);
const sorted = await call(owner, 'orderRoomMembers', { chatId: 4, ids: [3, 2, 1] });
assert.deepEqual([...sorted.result.room.members.map((m: any) => m.user_id)], [3, 2, 1]);
const created = await call(owner, 'createRoomInvite');
assert.equal(created.result.invite.link, link);
const removed = await call(owner, 'removeRoomMember', { chatId: 4, userId: 2, confirmed: true });
removed.afterReply();
assert(!removed.result.room.members.some((m: any) => m.user_id === 2));
await call(owner, 'revokeRoomInvite', { chatId: 4, token, confirmed: true });
assert.equal((await call(owner, 'listRoomInvites')).result.invites.length, 0);
await assert.rejects(
  call(newcomer, 'joinRoomInvite', { invite: link, confirmed: true }),
  /invite_not_found/,
);
const left = await call(newcomer, 'leaveChatRoom', { chatId: 4, confirmed: true });
left.afterReply();
assert.equal(events.at(-1).init.detail.left, true);
assert.equal(events.at(-1).init.detail.membershipChanged, true);
room.agents = [];
const deleted = await call(owner, 'deleteChatRoom', { chatId: 4, confirmed: true });
assert.equal(deleted.result.room.enabled, false);
deleted.afterReply();
room.enabled = true;
room.members = [{ user_id: 1, name: 'Owner', role: 'member' }];
await assert.rejects(
  call(owner, 'listRoomInvites'),
  /settings_entity_unavailable/,
  'revoked admin access is read fresh',
);
active = false;
const before = calls.length;
await assert.rejects(call(owner, 'getRoomInviteInfo', { invite: link }), /settings_scope_changed/);
assert.equal(calls.length, before);
console.log(
  'PASS: multiplayer SDK invite inspection/join/revocation, current-server URL binding, native permissions, owner protection, complete queue ordering, leave cleanup, room-only deletion and stale-account rejection',
);
