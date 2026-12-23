import { parseListPage } from './list-page.js';
import { db } from '../db.js';
import { resolveAccountId } from './accounts.js';
import type { MemorySpace, MemoryRecord } from './memory-foundation.js';

export function parseMemoryPage(query: Record<string, unknown>) {
  const page = parseListPage(query);
  if (!page) throw new Error('bad_memory_pagination');
  return page;
}
export function getMemoryRecordPage(userId: number, space: MemorySpace, options: ReturnType<typeof parseMemoryPage>) {
  const accountId = resolveAccountId(userId);
  if (space.user_id !== accountId) throw new Error('memory_space_not_found');
  const where = `FROM memory_records r JOIN memory_spaces s ON s.id = r.memory_space_id
    WHERE r.user_id = ? AND s.user_id = ? AND r.memory_space_id = ? AND s.archived_at IS NULL AND r.deleted_at IS NULL
    AND (? = '' OR text_contains(r.source || char(10) || r.text, ?))`;
  const params = [accountId, accountId, space.id, options.search, options.search];
  const total = (db.prepare(`SELECT count(*) AS total ${where}`).get(...params) as { total: number }).total;
  const records = db.prepare(`SELECT r.* ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...params, options.limit, options.offset) as MemoryRecord[];
  return { records, total, limit: options.limit, offset: options.offset, nextOffset: options.offset + records.length < total ? options.offset + records.length : null };
}
