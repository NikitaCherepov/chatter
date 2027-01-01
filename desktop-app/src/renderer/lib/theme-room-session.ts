import { toast } from 'sonner';
import i18n from '../i18n';
import type { AppearanceShellState } from '../../main/appearance-shell-types';
import type { RoomSessionCommand, RoomSessionNotice } from '../../main/room-session-types';
import { getWebSocketConnectionState, isWsConnected, onRoomSession, onWebSocketConnectionState, sendRoomSession } from './api';

// One authenticated socket for the desktop. Keep high-frequency data off chat and settings state.
export function attachRoomSessions(
  ownerId: () => string | null, state: () => AppearanceShellState | undefined, current: () => boolean,
) {
  const api = window.electronAPI;
  if (!api?.onRoomSessionCommand) return;
  type Subscription = { token: string; join: Extract<RoomSessionCommand, { action: 'join' }>; timer?: number };
  const subscriptions = new Map<string, Subscription>();
  function matches(command: Pick<RoomSessionCommand, 'chatId' | 'scopeId'>) {
    const view = state();
    return current() && view?.scopeId === command.scopeId && view.room?.enabled
      && view.room.chatId === command.chatId && (view.conversation ? view.conversation.chatId : view.activeChatId) === command.chatId;
  }
  function reply({ id, chatId, scopeId }: RoomSessionCommand, notice: RoomSessionNotice) {
    const owner = ownerId();
    if (owner && matches({ chatId, scopeId }))
      api.roomSessionReply(owner, { id, scopeId, chatId, notice });
  }
  function remove(sub: Subscription) {
    clearTimeout(sub.timer);
    subscriptions.delete(sub.join.id);
    if (current()) sendRoomSession({ id: sub.token, action: 'leave' });
  }
  function connect(sub: Subscription) {
    clearTimeout(sub.timer);
    const command = sub.join;
    if (!matches(command)) return remove(sub);
    const { chatId, name, schema, create, rules, ruleHash } = command;
    if (!sendRoomSession({ id: sub.token, action: 'join', chatId, name, schema, create, rules, ruleHash })) {
      reply(command, { action: 'offline', error: 'session_offline' });
      return;
    }
    sub.timer = window.setTimeout(() => {
      reply(command, { action: 'closed', error: 'session_timeout' });
      remove(sub);
    }, 10000);
  }
  const commands = api.onRoomSessionCommand((owner, cmd) => {
    if (owner !== ownerId()) return;
    const sub = subscriptions.get(cmd.id);
    if (cmd.action === 'leave') { if (sub) remove(sub); return; }
    if (!matches(cmd)) return;
    if (cmd.action === 'join') {
      if (sub) remove(sub);
      if (subscriptions.size >= 8) return reply(cmd, { action: 'closed', error: 'session_limit' });
      const next = { join: cmd, token: crypto.randomUUID() };
      subscriptions.set(cmd.id, next);
      connect(next);
    } else if (cmd.action === 'send' && sub && matches(sub.join)) {
      sendRoomSession({ id: sub.token, action: 'send', key: cmd.key, value: cmd.value });
    } else if (cmd.action === 'dispatch' && sub && matches(sub.join)) {
      if (!sendRoomSession({ id: sub.token, action: 'dispatch', key: cmd.key, value: cmd.value, revision: cmd.revision }))
        reply(cmd, { action: 'result', error: 'session_offline' });
    }
  });
  const messages = onRoomSession(({ id, ...notice }) => {
    for (const sub of subscriptions.values()) if (sub.token === id) {
      clearTimeout(sub.timer);
      // Reconnect only to an existing session. Do not recreate a table deleted while offline.
      if (notice.action === 'snapshot' && sub.join.create)
        sub.join = { ...sub.join, create: false, rules: undefined };
      if (notice.action === 'closed') {
        subscriptions.delete(sub.join.id);
        if (notice.error === 'session_incompatible' && matches(sub.join))
          toast.error(i18n.t('appearance.library.incompatible'), { id: 'room-version-' + sub.join.chatId, duration: 10000 });
      }
      reply(sub.join, notice);
      break;
    }
  }, () => subscriptions.size > 0 && current());
  let connected = isWsConnected();
  const status = onWebSocketConnectionState(() => {
    const next = getWebSocketConnectionState().status === 'connected';
    if (next === connected) return;
    connected = next;
    for (const sub of subscriptions.values()) {
      if (connected) connect(sub);
      else {
        clearTimeout(sub.timer);
        reply(sub.join, { action: 'offline', error: 'session_offline' });
      }
    }
  });
  return () => { commands(); messages(); status(); subscriptions.forEach(remove); };
}
