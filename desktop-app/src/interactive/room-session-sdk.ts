import { useMemo, useEffect } from 'react';
import { useSyncExternalStoreWithSelector } from 'use-sync-external-store/with-selector';
import { sameSelection, useChatterState } from './chatter-state';
import { useThemeEffects } from './effects-sdk';
import type {
  RoomSessionCommand, RoomSessionContext, RoomSessionNotice, RoomSessionReply, SessionChange, SessionMember,
} from '../main/room-session-types';

export type RoomSessionSchema = Record<string, {
  scope: 'room' | 'member' | 'private' | 'event';
  persist?: boolean;
  write?: 'member' | 'admin' | 'server';
  rate?: number;
}>;
export type RoomSessionState = {
  ready: boolean;
  pending: boolean;
  revision: number;
  error: string | null;
  state: Record<string, unknown>;
  members: SessionMember[];
  self: SessionMember | null;
  private: Record<string, unknown>;
};
type Bridge = {
  roomSession(command: RoomSessionCommand): boolean;
  subscribeRoomSession(listener: (reply: RoomSessionReply) => void): () => void;
};
const empty = (): RoomSessionState => ({ ready: false, pending: false, revision: 0, error: null, state: {}, members: [], self: null, private: {} });
let sequence = 0;

function createSession(scopeId: string, chatId: number, name: string, schema: RoomSessionSchema, create: boolean) {
  const bridge = (window as any).chatter as Bridge;
  let context: RoomSessionContext | null = null;
  let state = empty();
  const listeners = new Set<() => void>();
  const events = new Set<(event: SessionChange) => void>();
  const next = new Map<string, number>();
  const governed = Object.values(schema).some(f => f.write === 'server');
  let actionTimer: number | undefined;
  const queue = new Map<string, { value: unknown; timer: number }>();
  const clear = () => {
    clearTimeout(actionTimer);
    queue.forEach(item => clearTimeout(item.timer));
    queue.clear();
    next.clear();
  };
  function update(patch: Partial<RoomSessionState>) {
    state = { ...state, ...patch };
    listeners.forEach(fn => fn());
  }
  function receive(message: RoomSessionNotice) {
    switch (message.action) {
      case 'offline':
      case 'closed':
        clear();
        update({ ...empty(), error: message.error });
        return;
      case 'error': return update({ error: message.error });
      case 'snapshot':
        clear();
        return update({ ready: true, pending: false, revision: message.revision ?? 0, error: null, members: message.members,
          self: message.members.find(m => m.userId === message.userId) ?? null,
          state: message.state, private: message.private });
      case 'joined': return update({ members: [...state.members, message.member] });
      case 'left': return update({ members: state.members.filter(m => m.userId !== message.userId) });
      case 'result':
        clearTimeout(actionTimer);
        return update({ pending: false, error: message.error ?? null });
      case 'commit':
      case 'update': {
        const changes = message.action === 'commit' ? message.changes : [message];
        const patch: Partial<RoomSessionState> = {};
        if (message.action === 'commit') patch.revision = message.revision;
        else if (state.error && message.userId === state.self?.userId) patch.error = null;
        for (const { scope, key, value, userId } of changes) {
          if (scope === 'event') continue;
          if (scope === 'member') {
            patch.members = (patch.members ?? state.members).map(m =>
              m.userId === userId ? { ...m, state: { ...m.state, [key]: value } } : m);
            patch.self = patch.members.find(m => m.userId === state.self?.userId) ?? null;
          } else {
            const field = scope === 'room' ? 'state' : 'private';
            patch[field] = { ...(patch[field] ?? state[field]), [key]: value };
          }
        }
        if (Object.keys(patch).length) update(patch);
        for (const { scope, key, value, userId } of changes)
          if (scope === 'event') events.forEach(fn => fn({ key, userId, value }));
      }
    }
  }
  function stop() {
    if (context) bridge.roomSession({ ...context, action: 'leave' });
    context = null;
    clear();
  }
  function join() {
    stop();
    if (!bridge?.roomSession || !bridge.subscribeRoomSession) return update({ ...empty(), error: 'session_unavailable' });
    context = { id: 'room-' + ++sequence, scopeId, chatId };
    update(empty());
    if (!bridge.roomSession({ ...context, action: 'join', name, schema, create }))
      update({ error: 'session_unavailable' });
  }
  function dispatch(key: string, value: unknown = null): boolean {
    if (!context || !state.ready || state.pending || !governed || !/^[a-zA-Z][\w.-]{0,63}$/.test(key)) return false;
    try {
      const json = JSON.stringify(value);
      if (!json || new TextEncoder().encode(json).length > 8192) return false;
      if (!bridge.roomSession({ ...context, action: 'dispatch', key, value: JSON.parse(json), revision: state.revision })) return false;
    } catch { return false; }
    // Never replay turns on a timeout. Rejoining reads the server's committed state.
    actionTimer = window.setTimeout(() => {
      stop();
      update({ ...empty(), error: 'session_timeout' });
    }, 10000);
    update({ pending: true, error: null });
    return true;
  }
  function send(key: string, value: unknown): boolean {
    if (!context || !state.ready || !Object.prototype.hasOwnProperty.call(schema, key)) return false;
    const field = schema[key];
    if (field.write === 'server') return false;
    const interval = 1000 / (field.rate ?? (field.scope === 'event' || field.persist === false ? 15 : 4));
    const remaining = (next.get(key) ?? 0) - performance.now();
    if (remaining > 0 && field.scope === 'event') return false;
    // Validate before replacing a pending value. Callers may reuse the same position object each frame.
    try {
      const json = JSON.stringify(value);
      if (!json || new TextEncoder().encode(json).length > 8192) return false;
      value = JSON.parse(json);
    } catch { return false; }
    if (remaining > 0) {
      const item = queue.get(key);
      if (item) item.value = value;
      else queue.set(key, { value, timer: window.setTimeout(() => {
        const pending = queue.get(key);
        queue.delete(key);
        if (pending) send(key, pending.value);
      }, Math.ceil(remaining)) });
      return true;
    }
    clearTimeout(queue.get(key)?.timer);
    queue.delete(key);
    try {
      next.set(key, performance.now() + interval);
      return bridge.roomSession({ ...context, action: 'send', key, value });
    } catch { return false; }
  }
  return {
    read: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    mount() {
      if (!chatId || !scopeId) return;
      const off = bridge?.subscribeRoomSession?.(reply => {
        if (reply.id === context?.id && reply.chatId === chatId && reply.scopeId === scopeId) receive(reply.notice);
      });
      join();
      return () => { stop(); off?.(); };
    },
    send, dispatch,
    reload: () => { if (context || state.error === 'session_timeout' && listeners.size) join(); },
    onEvent(fn: (event: SessionChange) => void) {
      events.add(fn);
      return () => { events.delete(fn); };
    },
  };
}

/** Shared state in this view's current room. Rejoins on reconnect and stops on hide, chat change or unmount. */
export function useRoomSession<T extends object = RoomSessionState>(
  name: string, schema: RoomSessionSchema,
  options: { enabled?: boolean; create?: boolean; select?: (session: RoomSessionState) => T } = {},
) {
  const view = useChatterState({ select: s => ({
    scopeId: s.scopeId,
    id: s.room?.enabled && s.room.chatId === (s.conversation ? s.conversation.chatId : s.activeChatId) ? s.room.chatId : null,
  }) });
  const { visible } = useThemeEffects();
  const chatId = visible && options.enabled !== false ? view?.id : null;
  const create = options.create !== false;
  const contract = JSON.stringify(schema);
  const session = useMemo(() => createSession(view?.scopeId ?? '', chatId ?? 0, name, JSON.parse(contract), create),
    [view?.scopeId, chatId, name, contract, create]);
  useEffect(() => session.mount(), [session]);
  const selection = useSyncExternalStoreWithSelector(session.subscribe, session.read, undefined,
    data => ({ ...(options.select ? options.select(data) : data as unknown as T), ready: data.ready, pending: data.pending, error: data.error }), sameSelection);
  return { ...selection, send: session.send, dispatch: session.dispatch, onEvent: session.onEvent, reload: session.reload, getSnapshot: session.read };
}
