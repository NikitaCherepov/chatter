import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-task-result-'));
process.env.API_DB_PATH = path.join(directory, 'test.sqlite');
const { db } = await import('../src/db.js');
const { createTask, deletePendingTask, startTaskRun, completeTaskRun } = await import('../src/services/tasks.js');
const { callRuntimeTool, runtimeToolCatalog } = await import('../src/services/runtime-services.js');
const { createConfiguredChat } = await import('../src/services/chat-creation.js');
const { updateChatMemorySettings } = await import('../src/services/memory-foundation.js');
const owner = 81;
const other = 83;
const signal = new AbortController().signal;
const read = (userId: number, taskId: unknown, chatId?: number) =>
  callRuntimeTool(userId, 'get_task_result', { task_id: taskId }, signal, chatId);
const stampRun = (id: number, startedAt: number, finishedAt: number, resultText: string, error: string | null = null) => {
  completeTaskRun(id, { ok: !error, notifyUser: false, resultText, chatId: null, delivered: false, error });
  db.prepare('UPDATE task_runs SET started_at = ?, finished_at = ? WHERE id = ?').run(startedAt, finishedAt, id);
};

try {
  db.prepare("INSERT INTO users (id,name,status) VALUES (81,'Owner','approved'), (83,'Other','approved')").run();
  db.prepare('UPDATE users SET timezone_confirmed = 1, timezone_offset = 0 WHERE id = ?').run(owner);
  const scheduled = await callRuntimeTool(owner, 'schedule_task', {
    task_type: 'message', payload: 'SDK setup', delay_seconds: 3600, target_mode: 'new_chat', response_format: 'json',
  }, signal) as { task_id: number; next_run_at: number };
  assert.ok(Number.isInteger(scheduled.task_id));
  const list = (account: number) => callRuntimeTool(account, 'get_my_tasks', { status: 'all', response_format: 'json' }, signal);
  const { tasks } = await list(owner) as { tasks: { id: number; execute_at: number }[] };
  assert.equal(tasks[0].id, scheduled.task_id);
  assert.equal(tasks[0].execute_at, scheduled.next_run_at);
  assert.deepEqual(await list(other), { tasks: [] });
  assert.equal(typeof await callRuntimeTool(owner, 'get_my_tasks', {}, signal), 'string');
  assert.deepEqual(await read(owner, scheduled.task_id), {
    task_id: scheduled.task_id, next_run_at: scheduled.next_run_at, task_status: 'pending', latest_run: null, last_success: null,
  });
  const next = Math.floor(Date.now() / 1000) + 3600;
  const taskId = createTask(owner, next, 'ai_instruction', 'Read ordinary data', 'daily');
  const before = { task_id: taskId, task_status: 'pending', next_run_at: next, latest_run: null, last_success: null };
  assert.deepEqual(await read(owner, taskId), before);
  assert.deepEqual(await read(other, taskId), { error: 'task_not_found' });
  assert.deepEqual(await read(owner, taskId + 999), { error: 'task_not_found' });
  for (const invalid of [0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1, undefined])
    assert.deepEqual(await read(owner, invalid), { error: 'invalid_task_id' });

  startTaskRun(taskId, owner, false);
  stampRun(startTaskRun(taskId, owner, true), 1, 900, 'test run');
  stampRun(startTaskRun(taskId, other, false), 1, 1000, 'foreign journal row');
  assert.deepEqual(await read(owner, taskId), before, 'running, test and foreign rows are ignored');
  const success = startTaskRun(taskId, owner, false);
  stampRun(success, 20, 30, 'silent result');
  assert.deepEqual(await read(owner, taskId), {
    ...before,
    latest_run: { id: success, status: 'done', started_at: 20, finished_at: 30, error: null },
    last_success: { id: success, finished_at: 30, result_text: 'silent result' },
  }, 'a silent success is readable and the text appears once');
  const failure = startTaskRun(taskId, owner, false);
  stampRun(failure, 10, 40, '', 'provider_failed');
  assert.deepEqual(await read(owner, taskId), {
    ...before,
    latest_run: { id: failure, status: 'error', started_at: 10, finished_at: 40, error: 'provider_failed' },
    last_success: { id: success, finished_at: 30, result_text: 'silent result' },
  }, 'the latest completion wins independently of start time');
  const noSuccess = createTask(owner, next, 'message', 'First failure');
  stampRun(startTaskRun(noSuccess, owner, false), 1, 2, '', 'failed');
  assert.equal((await read(owner, noSuccess) as any).last_success, null);

  const roleplay = (await createConfiguredChat(owner, {})).chatId;
  updateChatMemorySettings(owner, roleplay, { roleplay_mode: 1 });
  assert(!runtimeToolCatalog(owner, roleplay).some(tool => tool.function.name === 'get_task_result'));
  await assert.rejects(() => read(owner, taskId, roleplay), /runtime_tool_unavailable/);
  const listsAvailable = () => {
    const names = runtimeToolCatalog(owner).map(tool => tool.function.name);
    return ['get_my_tasks', 'get_task_result'].map(name => names.includes(name));
  };
  const setFlags = (flags: object) => db.prepare('UPDATE users SET feature_flags = ? WHERE id = ?')
    .run(JSON.stringify(flags), owner);
  assert.deepEqual(listsAvailable(), [true, true]);
  setFlags({ disable_pc_control_lite: true });
  assert.deepEqual(listsAvailable(), [true, true]);
  for (const flags of [{ disable_pc_control_full: true }, { disable_personal: true }]) {
    setFlags(flags);
    assert.deepEqual(listsAvailable(), [false, false]);
    await assert.rejects(() => read(owner, taskId), /runtime_tool_unavailable/);
  }
  setFlags({});

  assert.equal(deletePendingTask(owner, taskId), true);
  assert.deepEqual(await read(owner, taskId), { error: 'task_not_found' }, 'a deleted task no longer exposes its journal');
  console.log('PASS task result tool: canonical dispatch, policy, account ownership, completed non-test runs, preserved success, and deletion.');
} finally {
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
