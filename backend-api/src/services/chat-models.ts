import { db } from '../db.js';
import { getChatMemorySettings } from './memory-foundation.js';
import { getModelSettings, isManualModelPaused } from './model-settings.js';

// An absent peer is temporary. Keep the saved choice until the account reconnects.
export const isLinkedModelId = (id: string) => /^link_[a-f0-9]{40}$/.test(id);

// Missing field = inherit, explicit null = Auto, string = pinned value.
export type ChatModelPreferences = { model_id?: string | null; reasoning_level?: string | null };
type Row = { chat_id: number; model_override: string | null; reasoning_override: string | null };

function preferences(row?: Row): ChatModelPreferences {
  return {
    ...(row?.model_override != null ? { model_id: row.model_override || null } : {}),
    ...(row?.reasoning_override != null ? { reasoning_level: row.reasoning_override || null } : {}),
  };
}

export function getChatModels(userId: number, chatId: number) {
  const row = db.prepare('SELECT model_override, reasoning_override FROM chat_memory_settings WHERE user_id = ? AND chat_id = ?')
    .get(userId, chatId) as Row | undefined;
  if (row?.model_override && isManualModelPaused(row.model_override)) row.model_override = '';
  return preferences(row);
}

// Send only exceptions with the existing catalogue. Switching panes needs no network round trip.
export function listChatModels(userId: number, available: Set<string>) {
  const rows = db.prepare(`SELECT s.chat_id, s.model_override, s.reasoning_override
    FROM chat_memory_settings s JOIN user_chats c ON c.id = s.chat_id
    WHERE s.user_id = ? AND (s.model_override IS NOT NULL OR s.reasoning_override IS NOT NULL)
    AND (c.user_id = s.user_id OR EXISTS (SELECT 1 FROM chat_members m WHERE m.chat_id = s.chat_id AND m.user_id = s.user_id))`)
    .all(userId) as Row[];
  const result: Record<number, ChatModelPreferences> = {};
  const paused = new Set(getModelSettings().manualModels.filter(model => model.paused).map(model => model.uniqueId));
  let reset = false;
  for (const row of rows) {
    if (row.model_override && !available.has(row.model_override)) {
      if (paused.has(row.model_override) || isLinkedModelId(row.model_override)) row.model_override = '';
      else {
        clearUnavailableChatModel(userId, row.chat_id, row.model_override);
        row.model_override = null;
        reset = true;
      }
    }
    result[row.chat_id] = preferences(row);
  }
  return { result, reset };
}

export function clearUnavailableChatModel(userId: number, chatId: number, id: string) {
  db.prepare('UPDATE chat_memory_settings SET model_override = NULL WHERE user_id = ? AND chat_id = ? AND model_override = ?')
    .run(userId, chatId, id);
}

export function setChatModel(userId: number, chatId: number, field: 'model_id' | 'reasoning_level', value: string | null | undefined) {
  getChatMemorySettings(userId, chatId); // Checks membership and creates the account's row on first use.
  const column = field === 'model_id' ? 'model_override' : 'reasoning_override';
  db.prepare(`UPDATE chat_memory_settings SET ${column} = ?, updated_at = unixepoch() WHERE user_id = ? AND chat_id = ?`)
    .run(value === undefined ? null : value ?? '', userId, chatId);
  return getChatModels(userId, chatId);
}
