export const THEME_ROOMS_GUIDE = `# Shared chat rooms and characters

Use useChatRoom() from @chatter/ui for the current chat, or useChatRoom(chatId) for an explicit
accessible chat. This reuses the native room, WebSocket streaming, history and server permissions.
It is not a second AI runner or independent simulated transcript. Your theme owns all rendering.

The hook exposes chatId, ready/loading/busy/error, room, agents, members, reload and clearError.
Mutations return SettingsResult ({ok:true,value} or {ok:false,error}). Check ok before continuing.
The room has enabled, response_mode ('manual'|'round'), auto_respond, next_agent_id and canManage.
Agents have id/name/source_prompt_id/access, canEdit and canRun. prompt_content is present only
for an agent you can edit. Members expose user_id/name/role, isSelf/canRemove, response_mode/auto_respond/next_agent_id, sort_order and joined_at. The room exposes canLeave; use the hook canManage/canLeave/canDestroy flags for controls. Server authorization remains final.

const room = useChatRoom();
await room.create();                  // convert the chat to a room
await room.add(promptId, 'Visitor');  // add a real saved character
await room.update(agentId,{prompt_content:'This character is sitting in a quiet bar…'});
await room.configure({response_mode:'manual',auto_respond:true,next_agent_id:agentId});
await room.run([agentId]);            // explicitly request a reply, consumes normal model quota
await room.remove(agentId,true);     // explicitly confirmed removal from this room

Converting a chat snapshots its resolved character as the first room agent. Do not add that
character again. Room prompt edits change the agent snapshot, never the saved source prompt or
global selection. For characters created in the background, createPrompt({...,select:false})
can be followed by room.add(createdId). Nothing automatically creates prompts, rooms or AI jobs
on mount. Preserve the created prompt ID if adding later fails; retry rather than generating
and saving duplicate characters. Read before writing and show loading/error states.

create/add/update/configure permit asynchronous continuation of an explicit user workflow.
remove requires a genuine user action and confirmed:true. run always requires a fresh user
click/key event; do not run it from an effect or after unrelated awaited generation. It uses
the existing streaming room turn execution; its HTTP success is not the final assistant answer.
Read useConversation()/state.messages to display the streamed answer and state.sending for activity.
Each message now optionally includes agentId and agentName, including streaming messages. Use
agentId to associate speech bubbles with the real participant; ordinary legacy messages may have
null agentId. Never infer which character is speaking from the currently selected agent.

The current native room snapshot is also available as state.room. Native room events refresh
it without polling. Hook writes refresh the native room controls and prompt binding cache.
Account/server/theme ownership and per-chat controller keys prevent stale results entering another
scope. A submitted request still targets its original chat; changing selection does not redirect it.

For a multi-step new-chat workflow, use useSettingsApi('memory') after useSettingsSection('memory')
is ready: getChatRoom({chatId}), createChatRoom({chatId}), addRoomAgent({chatId,promptId,name?}),
updateRoomAgent({chatId,agentId,fields}), configureChatRoom({chatId,settings}),
removeRoomAgent({chatId,agentId,confirmed:true}), runRoomAgents({chatId,agentIds}).
Read getChatRoom once before mutations. The raw methods return {chatId,room} (run returns {ok})
and reject on errors. An explicit chat ID does not need to be the currently selected chat;
the server verifies membership. These operations use the existing memory settings session;
there is no new menu or mandatory UI. See settings-sdk.md and chatter.d.ts for exact types.

## People, queues and leaving

const room = useChatRoom();
await room.reorderMembers(memberIds); // complete permutation of room.members user_id
await room.reorderAgents(agentIds);   // complete permutation of room.agents id
await room.removeMember(userId,true);
await room.leave(true);
await room.destroy(true);

These actions require fresh clicks/keys; load ready first. Removal, leave and destroy require
explicit confirmed:true after your own confirmation UI. The owner cannot leave or be removed.
Only administrators reorder queues, remove other people, manage invites or destroy room mode.
Destroy requires removing all AI agents first; it disables the room, it does not delete the chat
or its history. Human role changes are not a native capability; roles are read-only. Member
response/next-agent settings describe that member; configure changes only the current user's.
Agents additionally expose ownerUserId/sortOrder. User messages expose authorId/authorName/isOwn;
use these fields to distinguish people, and agentId/agentName for AI. Unknown legacy authors may
be null. Do not label every user message as the current user or infer identity from selection.

## Invitations

const invites = useRoomInvites(); // or useRoomInvites(chatId)
// ready/loading/busy/error/canManage, items, reload, clearError
const created = await invites.create();
if(created.ok) showInvite(created.value.invite.link);
await invites.revoke(token,true);

This separate hook reads tokens only for administrators who actually use it. Tokens are not
published into state.room, the settings catalog, logs or portable theme storage. Do not persist
or broadcast them. Render the returned chatter:// link or a readonly copyable input using your
own UI. Each item includes token/link/chatId/createdBy/createdAt/expiresAt. Expiry/revocation is
server-authoritative; reload updates the list. Creating/revoking requires a fresh user action.

const invitation = useRoomInvitation();
await invitation.inspect(linkOrToken); // displays info: chatId, title, inviterName
// On a later explicit Join click, after the user reviewed the destination:
const joined = await invitation.join(linkOrToken,true); // open defaults true
// join(linkOrToken,true,false) joins and refreshes the library without switching the active chat.

The hook also exposes ready/loading/busy/error/clear/clearError. Wait for ready before inspection.
Inspection does not join. Join requires a
previous successful inspection and confirmed:true with a fresh gesture; do not await inspect
and auto-join in the same handler. Full links must be chatter://join-room links for the current
server. Foreign-server links reject with room_invite_wrong_server; use the native connection
flow to switch accounts/servers explicitly. Raw tokens are resolved only on the current server.
The server rechecks expiry, revocation, membership and authorization on every operation.
Joining refreshes the normal chat list and uses native navigation. Leaving refreshes it and
releases the active chat; a late completion never selects a chat on another account/server.

Raw memory operations: getRoomInviteInfo({invite}), joinRoomInvite({invite,confirmed:true,open?}),
listRoomInvites({chatId}), createRoomInvite({chatId}), revokeRoomInvite({chatId,token,confirmed:true}),
removeRoomMember({chatId,userId,confirmed:true}), orderRoomMembers/orderRoomAgents({chatId,ids}),
leaveChatRoom/deleteChatRoom({chatId,confirmed:true}). Other than inspect/join, first read getChatRoom.
Invite reads/writes return {chatId,invites}; create adds invite; join returns {chatId,room};
leave returns {ok:true,chatId}; member/order/delete operations return {chatId,room}.

## Multiplayer and synchronized state

Use useRoomSession from @chatter/ui in an installed workspace theme for the current room.
Participants use separate accounts on the same server. Each installs a compatible theme themselves.
Invite links grant room membership only. Use a stable application name with a schema version across
installations. Local theme ids change on import. Do not send moves as chat messages or store shared
data in device-local useThemeStorage.

const table = useRoomSession('lantern.v1', {
  music: { scope: 'room', write: 'admin' },
  character: { scope: 'member' },
  position: { scope: 'member', persist: false, rate: 15 },
  notes: { scope: 'private' },
  wave: { scope: 'event' },
});
// In handlers after table.ready
table.send('character', { name: 'Visitor', color: '#91b0cd' });
table.send('position', { x: 2, z: 3 });
// React.useEffect(() => table.onEvent(({userId,key,value}) => { ... }), [table.onEvent])

table.state.music is shared. table.members lists online participants as {userId,state}. Match
userId to room.members[].user_id for names. table.self?.state.character is your public character.
table.private.notes is visible only to your account. An event reaches live listeners once and
has no stored history. Clients can set their own data. Never rely on client-written values for
fair dealing, scores or hidden game rules. Validate received values before rendering or using them.
Keep tokens, personal files and credentials out of sessions.

Mount the hook once near the relevant scene. Options in the third argument:
- enabled:false disconnects. Hiding or switching the view also releases presence. Reconnection
  loads a fresh snapshot. Resend transient positions after ready. Leave the room only to give up
  membership and its saved per-member data. Closing a view preserves membership.
- create:false joins existing sessions only. By default an admin initializes the schema on first
  join. For a theme spanning many chats, pass create:true only for a deliberately selected room.
  Guests cannot initialize or redefine the contract. session_missing means the admin must open it
  first, session_incompatible requires matching versions. Use reload() after correcting a problem.
- select: s => ({ music: s.state.music }) subscribes only to selected fields plus ready, pending and error.
  Select stable references. Read table.getSnapshot().members inside a frame callback for motion,
  so that position updates do not need to rerender the surrounding chat.

send returns local acceptance. Use the echoed state as confirmation and surface error. Changes
replace a single JSON field (8 KiB UTF-8 maximum). The server binds membership to the socket.
write defaults to 'member', or use 'admin' to restrict writes. All fields except events persist by
default. Set persist:false for live movement. The SDK keeps the latest state update within each
rate interval. Events in excess of the rate return false. Rate is updates/second, default 4
(maximum 8) for persisted fields and 15 (maximum 30) for transient fields. Use up to 32 fields,
16 sessions per room, 32 online accounts per session and 8 live subscriptions per socket.
Interpolate movement locally. Use a new versioned name for an incompatible contract.

## Server rules for games

For private deals, scores or turn checks, declare protected fields and put a single server.ts
at the root of the shell project. Do not import it into the UI. Example in App.tsx:

const game = useRoomSession('dice.v1', {
  round: { scope: 'room', write: 'server' },
  die: { scope: 'private', write: 'server' },
}, { create: !!room?.canManage && room.chatId === selectedTableId });
// In a click handler, check game.ready and !game.pending, then game.dispatch('roll').
// Read game.state.round and game.private.die. Check game.error after pending clears.

// server.ts
import type { RoomRuleContext, RoomRuleResult } from '@chatter/ui';
export default function turn(ctx: RoomRuleContext): RoomRuleResult {
  if (!ctx.isAdmin || ctx.action !== 'roll') return { reject: 'forbidden' };
  const dice: Record<number, number> = {};
  const hands: Record<number, { die: number }> = {};
  for (const { userId } of ctx.members) {
    dice[userId] = ctx.randomInt(6) + 1;
    hands[userId] = { die: dice[userId] };
  }
  return { state: { round: ctx.revision + 1 }, private: hands, secret: dice };
}

dispatch(action, payload = null) returns local acceptance. One turn at a time, up to 4/s.
The server supplies userId, isAdmin, revision, public state, online members and the previous
secret (initially null). Validate action, payload, turn order and permissions in server.ts.
Never use an id in payload as the caller. Client-writable fields are untrusted. randomInt(n)
returns an integer from 0 to n-1. Use it for deals and shuffles. Code ships with the theme.
Never put credentials in it. The session secret is kept on the backend, excluded from snapshots,
and visible to the rule on subsequent turns. Only reveal it deliberately via the result.

Return any combination of state, members, private, events and secret. Each field replaces one
declared server field of the matching scope. Key members and private by online user id. Private
updates go only to that account. The rule cannot read private fields. Keep authoritative hands
in secret, track seats in state and handle arrivals or departures. Omit secret to retain it,
send null to clear it. A valid result commits together. Return { reject: 'wrong_turn' } to abort
with rule_wrong_turn. No automatic retries. For session_busy or session_stale check the latest
state before requesting another turn. For session_timeout use reload() to resync.

Synchronous TypeScript only, one default export, type-only imports. The isolated runtime has
no Node APIs, network, timers or runtime imports. Keep turns small (40 ms interrupt budget,
8 MiB VM heap, 144 KiB source and compiled code each, 8 KiB per field or payload, 32 KiB secret,
64 KiB result, 512 KiB combined input). Use send for ordinary movement alongside dispatch.

If joining or dispatching returns session_rules_disabled, the server administrator has disabled
theme rules under Themes. Explain this to the user. Retry after re-enabling, never fall back to
client-side dealing. Sessions without server fields still work.

An admin creates a session. The server pins its schema and compiled rules. All participants
need matching code. Bump the session name when changing rules. Use create:false to join without
creating. In the native room panel admins can review and delete individual network sessions.
Deletion clears that session for everyone and reports session_deleted. Keep the table closed
until an explicit restart. Room membership, chat history and other sessions remain intact.
`;
