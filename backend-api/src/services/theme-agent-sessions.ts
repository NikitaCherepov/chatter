import { parseListPage } from './list-page.js';
import type express from 'express';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { chargeAgentCall, type runAgent, type RunAgentParams } from './agent-runner.js';
import {
  compactContext,
  contextWindowTokens,
  summaryMessage,
  isContextOverflow,
  type ContextHistory,
} from './context-compaction.js';
import { summarizeContextMessages } from './context-summary-agent.js';

type Key = { sessionScope: string; sessionId: string; requestId?: string };
const validId = (id: unknown) => typeof id === 'string' && /^[a-zA-Z0-9._:-]{1,160}$/.test(id);
export function validSession(p: any): p is Key {
  return (
    typeof p?.sessionScope === 'string' &&
    !!p.sessionScope.trim() &&
    p.sessionScope.length <= 200 &&
    validId(p.sessionId) &&
    (p.requestId === undefined || validId(p.requestId))
  );
}

const fields =
  'id,scope,sessionId,name,updatedAt,turnCount,totalTokens,contextTokens,lastRequestId';
function lookup(userId: number, key: Key) {
  return db
    .prepare(
      'SELECT ' +
        fields +
        ',systemPrompt,summary,archivedThrough FROM theme_agent_sessions WHERE user_id=? AND scope=? AND sessionId=?',
    )
    .get(userId, key.sessionScope, key.sessionId) as any;
}

function read(session: any, before?: number) {
  if (!session) return { session: null, turns: [], more: false };
  const rows = db
    .prepare(
      `SELECT id,input,output,createdAt,totalTokens,cacheHitTokens FROM theme_agent_turns
    WHERE session=? AND id<? ORDER BY id DESC LIMIT 21`,
    )
    .iterate(session.id, before ?? Number.MAX_SAFE_INTEGER);
  // Keep history pages below the desktop document bridge payload limit.
  const turns = [];
  let bytes = Buffer.byteLength(JSON.stringify(session));
  for (const row of rows) {
    bytes += Buffer.byteLength(JSON.stringify(row));
    if (turns.length === 20 || (turns.length && bytes > 8 * 1024 * 1024))
      return { session, turns: turns.reverse(), more: true };
    turns.push(row);
  }
  return { session, turns: turns.reverse(), more: false };
}

// Invalidate the lease on clear so a late stream cannot resurrect deleted history.
const erase = db.transaction((userId: number, id: number, remove: boolean) => {
  if (remove)
    db.prepare('DELETE FROM theme_agent_sessions WHERE id=? AND user_id=?').run(id, userId);
  else {
    db.prepare(
      'DELETE FROM theme_agent_turns WHERE session IN (SELECT id FROM theme_agent_sessions WHERE id=? AND user_id=?)',
    ).run(id, userId);
    db.prepare(
      `UPDATE theme_agent_sessions SET summary='',systemPrompt='',archivedThrough=0,turnCount=0,
      contextTokens=0,totalTokens=0,lastRequestId=NULL,lease=NULL,expires=NULL,updatedAt=? WHERE id=? AND user_id=?`,
    ).run(Date.now(), id, userId);
  }
  return { ok: true };
});

export function registerSessionRoutes(
  app: ReturnType<typeof express>,
  account: (req: any) => number,
) {
  const base = '/api/v1/ai/sessions';
  app.get(base, (req, res) => {
    const page = parseListPage(req.query, 500);
    if (!page) return res.status(400).json({ error: 'ai_invalid_request' });
    const { limit, offset, search } = page;
    const where = search ? ' AND text_contains(name||char(10)||scope||char(10)||sessionId,@search)' : '';
    const sessions = db
      .prepare(
        'SELECT ' +
          fields +
          ',COUNT(*) OVER(PARTITION BY scope) scopeCount FROM theme_agent_sessions WHERE user_id=@userId' +
          where +
          ' ORDER BY MAX(updatedAt) OVER(PARTITION BY scope) DESC,scope,updatedAt DESC,id DESC LIMIT @limit OFFSET @offset',
      )
      .all({ userId: account(req), search, limit: limit + 1, offset });
    const more = sessions.length > limit;
    if (more) sessions.pop();
    res.json({ sessions, more });
  });
  const invalid = (res: import('node:http').ServerResponse & { status(code: number): any }) =>
    res.status(400).json({ error: 'ai_invalid_request' });
  const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
  app.get(base + '/:id', (req, res) => {
    const before = Number(req.query.before ?? Number.MAX_SAFE_INTEGER);
    if (!positive(before) || !positive(Number(req.params.id))) return invalid(res);
    const session = db
      .prepare(
        'SELECT ' +
          fields +
          ',systemPrompt,summary FROM theme_agent_sessions WHERE user_id=? AND id=?',
      )
      .get(account(req), Number(req.params.id));
    if (!session) return res.status(404).json({ error: 'session_not_found' });
    res.json(read(session, before));
  });
  app.delete([base + '/:id', base + '/:id/history'], (req, res) => {
    if (!positive(Number(req.params.id))) return invalid(res);
    res.json(
      erase(account(req), Number(req.params.id), !req.path.replace(/\/$/, '').endsWith('/history')),
    );
  });
  app.post('/api/v1/ai/session', (req, res) => {
    const p = req.body,
      userId = account(req);
    if (!validSession(p)) return invalid(res);
    const { action, before } = req.body;
    if (!['clear', 'remove', 'get'].includes(action) || (before !== undefined && !positive(before)))
      return invalid(res);
    const session = lookup(userId, p);
    res.json(
      action === 'get'
        ? read(session, before)
        : session
          ? erase(userId, session.id, action === 'remove')
          : { ok: true },
    );
  });
}

const leaseDuration = 610000;
const acquire = db.transaction((userId: number, key: Key, name: string, lease: string) => {
  const now = Date.now();
  db.prepare(
    'INSERT OR IGNORE INTO theme_agent_sessions(user_id,scope,sessionId,name,updatedAt) VALUES(?,?,?,?,?)',
  ).run(userId, key.sessionScope, key.sessionId, name, now);
  const session = lookup(userId, key);
  const replay =
    key.requestId &&
    (db
      .prepare('SELECT input,output FROM theme_agent_turns WHERE session=? AND requestId=?')
      .get(session.id, key.requestId) as any);
  if (
    !replay &&
    !db
      .prepare(
        'UPDATE theme_agent_sessions SET lease=?,expires=? WHERE id=? AND (lease IS NULL OR expires<=?)',
      )
      .run(lease, now + leaseDuration, session.id, now).changes
  )
    throw Error('ai_session_busy');
  return { session, replay };
});

export async function runSession(
  key: Key,
  params: RunAgentParams,
  budget: number,
  runner: typeof runAgent,
  summarize = summarizeContextMessages,
) {
  const { userId, systemPrompt, input, name, signal } = params;
  const lease = randomUUID();
  const { session: s, replay } = acquire.immediate(userId, key, name, lease);
  const stats = () => ({
    turnCount: s.turnCount,
    totalTokens: s.totalTokens,
    contextTokens: s.contextTokens,
  });
  if (replay) {
    if (replay.input !== input) throw Error('ai_request_conflict');
    return { text: replay.output, aborted: false, usage: null, session: stats() };
  }
  try {
    const turns = db
      .prepare(
        'SELECT id,input,output,contextTokens,epoch FROM theme_agent_turns WHERE session=? AND id>? ORDER BY id',
      )
      .all(s.id, s.archivedThrough) as any[];
    const messages = [{ role: 'system', content: systemPrompt }];
    const history: ContextHistory = { origins: [0], checkpoints: [], keepPairs: true };
    if (s.summary) {
      // After an interrupted generation, wait for a fresh provider measurement.
      history.awaitingProvider = s.contextTokens === 0;
      messages.push(summaryMessage(s.summary));
      history.origins.push(0);
    }
    for (const t of turns) {
      messages.push({ role: 'user', content: t.input }, { role: 'assistant', content: t.output });
      history.origins.push(t.id, t.id);
      if (t.contextTokens)
        history.checkpoints.push({
          index: messages.length,
          tokens: t.contextTokens,
          epoch: t.epoch,
        });
    }
    messages.push({ role: 'user', content: input });
    history.origins.push(Infinity);
    const epoch = () => JSON.stringify([params.preferredModel || 'auto', s.archivedThrough]);
    if (
      s.systemPrompt !== systemPrompt ||
      turns.at(-1)?.epoch !== epoch() ||
      !turns.at(-1)?.contextTokens
    )
      history.checkpoints = [];
    const maxTokens = Math.min(params.maxTokens ?? 8192, Math.max(256, Math.floor(budget * 0.2)));
    const limit = budget - maxTokens;
    let summaryTokens = 0;
    async function compact(force: boolean) {
      const result = await compactContext({
        messages,
        history,
        limit,
        windowTokens: budget,
        force,
        summarize: async (source) => {
          signal?.throwIfAborted();
          if (!db.prepare('UPDATE theme_agent_sessions SET expires=? WHERE id=? AND lease=?')
            .run(Date.now() + leaseDuration, s.id, lease).changes) throw Error('ai_session_reset');
          params.onToolStatus?.('context.compacting');
          const record = (calls: Awaited<ReturnType<typeof summarize>>['usageCalls']) => {
            for (const call of calls) {
              chargeAgentCall(userId, call.agentName, call);
              summaryTokens += call.total_tokens;
            }
          };
          let merged;
          try {
            merged = await summarize(
              {
                userId,
                chatId: 0,
                contextLimit: budget,
                preferredModel: params.preferredModel ?? null,
                preferredModelDisplayName: null,
                reasoningLevel: params.reasoningLevel ?? null,
                modelSettings: null,
                signal,
              },
              source,
            );
          } catch (e: any) {
            record(e.usageCalls ?? []);
            throw e;
          }
          record(merged.usageCalls);
          return merged.content;
        },
      });
      if (!result) return false;
      s.summary = result.content;
      s.archivedThrough = Math.max(s.archivedThrough, result.archivedThrough);
      // The summary covers committed pairs only. Keep the lease until the reply finishes.
      const now = Date.now();
      if (!db.prepare(
        'UPDATE theme_agent_sessions SET summary=?,archivedThrough=?,contextTokens=0,totalTokens=?,updatedAt=?,expires=? WHERE id=? AND lease=?',
      ).run(s.summary, s.archivedThrough, s.totalTokens + summaryTokens, now,
        now + leaseDuration, s.id, lease).changes) throw Error('ai_session_reset');
      signal?.throwIfAborted();
      params.onToolStatus?.('context.compacted');
      return true;
    }
    await compact(false);
    const run = () => {
      signal?.throwIfAborted();
      return runner({ ...params, maxTokens, conversation: messages });
    };
    const result = await run().catch(async (error) => {
      if (!isContextOverflow(error) || !(await compact(true))) throw error;
      return run();
    });
    signal?.throwIfAborted();
    if (result.aborted) return { text: result.finalText, aborted: true, usage: result.usage };
    if (!result.iterations.at(-1)?.is_final || !result.iterations.at(-1)?.content?.trim())
      throw Error('ai_empty_response');
    const usage = result.usage;
    const total = summaryTokens + (usage?.aggregate?.total_tokens ?? 0);
    s.contextTokens = contextWindowTokens(usage?.latest) ?? 0;
    s.totalTokens += total;
    s.turnCount++;
    const now = Date.now();
    db.transaction(() => {
      if (
        !db
          .prepare(
            `UPDATE theme_agent_sessions SET systemPrompt=?,name=?,updatedAt=?,summary=?,archivedThrough=?,
        turnCount=?,totalTokens=?,contextTokens=?,lastRequestId=?,lease=NULL,expires=NULL WHERE id=? AND lease=?`,
          )
          .run(
            systemPrompt,
            name,
            now,
            s.summary,
            s.archivedThrough,
            s.turnCount,
            s.totalTokens,
            s.contextTokens,
            key.requestId ?? null,
            s.id,
            lease,
          ).changes
      )
        throw Error('ai_session_reset');
      db.prepare(
        `INSERT INTO theme_agent_turns(session,requestId,input,output,createdAt,totalTokens,cacheHitTokens,contextTokens,epoch)
        VALUES(?,?,?,?,?,?,?,?,?)`,
      ).run(
        s.id,
        key.requestId ?? null,
        input,
        result.finalText,
        now,
        total,
        usage?.aggregate?.cache_hit_tokens ?? 0,
        s.contextTokens,
        epoch(),
      );
    })();
    return { text: result.finalText, aborted: false, usage, session: stats() };
  } finally {
    db.prepare(
      'UPDATE theme_agent_sessions SET lease=NULL,expires=NULL WHERE id=? AND lease=?',
    ).run(s.id, lease);
  }
}
