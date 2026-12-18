import { randomUUID } from 'node:crypto';
import { runSubagent, type RunSubagentParams } from './runner.js';
import type { SubagentResult } from './types.js';

export type BackgroundSubagentScope = { userId: number; chatId?: number; viewId?: string; namespace?: string };
export type BackgroundSubagentResult =
  | { subagentId: string; status: 'completed'; result: SubagentResult }
  | { subagentId: string; status: 'failed'; error: string }
  | { subagentId: string; status: 'cancelled'; result?: SubagentResult };

type Job = {
  id: string;
  scope: BackgroundSubagentScope;
  controller: AbortController;
  clarifications: string[];
  result?: BackgroundSubagentResult;
};

const jobs = new Map<string, Job>();
const completed: string[] = [];

function inScope(a: BackgroundSubagentScope, b: BackgroundSubagentScope) {
  return a.userId === b.userId && a.chatId === b.chatId && a.viewId === b.viewId
    && a.namespace === b.namespace;
}

function activeJobs(scope: BackgroundSubagentScope) {
  return [...jobs.values()].filter(job => !job.result && !job.controller.signal.aborted && inScope(job.scope, scope));
}

export function startBackgroundSubagent(
  scope: BackgroundSubagentScope, params: RunSubagentParams,
  options: { singleActive?: boolean; retainResult?: boolean; onResult?: (result: BackgroundSubagentResult) => unknown | Promise<unknown> } = {},
) {
  params.ctx.signal?.throwIfAborted();
  const active = options.singleActive ? activeJobs(scope)[0] : undefined;
  if (active) return { status: 'busy' as const, subagent_id: active.id };
  const job: Job = { id: randomUUID(), scope, controller: new AbortController(), clarifications: [] };
  jobs.set(job.id, job);
  const ctx = params.ctx;
  void Promise.resolve().then(async () => {
    try {
      const result = await runSubagent({
        ...params,
        ctx: {
          ...ctx, signal: job.controller.signal,
          desktopActionSink: ctx.desktopActionSink ? { value: null } : undefined,
        },
        takeClarifications: () => job.clarifications.splice(0),
      });
      job.result = job.controller.signal.aborted
        ? { subagentId: job.id, status: 'cancelled', result }
        : result.aborted
        ? { subagentId: job.id, status: 'failed', error: result.summary }
        : { subagentId: job.id, status: 'completed', result };
    } catch (error) {
      job.result = job.controller.signal.aborted
        ? { subagentId: job.id, status: 'cancelled' }
        : { subagentId: job.id, status: 'failed', error: error instanceof Error ? error.message : String(error) };
    }
    if (options.retainResult === false) jobs.delete(job.id);
    else {
      completed.push(job.id);
      if (completed.length > 200) jobs.delete(completed.shift()!);
    }
    await options.onResult?.(job.result);
  }).catch(error => console.warn('[subagent] background result notification failed:', error));
  return { status: 'started' as const, subagent_id: job.id };
}

function findActiveJob(scope: BackgroundSubagentScope, id?: string): Job | 'id_required' | undefined {
  const active = activeJobs(scope);
  if (id) return active.find(job => job.id === id);
  return active.length > 1 ? 'id_required' : active[0];
}

export function clarifyBackgroundSubagent(scope: BackgroundSubagentScope, clarification: string, id?: string) {
  const job = findActiveJob(scope, id);
  if (!job || job === 'id_required') return { status: job ?? 'idle' };
  const text = clarification.trim().slice(0, 16_000);
  if (!text) return { status: 'invalid' };
  job.clarifications.push(text);
  return { status: 'updated', subagent_id: job.id };
}

export function cancelBackgroundSubagent(scope: BackgroundSubagentScope, id?: string) {
  const job = findActiveJob(scope, id);
  if (!job || job === 'id_required') return { status: job ?? 'idle' };
  job.controller.abort();
  return { status: 'cancelled', subagent_id: job.id };
}

export function cancelBackgroundSubagents(scope: BackgroundSubagentScope): void {
  for (const job of activeJobs(scope)) job.controller.abort();
}

export function getBackgroundSubagentStatus(scope: BackgroundSubagentScope, id: string) {
  const job = jobs.get(id);
  if (!job || !inScope(job.scope, scope)) return { status: 'missing' };
  if (job.controller.signal.aborted) return { status: 'cancelled', subagent_id: id };
  if (!job.result) return { status: 'working', subagent_id: id };
  if (job.result.status === 'failed') return { status: 'failed', subagent_id: id, error: job.result.error };
  if (job.result.status === 'cancelled') return { status: 'cancelled', subagent_id: id };
  const { answer, summary, toolCallsHistory } = job.result.result;
  return { status: 'completed', subagent_id: id, answer, summary, tools_used: toolCallsHistory.map(call => call.tool) };
}
