import { db } from '../../../db.js';
import { adminStorage } from '../../storage-quota.js';
import { getMonitorStates } from '../../openrouter-monitor.js';
import { tool } from '../../settings-assistant.js';

const dimensions = {
  model: 'model_id', route: 'route', user: 'user_id',
  provider: "COALESCE(NULLIF(upstream_provider_slug,''),provider_name)",
  day: "date(created_at,'unixepoch')",
};
const measures = {
  cost: 'usd', requests: 'requests', tokens: 'tokens', aborted: 'aborted', charged: 'charged',
};
const totals = `COUNT(*) requests, SUM(total_tokens) tokens, SUM(charged_tokens) charged,
  SUM(prompt_tokens) prompt, SUM(completion_tokens) completion, SUM(cache_hit_tokens) cacheHit,
  SUM(cache_miss_tokens) cacheMiss, SUM(aborted) aborted,
  SUM(actual_cost_usd) actualUsd, SUM(CASE WHEN actual_cost_usd IS NULL THEN estimated_cost_usd END) estimatedUsd,
  SUM(COALESCE(actual_cost_usd,estimated_cost_usd)) usd,
  COUNT(*)-COUNT(COALESCE(actual_cost_usd,estimated_cost_usd)) unpriced`;

export function adminStatisticsTool() {
  const options = (values: string[]) => ({ type: 'string', enum: values });
  return tool('get_statistics',
    'Read usage, storage or current OpenRouter monitor. Usage defaults to last 7 UTC days including today. from inclusive, until exclusive YYYY-MM-DD. Top 20 plus totals, usd includes estimates where actual cost is missing.',
    { report: options(['usage','storage','monitor']), groupBy: options(Object.keys(dimensions)),
      orderBy: options(Object.keys(measures)), from: { type: 'string' }, until: { type: 'string' },
      userId: { type: 'integer', minimum: 1 }, uniqueId: { type: 'string' }, route: { type: 'string' } },
    ['report'], ({ report, groupBy = 'model', orderBy = 'cost', from, until, userId, uniqueId, route }) => {
      if (report !== 'usage' && [from, until, route].some(v => v !== undefined))
        return { error: 'snapshot_only', hint: 'Only usage accepts a period or route.' };
      if ((report === 'storage' && uniqueId !== undefined) || (report === 'monitor' && userId !== undefined))
        return { error: 'invalid_filter', hint: 'Use uniqueId for monitor, userId for storage.' };
      if (report === 'storage') {
        const { config, disk, users, usedBytes } = adminStorage();
        return { config, disk, usedBytes, accounts: users.length, users: users.filter(u => userId === undefined || u.id === userId).slice(0, 20) };
      }
      if (report === 'monitor') {
        const rows = getMonitorStates().filter(m => uniqueId === undefined || m.model_id === uniqueId);
        return { total: rows.length, states: rows.slice(0, 40).map(m => ({
          model: m.model_id, provider: m.provider_slug, status: m.status, checkedAt: m.last_check_at,
          missingSince: m.unavailable_since, replacement: m.replacement_provider_slug,
        })) };
      }
      if (report !== 'usage' || typeof groupBy !== 'string' || typeof orderBy !== 'string' ||
          !Object.hasOwn(dimensions, groupBy) || !Object.hasOwn(measures, orderBy))
        return { error: 'invalid_report' };
      const date = (v: string) => {
        const ms = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(v) : NaN;
        return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(v) ? ms / 1000 : NaN;
      };
      const day = 86400;
      const end = until === undefined ? (Math.floor(Date.now() / 86400000) + 1) * day : date(until);
      const start = from === undefined ? end - 7 * day : date(from);
      if (!(end > start) || end - start > 366 * day) return { error: 'invalid_period', hint: 'Use 1–366 UTC days. until is exclusive.' };
      const params: (number | string)[] = [start, end];
      let where = 'FROM user_token_usage WHERE created_at >= ? AND created_at < ?';
      for (const [key, value] of Object.entries({ user_id: userId, model_id: uniqueId, route })) {
        if (value === undefined) continue;
        if (key === 'user_id' ? !Number.isSafeInteger(value) || value <= 0 : typeof value !== 'string')
          return { error: 'invalid_filter', key };
        where += ' AND ' + key + ' = ?';
        params.push(value);
      }
      const dimension = dimensions[groupBy as keyof typeof dimensions];
      const order = measures[orderBy as keyof typeof measures];
      const label = groupBy === 'user' ? ', (SELECT name FROM users WHERE id=user_id) AS name' :
        groupBy === 'model' ? ', MAX(model_name) AS name' : '';
      return { fromUTC: new Date(start * 1000).toISOString(), untilExclusiveUTC: new Date(end * 1000).toISOString(),
        groupBy, totals: db.prepare('SELECT ' + totals + ' ' + where).get(...params),
        rows: db.prepare(`SELECT ${dimension} AS bucket ${label}, ${totals} ${where}
          GROUP BY ${dimension} ORDER BY ${order} DESC, bucket LIMIT 20`).all(...params) };
    });
}
