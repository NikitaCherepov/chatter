import type { QueryClient } from '@tanstack/react-query';
import type { ThemeSettingsSectionAdapter } from './theme-settings-controller';
import type { SettingsChatRoom } from '../../interactive/settings-contract';
import * as api from './api';

export function publicChatRoom(
  room: api.ChatRoom,
  chatId: number,
  userId?: number,
): SettingsChatRoom {
  const self = room.members.find((member) => member.user_id === userId);
  const admin = room.members.some((member) => member.user_id === userId && member.role === 'admin');
  return {
    chatId,
    enabled: room.enabled,
    response_mode: room.response_mode,
    auto_respond: room.auto_respond,
    next_agent_id: room.next_agent_id,
    canManage: admin,
    canLeave: self?.role === 'member',
    agents: room.agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      source_prompt_id: agent.source_prompt_id,
      ownerUserId: agent.owner_user_id,
      sortOrder: agent.sort_order,
      access: agent.access,
      canEdit: admin || agent.owner_user_id === userId,
      canRun: agent.owner_user_id === userId || agent.access === 'shared',
      ...(admin || agent.owner_user_id === userId ? { prompt_content: agent.prompt_content } : {}),
    })),
    members: room.members.map((member) => ({
      user_id: member.user_id,
      name: member.name,
      role: member.role,
      isSelf: member.user_id === userId,
      canRemove: admin && member.user_id !== userId && member.role !== 'admin',
      response_mode: member.response_mode,
      auto_respond: member.auto_respond,
      next_agent_id: member.next_agent_id,
      sort_order: member.sort_order,
      joined_at: member.joined_at,
    })),
  };
}
/** An invite never changes the current server or supplies a network endpoint. */
export function resolveRoomInviteToken(input: string, base: string): string {
  const value = input.trim();
  if (/^[a-f0-9]{16,128}$/i.test(value)) return value;
  let link: URL;
  try {
    link = new URL(value);
  } catch {
    throw Error('room_invite_invalid');
  }
  if (
    link.protocol !== 'chatter:' ||
    link.hostname !== 'join-room' ||
    link.username ||
    link.password ||
    link.port ||
    (link.pathname && link.pathname !== '/') ||
    link.hash ||
    link.searchParams.getAll('server').length !== 1 ||
    link.searchParams.getAll('token').length !== 1
  )
    throw Error('room_invite_invalid');
  const normalize = (url: string) => {
    const parsed = new URL(url);
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    )
      throw Error('room_invite_invalid');
    return parsed.href.replace(/\/+$/, '');
  };
  if (normalize(link.searchParams.get('server')!) !== normalize(base))
    throw Error('room_invite_wrong_server');
  const token = link.searchParams.get('token')!;
  if (!/^[a-f0-9]{16,128}$/i.test(token)) throw Error('room_invite_invalid');
  return token;
}
/** The same endpoints and server permissions as the native room UI; no second room runtime. */
export function createChatRoomRequests(context: {
  client: QueryClient;
  base: string;
  userId: number | undefined;
  current: () => boolean;
  chatCreated?: (id: number, open?: boolean) => void;
}): NonNullable<ThemeSettingsSectionAdapter['request']> {
  const known = new Map<number, SettingsChatRoom>();
  const inspected = new Set<string>();
  return async (operation, params, current, signal) => {
    const guard = () => {
      if (!context.current() || !current() || context.userId == null)
        throw Error('settings_scope_changed');
    };
    guard();
    const changed = (chatId: number, room?: api.ChatRoom, left = false) => {
      if (!context.current()) return;
      window.dispatchEvent(
        new CustomEvent('chatter:chat-room-changed', {
          detail: { chatId, room, left, membershipChanged: left },
        }),
      );
    };
    if (operation === 'getRoomInviteInfo' || operation === 'joinRoomInvite') {
      const token = resolveRoomInviteToken(String(params.invite), context.base);
      if (operation === 'joinRoomInvite' && !inspected.has(token))
        throw Error('settings_read_required');
      const info = await api.apiFetch<api.RoomInviteInfo>(
        '/api/v1/room-invites/' + encodeURIComponent(token),
        { signal },
      );
      guard();
      if (operation === 'getRoomInviteInfo') {
        inspected.add(token);
        return {
          result: { chatId: info.chat_id, title: info.title, inviterName: info.inviter_name },
        };
      }
      const joined = await api.apiFetch<{ chat_id: number; room: api.ChatRoom }>(
        '/api/v1/room-invites/' + encodeURIComponent(token) + '/join',
        { method: 'POST', signal },
      );
      guard();
      const room = publicChatRoom(joined.room, joined.chat_id, context.userId);
      known.set(joined.chat_id, room);
      return {
        result: { chatId: joined.chat_id, room },
        afterReply: () => {
          if (context.current()) {
            context.chatCreated?.(joined.chat_id, params.open !== false);
            changed(joined.chat_id, joined.room);
          }
        },
      };
    }
    const chatId = Number(params.chatId),
      url = '/api/v1/chats/' + chatId + '/room';
    if (operation === 'getChatRoom') {
      const { room } = await api.apiFetch<{ room: api.ChatRoom }>(url, { signal });
      guard();
      const value = publicChatRoom(room, chatId, context.userId);
      known.set(chatId, value);
      return { result: { chatId, room: value } };
    }
    if (!known.has(chatId)) throw Error('settings_read_required');
    // Membership, shared access and participants can change in another client's UI.
    const canonical = await api.apiFetch<{ room: api.ChatRoom }>(url, { signal });
    guard();
    const previous = publicChatRoom(canonical.room, chatId, context.userId);
    known.set(chatId, previous);
    const adminOnly = [
      'listRoomInvites',
      'createRoomInvite',
      'revokeRoomInvite',
      'removeRoomMember',
      'deleteChatRoom',
      'orderRoomAgents',
      'orderRoomMembers',
    ];
    if (adminOnly.includes(operation) && !previous.canManage)
      throw Error('settings_entity_unavailable');
    if (['listRoomInvites', 'createRoomInvite', 'revokeRoomInvite'].includes(operation)) {
      const route = url + '/invites';
      const publicInvite = (invite: api.RoomInvite) => ({
        token: invite.token,
        chatId: invite.chat_id,
        createdBy: invite.created_by,
        createdAt: invite.created_at,
        expiresAt: invite.expires_at,
        link: api.buildRoomInviteLink(invite, context.base),
      });
      const list = async () => {
        const data = await api.apiFetch<{ invites: api.RoomInvite[] }>(route, { signal });
        guard();
        return data.invites.map(publicInvite);
      };
      if (operation === 'listRoomInvites') return { result: { chatId, invites: await list() } };
      if (operation === 'createRoomInvite') {
        const data = await api.apiFetch<{ invite: api.RoomInvite }>(route, {
          method: 'POST',
          signal,
        });
        guard();
        return { result: { chatId, invite: publicInvite(data.invite), invites: await list() } };
      }
      const invites = await list();
      if (!invites.some((invite) => invite.token === params.token))
        throw Error('settings_entity_unavailable');
      await api.apiFetch(route + '/' + encodeURIComponent(String(params.token)), {
        method: 'DELETE',
        signal,
      });
      guard();
      return { result: { chatId, invites: await list() } };
    }
    if (operation === 'leaveChatRoom') {
      if (!previous.canLeave) throw Error('owner_cannot_leave');
      await api.apiFetch(url + '/leave', { method: 'POST', signal });
      guard();
      known.delete(chatId);
      return { result: { ok: true, chatId }, afterReply: () => changed(chatId, undefined, true) };
    }
    if (operation === 'removeRoomMember') {
      if (!previous.members.some((member) => member.user_id === params.userId && member.canRemove))
        throw Error('settings_entity_unavailable');
      await api.apiFetch(url + '/members/' + params.userId, { method: 'DELETE', signal });
      guard();
      const fresh = await api.apiFetch<{ room: api.ChatRoom }>(url, { signal });
      guard();
      const room = publicChatRoom(fresh.room, chatId, context.userId);
      known.set(chatId, room);
      return { result: { chatId, room }, afterReply: () => changed(chatId, fresh.room) };
    }
    if (operation === 'deleteChatRoom' && previous.agents.length) throw Error('room_has_agents');
    if (operation === 'orderRoomAgents' || operation === 'orderRoomMembers') {
      const ids = params.ids as number[];
      const expected =
        operation === 'orderRoomAgents'
          ? previous.agents.map((a) => a.id)
          : previous.members.map((m) => m.user_id);
      if (ids.length !== expected.length || ids.some((id) => !expected.includes(id)))
        throw Error('settings_entity_unavailable');
    }
    const agent = previous.agents.find((agent) => agent.id === params.agentId);
    if (['updateRoomAgent', 'removeRoomAgent'].includes(operation) && !agent?.canEdit)
      throw Error('settings_entity_unavailable');
    if (
      operation === 'configureChatRoom' &&
      params.settings &&
      typeof params.settings === 'object'
    ) {
      const next = (params.settings as { next_agent_id?: number | null }).next_agent_id;
      if (next != null && !previous.agents.some((agent) => agent.id === next && agent.canRun))
        throw Error('settings_entity_unavailable');
    }
    if (operation === 'runRoomAgents') {
      const ids = params.agentIds as number[];
      if (
        !previous.enabled ||
        ids.some((id) => !previous.agents.some((agent) => agent.id === id && agent.canRun))
      )
        throw Error('settings_entity_unavailable');
      const result = await api.apiFetch<{ ok: boolean }>(url + '/run', {
        method: 'POST',
        body: JSON.stringify({ agent_ids: ids }),
        signal,
      });
      guard();
      return { result };
    }
    let suffix = '',
      method = 'POST',
      body: object | undefined;
    if (operation === 'createChatRoom') {
    } else if (operation === 'deleteChatRoom') {
      method = 'DELETE';
    } else if (operation === 'orderRoomAgents' || operation === 'orderRoomMembers') {
      suffix = operation === 'orderRoomAgents' ? '/agents/order' : '/members/order';
      method = 'PATCH';
      body =
        operation === 'orderRoomAgents' ? { agent_ids: params.ids } : { member_ids: params.ids };
    } else if (operation === 'addRoomAgent') {
      suffix = '/agents';
      body = { prompt_id: params.promptId, ...(params.name ? { name: params.name } : {}) };
    } else if (operation === 'updateRoomAgent') {
      suffix = '/agents/' + params.agentId;
      method = 'PATCH';
      body = params.fields as object;
    } else if (operation === 'removeRoomAgent') {
      suffix = '/agents/' + params.agentId;
      method = 'DELETE';
    } else if (operation === 'configureChatRoom') {
      suffix = '/settings';
      method = 'PATCH';
      body = params.settings as object;
    } else throw Error('settings_bad_request');
    const { room } = await api.apiFetch<{ room: api.ChatRoom }>(url + suffix, {
      method,
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal,
    });
    if (!context.current()) throw Error('settings_scope_changed');
    const value = publicChatRoom(room, chatId, context.userId);
    known.set(chatId, value);
    return {
      result: { chatId, room: value },
      afterReply: () => {
        if (context.current()) {
          void context.client.invalidateQueries({
            queryKey: ['chat-prompt', context.base, context.userId, chatId],
          });
          window.dispatchEvent(
            new CustomEvent('chatter:chat-room-changed', { detail: { chatId, room } }),
          );
        }
      },
    };
  };
}
