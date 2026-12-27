import { db } from '../db.js';
import { calendarDayFormatter } from './chat-activity-counts.js';
import { isDesktopOnline, wsClients } from '../ws-clients.js';
import { getBanRecord } from './bans.js';
import { allModels, getModelSettings } from './model-settings.js';
import { quotaView } from './monthly-usage.js';
import { loadPlanLimitsFromDb } from './plan-limits.js';
import { getLastServerAccessKeyForUser } from './server-access-keys.js';

function desktopStatus(id: number) {
  const client = wsClients.get(id);
  return {
    online: isDesktopOnline(id),
    connected_at: client?.connectedAt ?? null,
    last_activity_at: client?.lastMessageAt ?? null,
  };
}

export function adminUsers() {
  const total = Number((db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count) || 0;
  const users = db.prepare(`
    SELECT
      u.id,
      u.name,
      u.role,
      u.is_admin,
      u.status,
      u.plan,
      u.weekly_tokens_used,
      u.weekly_tokens_quota,
      u.weekly_window_started_at,
      u.weekly_cost_used,
      u.weekly_cost_quota,
      u.language,
      u.created_at,
      COUNT(cm.id) AS message_count,
      MAX(cm.created_at) AS last_message_at,
      (
        SELECT SUM(COALESCE(utu.actual_cost_usd, utu.estimated_cost_usd, 0))
        FROM user_token_usage utu
        WHERE utu.user_id = u.id
      ) AS total_cost_usd
    FROM users u
    LEFT JOIN chat_messages cm ON cm.user_id = u.id
    GROUP BY u.id
    ORDER BY COALESCE(MAX(cm.created_at), u.created_at) DESC, u.id DESC
    LIMIT 500
  `).all() as Array<{
    id: number;
    name: string | null;
    role: string;
    is_admin: number;
    status: string;
    plan: string;
    weekly_tokens_used: number;
    weekly_tokens_quota: number;
    weekly_window_started_at: number;
    weekly_cost_used: number;
    weekly_cost_quota: number;
    language: string | null;
    created_at: string | null;
    message_count: number;
    last_message_at: string | null;
    total_cost_usd: number | null;
  }>;

  const planLimitsMap = loadPlanLimitsFromDb();

  const identitiesByAccount = new Map<number, Array<{
    provider: string;
    provider_subject: string;
    username: string | null;
  }>>();

  if (users.length > 0) {
    const placeholders = users.map(() => '?').join(', ');
    const identities = db.prepare(`
      SELECT account_id, provider, provider_subject, username
      FROM account_identities
      WHERE account_id IN (${placeholders})
      ORDER BY id ASC
    `).all(...users.map(user => user.id)) as Array<{
      account_id: number;
      provider: string;
      provider_subject: string;
      username: string | null;
    }>;

    for (const identity of identities) {
      const accountIdentities = identitiesByAccount.get(identity.account_id) || [];
      accountIdentities.push({
        provider: identity.provider,
        provider_subject: identity.provider_subject,
        username: identity.username,
      });
      identitiesByAccount.set(identity.account_id, accountIdentities);
    }
  }

  return {
    users: users.map(user => {

      const planLimits = planLimitsMap[user.plan as keyof typeof planLimitsMap] ?? planLimitsMap.free;
      const isBudget = planLimits.billing_mode === 'budget';
      const quotaUsed = isBudget ? user.weekly_cost_used : user.weekly_tokens_used;
      const quotaTotal = isBudget ? user.weekly_cost_quota : user.weekly_tokens_quota;
      const quotaPercent = quotaTotal > 0
        ? Math.min(100, Math.round((Number(quotaUsed) || 0) / quotaTotal * 100))
        : 0;

      return {
        ...user,
        account_id: user.id,
        is_admin: user.is_admin === 1 || user.role === 'admin',
        message_count: Number(user.message_count) || 0,
        quota_percent: quotaPercent,
        identities: identitiesByAccount.get(user.id) || [],
        desktop: desktopStatus(user.id),
      };
    }),
    total,
    limited: total > users.length,
  };
}

export function adminUser(userId: number) {
  // Roll the monthly usage window forward first so admins see live counters.
  const quota = quotaView(userId);
  const user = db.prepare(`
    SELECT
      id, name, role, is_admin, status, plan, language, created_at,
      daily_message_count,
      weekly_tokens_used, weekly_tokens_quota, weekly_window_started_at,
      weekly_cost_used, weekly_cost_quota, weekly_cost_quota_limit,
      total_web_search_count, total_web_reader_count, total_image_gen_count,
      total_message_length, preferred_model, reasoning_level,
      max_context_tokens_limit, max_context_tokens, attachment_max_tokens
    FROM users
    WHERE id = ?
  `).get(userId) as Record<string, unknown> | undefined;
  if (!user) return null;

  const messageStats = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN role = 'user' THEN 1 ELSE 0 END) AS user_messages,
      SUM(CASE WHEN role = 'assistant' THEN 1 ELSE 0 END) AS assistant_messages,
      MAX(created_at) AS last_message_at
    FROM chat_messages
    WHERE user_id = ?
  `).get(userId) as {
    total: number;
    user_messages: number;
    assistant_messages: number;
    last_message_at: string | null;
  };
  const chatCount = Number((db.prepare('SELECT COUNT(*) AS count FROM user_chats WHERE user_id = ?').get(userId) as { count: number }).count) || 0;
  const totalCostRow = db.prepare(`
    SELECT SUM(COALESCE(actual_cost_usd, estimated_cost_usd, 0)) AS total_cost_usd
    FROM user_token_usage
    WHERE user_id = ?
  `).get(userId) as { total_cost_usd: number | null };
  const identities = db.prepare(`
    SELECT provider, provider_subject, username, created_at, updated_at
    FROM account_identities
    WHERE account_id = ?
    ORDER BY id ASC
  `).all(userId);
  const subscription = db.prepare(`
    SELECT plan, started_at, ends_at
    FROM user_plan_subscriptions
    WHERE user_id = ? AND is_current = 1
    ORDER BY id DESC LIMIT 1
  `).get(userId) || null;
  const planLimitsMap = loadPlanLimitsFromDb();
  const planLimits = planLimitsMap[String(user.plan) as keyof typeof planLimitsMap] ?? planLimitsMap.free;

  return {
    user: {
      ...user,
      is_admin: user.is_admin === 1 || user.role === 'admin',
      billing_mode: planLimits.billing_mode,
      quota,
      identities,
      messages: {
        total: Number(messageStats.total) || 0,
        user: Number(messageStats.user_messages) || 0,
        assistant: Number(messageStats.assistant_messages) || 0,
        last_message_at: messageStats.last_message_at,
      },
      chats_count: chatCount,
      total_cost_usd: Number(totalCostRow.total_cost_usd) || 0,
      ban: getBanRecord(userId) || null,
      subscription,
      last_server_access_key: getLastServerAccessKeyForUser(userId),
      desktop: desktopStatus(userId),
    },
  };
}

export type UsageDates = { from?: unknown; to?: unknown; timeZone?: unknown };

function usagePeriod({ from, to = from, timeZone = 'UTC' }: UsageDates):
  { period: { from: string; to: string; timeZone: string; start: number; end: number } | null } | { error: string } {
  if (from === undefined && to === undefined) return { period: null };
  const valid = (date: unknown): date is string => typeof date === 'string' &&
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date;
  if (!valid(from) || !valid(to) || from > to || typeof timeZone !== 'string') return { error: 'invalid_usage_period' };

  let localDay: ReturnType<typeof calendarDayFormatter>;
  try { localDay = calendarDayFormatter(timeZone); }
  catch { return { error: 'invalid_time_zone' }; }

  // Find the first second of the day (or the next day). Local days aren't always 24 hours.
  function boundary(date: string, after: boolean) {
    const midnight = Date.parse(date) / 1000;
    let low = midnight - 86400, high = midnight + 2 * 86400;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const day = localDay(mid);
      if (day < date || (after && day === date)) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  return { period: { from, to, timeZone, start: boundary(from, false), end: boundary(to, true) } };
}

export function adminUserUsage(userId: number, dates: UsageDates = {}) {
  const range = usagePeriod(dates);
  if ('error' in range) return range;
  const { period } = range;
  const user = db.prepare(`
    SELECT id, plan, weekly_tokens_used, weekly_tokens_quota, weekly_window_started_at
    FROM users WHERE id = ?
  `).get(userId) as { id: number; plan: string; weekly_tokens_used: number; weekly_tokens_quota: number; weekly_window_started_at: number } | undefined;
  if (!user) return null;

  const now = Math.floor(Date.now() / 1000);
  const windowStart = user.weekly_window_started_at || now;
  const windowEnd = windowStart + 7 * 24 * 60 * 60;

  // Keep the existing quota query when no calendar dates were requested.
  const bounds = period ? [period.start, period.end] : [windowStart];
  const byModel = db.prepare(`
    SELECT
      model_id,
      MAX(model_name) AS model_name,
      route,
      MAX(provider_name) AS provider_name,
      SUM(prompt_tokens) AS prompt_tokens,
      SUM(completion_tokens) AS completion_tokens,
      SUM(cache_hit_tokens) AS cache_hit_tokens,
      SUM(cache_miss_tokens) AS cache_miss_tokens,
      SUM(reasoning_tokens) AS reasoning_tokens,
      SUM(total_tokens) AS total_tokens,
      SUM(charged_tokens) AS charged_tokens,
      SUM(CASE WHEN charged_tokens = 0 THEN 1 ELSE 0 END) AS free_requests,
      SUM(CASE WHEN aborted = 1 THEN 1 ELSE 0 END) AS aborted_requests,
      SUM(estimated_cost_usd) AS estimated_cost_usd,
      SUM(actual_cost_usd) AS actual_cost_usd,
      SUM(COALESCE(actual_cost_usd, estimated_cost_usd)) AS cost_usd,
      COUNT(*) - COUNT(COALESCE(actual_cost_usd, estimated_cost_usd)) AS unpriced,
      COUNT(*) AS request_count
    FROM user_token_usage
    WHERE user_id = ? AND created_at >= ? ${period ? 'AND created_at < ?' : ''}
    GROUP BY model_id, route
    ORDER BY SUM(COALESCE(actual_cost_usd, estimated_cost_usd, 0)) DESC
  `).all(userId, ...bounds) as Array<{
    model_id: string | null;
    model_name: string | null;
    route: string | null;
    provider_name: string | null;
    prompt_tokens: number;
    completion_tokens: number;
    cache_hit_tokens: number;
    cache_miss_tokens: number;
    reasoning_tokens: number;
    total_tokens: number;
    charged_tokens: number;
    free_requests: number;
    aborted_requests: number;
    estimated_cost_usd: number | null;
    actual_cost_usd: number | null;
    cost_usd: number | null;
    unpriced: number;
    request_count: number;
  }>;

  // Different cards can share a provider model, including across PRO, LITE and manual routes.
  const modelNames = new Map(allModels(getModelSettings()).filter(m => m.model).map(m => [m.uniqueId, m.name?.trim()]));

  const totals = byModel.reduce((sum, row) => {
    sum.request_count += row.request_count;
    sum.total_tokens += row.total_tokens;
    sum.cache_hit_tokens += row.cache_hit_tokens;
    sum.charged_tokens += row.charged_tokens;
    sum.unpriced += row.unpriced;
    if (row.cost_usd !== null) sum.cost_usd = (sum.cost_usd ?? 0) + row.cost_usd;
    return sum;
  }, { request_count: 0, total_tokens: 0, cache_hit_tokens: 0, charged_tokens: 0, unpriced: 0, cost_usd: null as number | null });

  return {
    period, totals,
    user: {
      id: user.id,
      plan: user.plan,
      weekly_tokens_used: user.weekly_tokens_used || 0,
      weekly_tokens_quota: user.weekly_tokens_quota || 0,
      weekly_window_started_at: windowStart,
      weekly_window_ends_at: windowEnd,
    },
    by_model: byModel.map(row => ({
      ...row,
      model_name: (row.model_id && modelNames.get(row.model_id)) || row.model_name?.trim() || null,
    })),
  };
}
