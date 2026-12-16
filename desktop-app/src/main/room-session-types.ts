export type RoomSessionContext = { scopeId: string; chatId: number; id: string };
export type RoomSessionCommand = RoomSessionContext & (
  | { action: 'join'; name: string; schema: unknown; create: boolean }
  | { action: 'send'; key: string; value: unknown }
  | { action: 'leave' }
);
export type SessionMember = { userId: number; state: Record<string, unknown> };
export type SessionChange = { userId: number; key: string; value: unknown };
export type RoomSessionNotice = (
  | { action: 'snapshot'; userId: number; state: Record<string, unknown>; private: Record<string, unknown>; members: SessionMember[] }
  | { action: 'joined'; member: SessionMember }
  | { action: 'left'; userId: number }
  | ({ action: 'update'; scope: 'room' | 'member' | 'private' | 'event' } & SessionChange)
  | { action: 'closed' | 'error' | 'offline'; error: string }
);
export type RoomSessionReply = RoomSessionContext & { notice: RoomSessionNotice };
