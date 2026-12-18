import { db } from '../db.js';
import type { TaskDto, TaskNotifyMode, TaskRecurrenceType, TaskStatus, TaskTargetMode, TaskType } from '../types.js';

export const MAX_PENDING_TASKS_PER_USER = 10;

export const startTaskRun = (taskId: number, userId: number, isTest: boolean): number => Number(db.prepare(
  'INSERT INTO task_runs (task_id, user_id, started_at, is_test) VALUES (?, ?, ?, ?)'
).run(taskId, userId, Math.floor(Date.now() / 1000), isTest ? 1 : 0).lastInsertRowid);

export const completeTaskRun = (id: number, result: {
  ok: boolean; notifyUser: boolean | null; resultText: string; chatId: number | null; delivered: boolean; error: string | null;
  trace?: unknown; usage?: unknown;
}) => db.prepare(`UPDATE task_runs SET finished_at = ?, status = ?, notify_user = ?, result_text = ?,
  trace_json = ?, usage_json = ?, chat_id = ?, delivered = ?, error = ? WHERE id = ?`).run(
  Math.floor(Date.now() / 1000), result.ok ? 'done' : 'error', result.notifyUser === null ? null : Number(result.notifyUser),
  result.resultText, result.trace ? JSON.stringify(result.trace) : null, result.usage ? JSON.stringify(result.usage) : null,
  result.chatId, Number(result.delivered), result.error, id,
);

type LatestTaskRun = {
  id: number;
  status: 'done' | 'error';
  started_at: number;
  finished_at: number;
  error: string | null;
};
type SuccessfulTaskRun = Pick<LatestTaskRun, 'id' | 'finished_at'> & { result_text: string };
export type TaskResult = {
  task_id: number;
  task_status: TaskStatus;
  next_run_at: number | null;
  latest_run: LatestTaskRun | null;
  last_success: SuccessfulTaskRun | null;
};

/** Read the real execution journal of an existing task owned by this account. */
export function getTaskResult(userId: number, taskId: number): TaskResult | null {
  const task = db.prepare('SELECT status, execute_at FROM tasks WHERE user_id = ? AND id = ?')
    .get(userId, taskId) as { status: TaskStatus; execute_at: number } | undefined;
  if (!task) return null;
  const finishedRuns = 'FROM task_runs WHERE task_id = ? AND user_id = ? AND is_test = 0 AND finished_at IS NOT NULL';
  const newest = 'ORDER BY finished_at DESC, id DESC LIMIT 1';
  const latest = db.prepare(`
    SELECT id, status, started_at, finished_at, error, result_text
    ${finishedRuns} AND status IN ('done', 'error') ${newest}
  `).get(taskId, userId) as (LatestTaskRun & { result_text: string }) | undefined;
  let latestRun: LatestTaskRun | null = null;
  let lastSuccess: SuccessfulTaskRun | null = null;
  if (latest) {
    const { result_text, ...metadata } = latest;
    latestRun = metadata;
    lastSuccess = latest.status === 'done'
      ? { id: latest.id, finished_at: latest.finished_at, result_text }
      : (db.prepare(`
          SELECT id, finished_at, result_text
          ${finishedRuns} AND status = 'done' ${newest}
        `).get(taskId, userId) as SuccessfulTaskRun | undefined) ?? null;
  }
  return {
    task_id: taskId,
    task_status: task.status,
    next_run_at: task.status === 'pending' ? task.execute_at : null,
    latest_run: latestRun,
    last_success: lastSuccess,
  };
}

const TASK_COLUMNS = `
  t.id, t.execute_at, t.task_type, t.payload, t.status,
  t.recurrence_type, t.recurrence_weekday, t.timezone_offset,
  t.notify_mode,
  t.target_mode, t.target_chat_id, t.redirect_notify, t.allowed_tools, uc.title AS target_chat_title
`;

/** allowed_tools is a JSON string array in the DB; tolerate legacy/corrupt values. */
const parseAllowedTools = (raw: any): string[] | null => {
  if (raw == null) return null;
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((t: any) => typeof t === 'string');
  } catch {
    return null;
  }
};

const mapTaskRow = (row: any): TaskDto => ({
  id: Number(row.id),
  execute_at: Number(row.execute_at),
  task_type: row.task_type as TaskType,
  payload: String(row.payload || ''),
  status: row.status as TaskStatus,
  recurrence_type: row.recurrence_type as TaskRecurrenceType,
  recurrence_weekday: row.recurrence_weekday == null ? null : Number(row.recurrence_weekday),
  timezone_offset: row.timezone_offset == null ? null : Number(row.timezone_offset),
  notify_mode: (row.notify_mode == null ? null : row.notify_mode) as TaskNotifyMode | null,
  target_mode: (row.target_mode || 'chat') as TaskTargetMode,
  target_chat_id: row.target_chat_id == null ? null : Number(row.target_chat_id),
  redirect_notify: row.redirect_notify == null ? true : Number(row.redirect_notify) !== 0,
  allowed_tools: parseAllowedTools(row.allowed_tools),
  target_chat_title: row.target_chat_title == null ? null : String(row.target_chat_title),
});

export const listTasks = (userId: number, limit = 50, status: 'pending' | 'done' | 'error' | 'all' = 'pending', offset = 0): TaskDto[] => {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 50;
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  const direction = status === 'pending' ? 'ASC' : 'DESC';
  const rows = status === 'all'
    ? db.prepare(`
      SELECT ${TASK_COLUMNS}
      FROM tasks t
      LEFT JOIN user_chats uc ON t.target_mode = 'chat' AND uc.id = t.target_chat_id
      WHERE t.user_id = ?
      ORDER BY t.execute_at ${direction}, t.id ${direction}
      LIMIT ? OFFSET ?
    `).all(userId, safeLimit, safeOffset)
    : db.prepare(`
      SELECT ${TASK_COLUMNS}
      FROM tasks t
      LEFT JOIN user_chats uc ON t.target_mode = 'chat' AND uc.id = t.target_chat_id
      WHERE t.user_id = ? AND t.status = ?
      ORDER BY t.execute_at ${direction}, t.id ${direction}
      LIMIT ? OFFSET ?
    `).all(userId, status, safeLimit, safeOffset);

  return (rows as any[]).map(mapTaskRow);
};

export const listTaskPage = (userId: number, limit = 50, status: 'pending' | 'done' | 'error' | 'all' = 'pending', offset = 0) => {
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  const tasks = listTasks(userId, limit, status, safeOffset);
  const total = Number((status === 'all'
    ? db.prepare('SELECT COUNT(*) AS total FROM tasks WHERE user_id = ?').get(userId)
    : db.prepare('SELECT COUNT(*) AS total FROM tasks WHERE user_id = ? AND status = ?').get(userId, status) as any)?.total ?? 0);
  const hasMore = safeOffset + tasks.length < total;
  return { tasks, total, has_more: hasMore, next_offset: hasMore ? safeOffset + tasks.length : null };
};

export const createTask = (
  userId: number,
  executeAt: number,
  taskType: TaskType,
  payload: string,
  recurrenceType: TaskRecurrenceType = 'once',
  recurrenceWeekday: number | null = null,
  timezoneOffset: number | null = null,
  notifyMode: TaskNotifyMode | null = null,
  targetMode: TaskTargetMode = 'chat',
  targetChatId: number | null = null,
  redirectNotify: boolean = true,
  allowedTools: string[] | null = null
) => {
  const effectiveNotifyMode = notifyMode ?? (taskType === 'ai_instruction' ? null : 'always');
  const res = db.prepare(`
    INSERT INTO tasks (user_id, execute_at, task_type, payload, recurrence_type, recurrence_weekday, timezone_offset, notify_mode, target_mode, target_chat_id, redirect_notify, allowed_tools)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, executeAt, taskType, payload, recurrenceType, recurrenceWeekday, timezoneOffset, effectiveNotifyMode, targetMode, targetChatId, redirectNotify ? 1 : 0, allowedTools == null ? null : JSON.stringify(allowedTools));
  return Number(res.lastInsertRowid);
};

export type TaskUpdateFields = {
  execute_at?: number;
  task_type?: TaskType;
  payload?: string;
  recurrence_type?: TaskRecurrenceType;
  recurrence_weekday?: number | null;
  timezone_offset?: number | null;
  notify_mode?: TaskNotifyMode | null;
  target_mode?: TaskTargetMode;
  target_chat_id?: number | null;
  redirect_notify?: boolean;
  allowed_tools?: string[] | null;
};

/** Edits a pending task. Only pending tasks are editable; returns false otherwise. */
export const updatePendingTask = (userId: number, taskId: number, fields: TaskUpdateFields) => {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];

  if (fields.execute_at !== undefined) {
    const executeAt = Math.floor(Number(fields.execute_at));
    if (!Number.isFinite(executeAt) || executeAt <= 0) throw new Error('bad_execute_at');
    sets.push('execute_at = ?');
    params.push(executeAt);
  }
  if (fields.task_type !== undefined) {
    sets.push('task_type = ?');
    params.push(fields.task_type);
  }
  if (fields.payload !== undefined) {
    const payload = `${fields.payload}`;
    if (!payload.trim()) throw new Error('payload_required');
    sets.push('payload = ?');
    params.push(payload);
  }
  if (fields.recurrence_type !== undefined) {
    sets.push('recurrence_type = ?');
    params.push(fields.recurrence_type);
  }
  if (fields.recurrence_weekday !== undefined) {
    sets.push('recurrence_weekday = ?');
    params.push(fields.recurrence_weekday);
  }
  if (fields.timezone_offset !== undefined) {
    sets.push('timezone_offset = ?');
    params.push(fields.timezone_offset);
  }
  if (fields.notify_mode !== undefined) {
    sets.push('notify_mode = ?');
    params.push(fields.notify_mode);
  }
  if (fields.target_mode !== undefined) {
    sets.push('target_mode = ?');
    params.push(fields.target_mode);
  }
  if (fields.target_chat_id !== undefined) {
    sets.push('target_chat_id = ?');
    params.push(fields.target_chat_id);
  }
  if (fields.redirect_notify !== undefined) {
    sets.push('redirect_notify = ?');
    params.push(fields.redirect_notify ? 1 : 0);
  }
  if (fields.allowed_tools !== undefined) {
    sets.push('allowed_tools = ?');
    params.push(fields.allowed_tools == null ? null : JSON.stringify(fields.allowed_tools));
  }

  if (sets.length === 0) return false;

  const res = db.prepare(`
    UPDATE tasks SET ${sets.join(', ')}
    WHERE user_id = ? AND id = ? AND status = 'pending'
  `).run(...params, userId, taskId);
  return res.changes > 0;
};

export const deletePendingTask = (userId: number, taskId: number) => db
  .prepare('DELETE FROM tasks WHERE user_id = ? AND id = ? AND status = \'pending\'')
  .run(userId, taskId)
  .changes > 0;

export const getPendingTaskCount = (userId: number) => (
  db.prepare('SELECT COUNT(*) as count FROM tasks WHERE user_id = ? AND status = \'pending\'').get(userId) as { count: number }
).count;

export const getUserTaskById = (userId: number, taskId: number): TaskDto | null => {
  const row = db.prepare(`
    SELECT ${TASK_COLUMNS}
    FROM tasks t
    LEFT JOIN user_chats uc ON t.target_mode = 'chat' AND uc.id = t.target_chat_id
    WHERE t.user_id = ? AND t.id = ? LIMIT 1
  `).get(userId, taskId) as any;
  if (!row) return null;
  return mapTaskRow(row);
};

export const getDueTasks = (unixNow: number): Array<TaskDto & { user_id: number }> => {
  const rows = db.prepare(`
    SELECT ${TASK_COLUMNS}, t.user_id
    FROM tasks t
    LEFT JOIN user_chats uc ON t.target_mode = 'chat' AND uc.id = t.target_chat_id
    WHERE t.status = 'pending' AND t.execute_at <= ?
    ORDER BY t.execute_at ASC, t.id ASC
  `).all(unixNow) as any[];

  return rows.map(row => ({
    ...mapTaskRow(row),
    user_id: Number(row.user_id),
  }));
};

export const updateTaskStatus = (taskId: number, status: TaskStatus) => db
  .prepare('UPDATE tasks SET status = ? WHERE id = ?')
  .run(status, taskId);

export const updateTaskNextExecution = (taskId: number, nextExecuteAt: number) => db
  .prepare('UPDATE tasks SET execute_at = ? WHERE id = ?')
  .run(nextExecuteAt, taskId);

/** Self-healing for target_mode='chat': re-point the task at a fresh chat. */
export const updateTaskTargetChat = (taskId: number, chatId: number) => db
  .prepare('UPDATE tasks SET target_chat_id = ? WHERE id = ?')
  .run(chatId, taskId);

/** The only chats allowed as explicit task targets: the user's own personal
 *  chats. Shared rooms (room_enabled) and other users' chats are forbidden. */
export const isOwnNonRoomChat = (userId: number, chatId: number) => Boolean(db.prepare(
  'SELECT 1 FROM user_chats WHERE id = ? AND user_id = ? AND (room_enabled IS NULL OR room_enabled = 0)'
).get(chatId, userId));

/** Personal chats that may be selected as a scheduled-task destination. */
export const listTaskTargetChats = (userId: number, limit = 100): Array<{ id: number; title: string }> => {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 100)));
  return db.prepare(`
    SELECT id, title
    FROM user_chats
    WHERE user_id = ? AND (room_enabled IS NULL OR room_enabled = 0)
    ORDER BY updated_at DESC, id DESC
    LIMIT ?
  `).all(userId, safeLimit).map((row: any) => ({
    id: Number(row.id),
    title: String(row.title || ''),
  }));
};
