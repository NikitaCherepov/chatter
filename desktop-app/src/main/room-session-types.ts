export type RoomSessionContext = { scopeId: string; chatId: number; id: string };
export type RoomSessionCommand = RoomSessionContext & (
  | { action: 'join'; name: string; schema: unknown; create: boolean; ruleHash?: string; rules?: string }
  | { action: 'dispatch'; key: string; value: unknown; revision: number }
  | { action: 'send'; key: string; value: unknown }
  | { action: 'leave' }
);
export type SessionMember = { userId: number; state: Record<string, unknown> };
export type SessionChange = { userId: number; key: string; value: unknown };
export type RoomRuleContext = {
  action: string; payload: unknown; userId: number; isAdmin: boolean; revision: number;
  members: SessionMember[]; state: Record<string, unknown>; secret: unknown;
  randomInt(maxExclusive: number): number;
};
export type RoomRuleResult = { reject: string } | {
  state?: Record<string, unknown>; secret?: unknown;
  private?: Record<number, Record<string, unknown>>;
  members?: Record<number, Record<string, unknown>>;
  events?: Record<string, unknown>;
};
type Change = { scope: 'room' | 'member' | 'private' | 'event' } & SessionChange;
export type RoomSessionNotice = (
  | { action: 'snapshot'; userId: number; revision?: number; state: Record<string, unknown>; private: Record<string, unknown>; members: SessionMember[] }
  | { action: 'commit'; revision: number; changes: Change[] }
  | { action: 'result'; error?: string }
  | { action: 'joined'; member: SessionMember }
  | { action: 'left'; userId: number }
  | ({ action: 'update' } & Change)
  | { action: 'closed' | 'error' | 'offline'; error: string }
);
export type RoomSessionReply = RoomSessionContext & { notice: RoomSessionNotice };
