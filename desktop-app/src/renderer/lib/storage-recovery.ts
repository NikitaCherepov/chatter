import { accountScope, instanceKey } from './storage-identity';
import { captureDesktopRequestScope, trackDesktopOperation } from './api';

const globals = ['chatter_tool_map_data', 'chatter_tool_notebook_draft', 'chatter_expanded_folders', 'pixel_avatar_mood'];
const ownerKey = (source: string) => 'chatter_recovered_by:' + source;

function validSource(base: string) {
  try {
    const url = new URL(base);
    return /^https?:\/\//i.test(base) && !url.search && !url.hash && !url.username && !url.password &&
      (!instanceKey().startsWith('local:') || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch { return false; }
}

export function previousAddresses() {
  const [, user] = JSON.parse(accountScope());
  const addresses = new Set<string>();
  for (const key of Object.keys(localStorage)) {
    if (!/^(chatter_workspace|chatter_tool_notebook_draft|chatter_chat_view|chatter_theme_permissions|chatter:player-survey):/.test(key)) continue;
    try {
      const row = JSON.parse(key.slice(key.indexOf('[')));
      const [base, id] = row[0]?.startsWith('[') ? JSON.parse(row[0]) : row;
      if (id !== user || !validSource(base)) continue;
      const owner = localStorage.getItem(ownerKey(JSON.stringify([base, id])));
      if (!owner || owner === accountScope()) addresses.add(base);
    } catch { /* Ignore malformed legacy keys. */ }
  }
  return [...addresses];
}

function copy(source: string, target: string) {
  const value = localStorage.getItem(source);
  if (value === null) return 0;
  const current = localStorage.getItem(target);
  if (current === null) { localStorage.setItem(target, value); return 1; }
  // The workspace is written on mount, even before the first user action.
  if (!target.startsWith('chatter_workspace:')) return 0;
  let saved, next;
  try { saved = JSON.parse(value); next = JSON.parse(current); } catch { return 0; }
  let added = 0;
  for (const [field, id] of [['presets','name'], ['tabs','id']]) {
    if (!Array.isArray(saved?.[field]) || !Array.isArray(next?.[field])) continue;
    for (const item of saved[field]) {
      if (!item || next[field].some((other: any) => other?.[id] === item[id])) continue;
      next[field].push(item);
      added++;
    }
  }
  if (next?.windows === 'main' && saved?.windows && saved.windows !== 'main') {
    next.windows = saved.windows;
    added++;
  }
  if (added) localStorage.setItem(target, JSON.stringify(next));
  return added;
}

export async function recoverStorage(base: string, includeGlobal: boolean, mcp: boolean) {
  const target = accountScope(), [instance, user] = JSON.parse(target);
  const scopeCurrent = captureDesktopRequestScope();
  if (!user || !/^(server|local):/.test(instance) || !validSource(base)) throw Error('storage_source');
  const source = JSON.stringify([base, user]);
  const claims = [ownerKey(source)];
  if (includeGlobal) claims.push(ownerKey('global'));
  for (const key of claims) {
    const owner = localStorage.getItem(key);
    if (owner && owner !== target) throw Error('storage_claimed');
  }
  // Reserve before asynchronous copies. A retry by the same owner is idempotent.
  for (const key of claims) localStorage.setItem(key, target);
  let count = await trackDesktopOperation(window.electronAPI.recoverStorage(base, target, mcp));
  if (!scopeCurrent()) throw Error('storage_scope_changed');
  for (const key of Object.keys(localStorage)) {
    if (key === 'chatter_tool_notebook_draft:' + source) count += copy(key, 'chatter_tool_notebook_draft:' + target);
    if (/^(chatter_workspace|chatter:player-survey|chatter:questionnaire):/.test(key)) {
      const prefix = source.slice(0, -1);
      const tail = key.slice(key.indexOf('['));
      if (tail === source || tail.startsWith(prefix + ',')) count += copy(key, key.replace(prefix, () => target.slice(0, -1)));
    }
    if (/^(chatter_chat_view|chatter_theme_permissions):/.test(key) && key.includes(JSON.stringify(source))) {
      count += copy(key, key.replace(JSON.stringify(source), () => JSON.stringify(target)));
    }
    for (const name of ['extension-updates', 'theme-library']) {
      const prefix = JSON.stringify([name, base, user]).slice(0, -1);
      if (key.startsWith(prefix + ',')) count += copy(key, JSON.stringify([name, instance, user]).slice(0, -1) + key.slice(prefix.length));
    }
  }
  if (includeGlobal) for (const key of globals) {
    if (key === 'chatter_tool_notebook_draft' && localStorage.getItem(key + '_migrated')) continue;
    count += copy(key, key + ':' + target);
  }
  return count;
}
