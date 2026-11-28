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

This SDK exposes the existing room model, not synchronized 3D coordinates, custom multiplayer
physics, new roles or a second message transport. Themes can render it as a bar, terminal or
conventional chat while the native server, WebSocket events and history remain authoritative.
`;
