import { resolveAccountId } from '../../accounts.js';
import { adminUser, adminUsers, adminUserUsage } from '../../admin-users.js';
import { getMonitorStates } from '../../openrouter-monitor.js';
import { tool } from '../../settings-assistant.js';
import { adminStorage } from '../../storage-quota.js';

const userId = { type: 'integer', minimum: 1 };
const offset = { type: 'integer', minimum: 0, description: 'Continue from nextOffset in the previous result.' };

// Page the panel's results without imposing a second cutoff on the assistant.
function page<T>(rows: T[], start = 0) {
  if (!Number.isSafeInteger(start) || start < 0) return { error: 'invalid_offset' };
  const end = start + 50;
  return { rows: rows.slice(start, end), matches: rows.length, nextOffset: end < rows.length ? end : null };
}

function account(id: number) {
  return Number.isSafeInteger(id) && id > 0 ? resolveAccountId(id) : null;
}

export function adminStatisticsTools(timeZone = 'UTC', selected?: { userId: number; from: string; to: string }) {
  const date = { type: 'string', description: 'Inclusive local calendar date YYYY-MM-DD.' };
  return [
    tool('list_users', 'Users page, including accounts with no usage. Search by name, username or account ID. total is server-wide, limited means the UI list is incomplete. total_cost_usd is lifetime cost.',
      { query: { type: 'string' }, offset }, [], args => {
        if (args.query !== undefined && typeof args.query !== 'string') return { error: 'invalid_query' };
        const needle = args.query?.trim().toLowerCase().replace(/^@/, '') || '';
        const { users, total, limited } = adminUsers();
        const matches = users.filter(u => !needle ||
          [u.name, String(u.id), ...u.identities.map(i => i.username)].some(v => v?.toLowerCase().includes(needle)));
        return { total, limited, ...page(matches.map(u => ({
          id: u.id, name: u.name, role: u.role, is_admin: u.is_admin, status: u.status, plan: u.plan,
          online: u.desktop.online, message_count: u.message_count, last_message_at: u.last_message_at,
          quota_percent: u.quota_percent, total_cost_usd: u.total_cost_usd,
        })), args.offset) };
      }),
    tool('get_user', 'User details page: account, subscription, quotas, activity and lifetime cost. No chats, credentials or identity records.',
      { userId }, ['userId'], args => {
        const id = account(args.userId);
        if (!id) return { error: 'bad_user_id' };
        const result = adminUser(id);
        if (!result) return { error: 'user_not_found' };
        const { identities, last_server_access_key, ban, ...user } = result.user;
        return user;
      }),
    tool('get_user_usage', 'Model and route table. Pass from for one day or from and to for a range. Defaults to the dates on this user card or the current quota week. Totals cover all pages.',
      { userId, offset, from: date, to: date, weekly: { type: 'boolean', description: 'Use the current quota week instead of the selected dates.' } },
      ['userId'], args => {
        const id = account(args.userId);
        if (!id) return { error: 'bad_user_id' };
        const explicit = args.from !== undefined || args.to !== undefined;
        if ((explicit && args.weekly) || (args.weekly !== undefined && typeof args.weekly !== 'boolean'))
          return { error: 'invalid_usage_period' };
        const dates = explicit ? args : !args.weekly && selected?.userId === id ? selected : undefined;
        const result = adminUserUsage(id, { from: dates?.from, to: dates?.to, timeZone });
        if (!result) return { error: 'user_not_found' };
        if ('error' in result) return result;
        return { user: result.user, period: result.period, totals: result.totals, ...page(result.by_model, args.offset) };
      }),
    tool('get_storage', 'Storage page: shared attachment usage, limits and users by space used. Filter by userId. Host disk categories are only available in the panel.',
      { userId, offset }, [], args => {
        const id = account(args.userId);
        if (args.userId !== undefined && !id) return { error: 'bad_user_id' };
        const { config, usedBytes, users } = adminStorage();
        return { config, usedBytes, ...page(id ? users.filter(u => u.id === id) : users, args.offset) };
      }),
    tool('get_monitor_status', 'Current OpenRouter monitor states from Models. Filter by billing ID. No historical failure counts.',
      { uniqueId: { type: 'string' }, offset }, [], args => {
        const states = getMonitorStates().filter(m => args.uniqueId === undefined || m.model_id === args.uniqueId);
        return page(states.map(m => ({
          model: m.model_id, provider: m.provider_slug, status: m.status, checkedAt: m.last_check_at,
          missingSince: m.unavailable_since, replacement: m.replacement_provider_slug,
        })), args.offset);
      }),
  ];
}
