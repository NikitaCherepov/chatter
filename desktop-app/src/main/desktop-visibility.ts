export type DesktopVisibility = {
  mode: 'games' | 'fullscreen' | 'never';
  rules: { app: string; hide: boolean }[];
};

export function desktopVisibility(input: unknown): DesktopVisibility {
  const value = input as Partial<DesktopVisibility> | null;
  const mode = value?.mode === 'fullscreen' || value?.mode === 'never' ? value.mode : 'games';
  const rules: DesktopVisibility['rules'] = [];
  const seen = new Set<string>();
  if (Array.isArray(value?.rules)) for (const rule of value.rules) {
    if (typeof rule?.app !== 'string' || !/^[^\\/:*?"<>|\x00-\x1f]{1,251}\.exe$/i.test(rule.app) ||
        typeof rule.hide !== 'boolean' || seen.has(rule.app.toLowerCase())) continue;
    seen.add(rule.app.toLowerCase());
    rules.push({ app: rule.app, hide: rule.hide });
  }
  return { mode, rules };
}

export function parseVisibility(raw: string) {
  try { return desktopVisibility(JSON.parse(raw)); }
  catch { return desktopVisibility(null); }
}

export function hideWhen(policy: DesktopVisibility, exe: string, game: boolean) {
  const name = exe.toLowerCase();
  const rule = policy.rules.find(item => item.app.toLowerCase() === name);
  if (rule) return rule.hide ? 'always' : 'never';
  return policy.mode === 'fullscreen' || (policy.mode === 'games' && game) ? 'fullscreen' : 'never';
}
