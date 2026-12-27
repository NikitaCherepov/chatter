import type { AppearanceProfile } from './appearance-schema';

export const themePermissions = ['navigate', 'desktop', 'windows'] as const;
export type ThemePermission = typeof themePermissions[number];
// Service access stays session-only.
type Request = ThemePermission | 'service';
type Identity = { key: string; version: string };
type Grants = Partial<Record<ThemePermission, boolean>>;
type Prompt = { kind: Request; resolve: (allowed: boolean) => void; result: Promise<boolean> };
const active = new Map<string, ThemeAccess>();
const changed = new EventTarget();
export function subscribePermissions(fn: () => void) {
  changed.addEventListener('change', fn);
  return () => changed.removeEventListener('change', fn);
}
function notify() { changed.dispatchEvent(new Event('change')); }

// Only the host stores decisions. Theme archives and theme-controlled storage never carry grants.
export async function themeCodeVersion(profile: Pick<AppearanceProfile, 'effectSource' | 'effectFiles'>) {
  const files = profile.effectFiles ?? {};
  const code = JSON.stringify([profile.effectSource, Object.keys(files).sort().map(path => [path, files[path]])]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export function permissionIdentity(scope: string, id: string, version: string): Identity {
  return { key: 'chatter_theme_permissions:' + JSON.stringify([scope, id]), version };
}
// Publishing only a theme's background does not grant desktop rights to the
// rest of the theme. A dedicated wallpaper has no other execution mode.
export function wallpaperPermissionId(profile: AppearanceProfile): string {
  return profile.wallpaper ? profile.id : 'wallpaper:' + profile.id;
}
function read({ key, version }: Identity): Grants {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (saved?.version === version) return saved.grants ?? {};
  } catch {}
  return {};
}
// Only the installed theme card's explicit "Apply draft" may carry permanent grants
// forward. Other saves, imports, updates and session-only decisions stay isolated.
export async function carryDraftPermissions(scope: string, saved: AppearanceProfile, draft: AppearanceProfile) {
  if (saved.id !== draft.id || saved.revision !== draft.revision || saved.shell || draft.shell ||
      !saved.effectSource || !draft.effectSource) return;
  const [before, version] = await Promise.all([themeCodeVersion(saved), themeCodeVersion(draft)]);
  if (before === version) return;
  const previous = permissionIdentity(scope, saved.id, before);
  const grants = read(previous);
  if (!themePermissions.some(kind => grants[kind] === true)) return;
  localStorage.setItem(previous.key, JSON.stringify({ version, grants }));
  notify();
}
export function permissionState(identity: Identity, kind: ThemePermission) {
  if (read(identity)[kind] === true) return 'always';
  const session = active.get(identity.key);
  return session?.identity?.version === identity.version && session.allowed(kind) ? 'session' : 'off';
}
export function setPermission(identity: Identity, kind: ThemePermission, allow: boolean) {
  const grants = { ...read(identity), [kind]: allow };
  if (themePermissions.some(k => grants[k] === true))
    localStorage.setItem(identity.key, JSON.stringify({ version: identity.version, grants }));
  else localStorage.removeItem(identity.key);
  const session = active.get(identity.key);
  if (session?.identity?.version === identity.version) session.decide(kind, allow);
  else notify();
}

// One controller owns all prompts, including concurrent startup requests from other layers.
export class ThemeAccess {
  private decisions = new Map<Request, boolean>();
  private pending?: Prompt;
  private owners = new Set<number>();
  constructor(readonly identity?: Identity) {}
  mount(surface = 0) {
    this.owners.add(surface);
    if (this.identity) active.set(this.identity.key, this);
    return () => {
      this.owners.delete(surface);
      if (this.owners.size) return notify();
      if (this.identity && active.get(this.identity.key) === this) active.delete(this.identity.key);
      this.pending?.resolve(false);
      this.pending = undefined;
      this.decisions.clear();
      notify();
    };
  }
  prompt = (surface?: number) => surface === undefined || surface === this.owners.values().next().value ? this.pending : undefined;
  allowed(kind: ThemePermission) {
    return this.decisions.get(kind) === true;
  }
  denied(kind: ThemePermission) {
    return this.decisions.get(kind) === false;
  }
  async request(kind: Request, canPrompt = true): Promise<boolean> {
    if (!this.owners.size) return false;
    const known = this.decisions.get(kind);
    if (known !== undefined) return known;
    if (kind !== 'service' && this.identity && read(this.identity)[kind] === true) {
      this.decide(kind, true);
      return true;
    }
    if (!canPrompt) return false;
    if (this.pending) {
      if (this.pending.kind === kind) return this.pending.result;
      await this.pending.result;
      return this.request(kind);
    }
    let resolve!: (allowed: boolean) => void;
    const result = new Promise<boolean>(done => { resolve = done; });
    this.pending = { kind, resolve, result };
    notify();
    return result;
  }
  decide(kind: Request, allow: boolean) {
    this.decisions.set(kind, allow);
    if (this.pending?.kind === kind) {
      this.pending.resolve(allow);
      this.pending = undefined;
    }
    notify();
  }
}
