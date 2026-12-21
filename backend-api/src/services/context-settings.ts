import { db } from '../db.js';

const key = 'context_compaction_v1';
const defaults = { tailPercent: 15, summaryPercent: 10 };
type ContextSettings = typeof defaults;

// Leave the space already reserved by chat and agent runners for the next answer.
function valid(value: ContextSettings) {
  return Number.isInteger(value?.tailPercent) && value.tailPercent > 0 &&
    Number.isInteger(value?.summaryPercent) && value.summaryPercent > 0 &&
    value.tailPercent + value.summaryPercent <= 80;
}

export function contextSettings(): ContextSettings {
  const row = db.prepare('SELECT value_json FROM system_settings WHERE key=?').get(key) as
    { value_json: string } | undefined;
  if (!row) return defaults;
  try {
    const stored = JSON.parse(row.value_json);
    return valid(stored) ? stored : defaults;
  } catch {
    return defaults;
  }
}

export function saveContextSettings(value: ContextSettings) {
  if (!valid(value)) return null;
  const settings = { tailPercent: value.tailPercent, summaryPercent: value.summaryPercent };
  db.prepare(
    'INSERT INTO system_settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at',
  ).run(key, JSON.stringify(settings), Date.now());
  return settings;
}
