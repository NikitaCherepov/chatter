import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.API_DB_PATH = path.join(os.tmpdir(), `chatter-admin-usage-${process.pid}-${Date.now()}.sqlite`);
const { db } = await import('../src/db.js');
const { adminUserUsage } = await import('../src/services/admin-users.js');
db.prepare("INSERT INTO users (id,name,weekly_window_started_at) VALUES (1,'Test',unixepoch('2024-03-12'))").run();
const insert = db.prepare(`INSERT INTO user_token_usage
  (user_id, model_id, created_at, total_tokens, actual_cost_usd, estimated_cost_usd)
  VALUES (1, 'model', unixepoch(?), ?, ?, ?)`);
insert.run('2024-03-10 04:59:59', 1, null, null);
insert.run('2024-03-10 05:00:00', 2, 1, 2);
insert.run('2024-03-11 03:59:59', 4, null, 3);
insert.run('2024-03-11 04:00:00', 8, null, null);
insert.run('2024-03-12 04:00:00', 16, 5, null);

const day = { from: '2024-03-10', timeZone: 'America/New_York' };
function usage(dates = {}) {
  const result = adminUserUsage(1, dates);
  assert(result && 'totals' in result);
  return result;
}
const march = usage(day);
assert.equal(march.totals.total_tokens, 6);
assert.equal(march.totals.cost_usd, 4);
assert.equal(march.by_model[0].request_count, 2);
const range = usage({ ...day, to: '2024-03-11' });
assert.equal(range.totals.total_tokens, 14);
assert.equal(range.totals.unpriced, 1);
const fall = usage({ ...day, from: '2024-11-03' }).period!;
assert.equal(fall.end - fall.start, 25 * 3600);
assert.deepEqual(usage({ from: '2024-03-09' }).by_model, []);
assert.equal(usage().totals.total_tokens, 16);
for (const dates of [{ from: '2024-02-31' }, { ...day, to: '2024-03-09' }, { to: day.from }]) {
  assert.deepEqual(adminUserUsage(1, dates), { error: 'invalid_usage_period' });
}
assert.deepEqual(adminUserUsage(1, { ...day, timeZone: 'Bad/Zone' }), { error: 'invalid_time_zone' });
db.close();
console.log('admin usage date tests passed');
