export type TerminalRequest = { id: string } & (
  | { action: 'open' | 'resize'; cols: number; rows: number; serverId?: number }
  | { action: 'input'; data: string }
  | { action: 'close' }
);
export type TerminalEvent = { id: string; event: 'ready' | 'data' | 'closed' | 'error'; data?: string };
