import { useCallback, useEffect, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ChatRoomSidebar } from '../components/ChatRoomSidebar';
import * as api from './api';
import { useDesktopChatValue, type useDesktopChatView } from './desktop-chat-view';

type Options = {
  view: ReturnType<typeof useDesktopChatView>;
  userId?: number;
  onClose: () => void;
  onManageInvites: () => void;
  onReloadChats: () => Promise<void>;
  onInvalidatePrompt: () => void;
};

type Sidebar = Omit<ComponentProps<typeof ChatRoomSidebar>, 'open' | 'onJoin'>;

const emptyRoom: api.ChatRoom = {
  enabled: false,
  response_mode: 'manual',
  auto_respond: true,
  next_agent_id: null,
  agents: [],
  members: [],
};

function reordered<T>(rows: T[], id: (item: T) => number, active: number, over: number) {
  if (!Number.isSafeInteger(active) || !Number.isSafeInteger(over) || active === over) return;
  const from = rows.findIndex((item) => id(item) === active);
  const to = rows.findIndex((item) => id(item) === over);
  if (from < 0 || to < 0) return;
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function useChatRoom({
  view,
  userId,
  onClose,
  onManageInvites,
  onReloadChats,
  onInvalidatePrompt,
}: Options) {
  const { t } = useTranslation();
  const { chatId, controller } = view;
  // These atoms are retired on navigation. Late responses cannot update a reopened chat.
  // A missing room response is not proof that the chat is personal.
  const [loadedRoom, setRoom] = useDesktopChatValue<api.ChatRoom | null>(view, 'room', () => null);
  const room = loadedRoom ?? emptyRoom;
  const [loading, setLoading] = useDesktopChatValue(view, 'roomLoading', () => !!chatId);
  const [saving, setSaving] = useDesktopChatValue(view, 'roomSaving', () => false);
  const [invites, setInvites] = useDesktopChatValue<api.RoomInvite[]>(
    view,
    'roomInvites',
    () => [],
  );
  const [invitesLoading, setInvitesLoading] = useDesktopChatValue(
    view,
    'roomInvitesLoading',
    () => false,
  );
  // Non-atom effects (closing the sidebar, returning a link) must also belong to this selection.
  const selection = controller.getSnapshot();
  const current = () => controller.getSnapshot() === selection && controller.capture().current();

  const applyRoom = useCallback(
    (data: api.ChatRoom) => {
      setRoom({
        ...data,
        members: data.members ?? [],
        next_agent_id: data.next_agent_id ?? data.agents[0]?.id ?? null,
      });
    },
    [setRoom],
  );

  useEffect(() => {
    if (!chatId) return;
    let cancelled = false;
    let failed = false;
    const load = async () => {
      failed = false;
      setLoading(true);
      try {
        const { room } = await api.getChatRoom(chatId);
        if (!cancelled) applyRoom(room);
      } catch (error) {
        failed = true;
        console.error('Failed to load chat room:', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const retry = () => { if (failed) void load(); };
    const unsubscribe = api.onWebSocketConnect(retry);
    const unsubscribeBackend = api.onBackendRestored(retry);
    return () => {
      cancelled = true;
      unsubscribe();
      unsubscribeBackend();
    };
  }, [chatId, applyRoom, setLoading]);

  function report(action: string, error: unknown) {
    console.error(`Failed to ${action}:`, error);
    if (current()) toast.error(t('auth.error.generic'));
  }

  async function save<T>(action: string, request: (id: number) => Promise<T>) {
    if (!chatId || saving) return;
    setSaving(true);
    try {
      return await request(chatId);
    } catch (error) {
      report(action, error);
    } finally {
      setSaving(false);
    }
  }

  async function commit(request: Promise<{ room: api.ChatRoom }>, optimistic?: api.ChatRoom) {
    if (optimistic) setRoom(optimistic);
    try {
      applyRoom((await request).room);
    } catch (error) {
      // A room event may already have supplied a newer snapshot.
      if (optimistic) setRoom((latest) => (latest === optimistic ? loadedRoom : latest));
      throw error;
    }
  }

  const updateSettings: Sidebar['onUpdateSettings'] = (patch) =>
    save('update chat room settings', (id) =>
      commit(api.updateChatRoomSettings(id, patch), { ...room, ...patch }),
    );

  function removeAgent(agentId: number) {
    const agents = room.agents.filter((agent) => agent.id !== agentId);
    const next = room.next_agent_id === agentId ? (agents[0]?.id ?? null) : room.next_agent_id;
    return save('remove chat agent', (id) =>
      commit(api.removeChatAgent(id, agentId), { ...room, agents, next_agent_id: next }),
    );
  }

  // Reordering has its own optimistic preview and does not lock the settings controls.
  const reorder: Sidebar['onReorder'] = async ({ active, over }) => {
    if (!chatId || !over) return;
    const source = active.data.current;
    const target = over.data.current;
    if (source?.kind === 'member') {
      const members = reordered(
        room.members,
        (m) => m.user_id,
        Number(source.memberId),
        Number(target?.memberId),
      );
      if (members)
        await commit(
          api.reorderChatMembers(
            chatId,
            members.map((m) => m.user_id),
          ),
          { ...room, members },
        ).catch((error) => report('reorder chat members', error));
    } else {
      const agents = reordered(
        room.agents,
        (a) => a.id,
        Number(source?.participantId),
        Number(target?.participantId),
      );
      if (agents)
        await commit(
          api.reorderChatAgents(
            chatId,
            agents.map((a) => a.id),
          ),
          { ...room, agents },
        ).catch((error) => report('reorder chat agents', error));
    }
  };

  function deleteRoom() {
    if (!chatId || saving) return;
    if (room.agents.length) {
      toast.info(t('chat.room.removeAgentsBeforeDelete'));
      return;
    }
    return save('delete chat room', async (id) => {
      await commit(api.deleteChatRoom(id));
      onInvalidatePrompt();
      if (current()) onClose();
    });
  }

  async function refreshInvites(id: number) {
    setInvitesLoading(true);
    try {
      setInvites((await api.listRoomInvites(id)).invites);
    } catch (error) {
      report('list room invites', error);
    } finally {
      setInvitesLoading(false);
    }
  }

  const sidebar: Sidebar = {
    chatId,
    room,
    loading,
    saving,
    onClose,
    onCreate: () =>
      save('create chat room', async (id) => {
        await commit(api.createChatRoom(id));
        onInvalidatePrompt();
      }),
    onDelete: deleteRoom,
    onLeave: () =>
      save('leave room', async (id) => {
        await api.leaveRoom(id);
        setRoom(null);
        if (current()) onClose();
        await onReloadChats();
      }),
    onUpdateSettings: updateSettings,
    onAddAgent: (promptId) =>
      save('add chat agent', (id) => commit(api.addChatAgent(id, promptId))),
    onUpdateAgent: (agentId, patch) =>
      save('update chat agent', (id) => commit(api.updateChatAgent(id, agentId, patch))),
    onRemoveAgent: removeAgent,
    onRemoveMember: (memberId) =>
      save('remove room member', async (id) => {
        await api.removeRoomMember(id, memberId);
        await commit(api.getChatRoom(id));
      }),
    onReorder: reorder,
    onCreateInvite: () =>
      save('create room invite', async (id) => {
        const { invite } = await api.createRoomInvite(id);
        if (current()) return api.buildRoomInviteLink(invite);
      }),
    onManageInvites: () => {
      if (!chatId) return;
      onManageInvites();
      void refreshInvites(chatId);
    },
  };

  const roomInvites = {
    invites,
    loading: invitesLoading,
    onRevoke: async (token: string) => {
      if (!chatId) return;
      try {
        await api.revokeRoomInvite(chatId, token);
        setInvites((items) => items.filter((invite) => invite.token !== token));
      } catch (error) {
        report('revoke invite', error);
      }
    },
    onCopy: async (invite: api.RoomInvite) => {
      try {
        await navigator.clipboard.writeText(api.buildRoomInviteLink(invite));
      } catch {
        toast.error(t('auth.error.generic'));
      }
    },
    onCreate: () =>
      save('create room invite', async (id) => {
        await api.createRoomInvite(id);
        if (current()) await refreshInvites(id);
      }),
  };

  const canRun = (agent: api.ChatAgent) =>
    agent.owner_user_id === userId || agent.access === 'shared';
  const canRegenerateMessage = (message: { agent_id?: number | null }) => {
    // The server checks permissions when an agent is unknown, removed or still loading.
    const agent = room.agents.find((item) => item.id === message.agent_id);
    return !agent || canRun(agent);
  };

  return {
    sidebar,
    isPersonalChat: loadedRoom?.enabled === false,
    roomInvites,
    applyRoom,
    canRegenerateMessage,
    otherRoomHumans: room.members.filter((member) => member.user_id !== userId),
    controllableRoomAgents: room.agents.filter(canRun),
  };
}
