import { createContext } from 'react';
import type { Action, Work } from '../lib/activity-pane';

export type ActivityPin = { chatId: number; title?: string; messageId?: number; action?: Action; work?: Work };

export const OpenActivity = createContext<((chatId: number, messageId?: number, action?: Action) => void) | null>(null);

export const ActivitySource = createContext<{
  chatId: number;
  messageId?: number;
  open?: (action: Action) => void;
} | null>(null);
