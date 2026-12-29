import type { AppearanceProfile } from './appearance-schema';

export const themePermissions = ['navigate', 'desktop', 'windows', 'service'] as const;
export type ThemePermission = typeof themePermissions[number];
type Identity = { key: string; version: string };
type Grants = Partial<Record<ThemePermission, boolean>>;
type Prompt = { kind: ThemePermission; resolve: (allowed: boolean) => void; result: Promise<boolean> };
type Session = {
  owners: Set<number>;
  decisions: Map<ThemePermission, boolean>;
  pending?: Prompt;
};
const active = new Map<string, Session>();
const sessionKey = ({ key, version }: Identity) => key + ':' + version;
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
// Called only for a successful update of an existing installation. Never
// accept grants from a bundle, preview, different project or another account.
export async function carryDraftPermissions(scope: string, saved: AppearanceProfile, draft: AppearanceProfile) {
  if (saved.id !== draft.id || !!saved.shell !== !!draft.shell || !!saved.wallpaper !== !!draft.wallpaper ||
      !saved.effectSource || !draft.effectSource) return;
  const [before, version] = await Promise.all([themeCodeVersion(saved), themeCodeVersion(draft)]);
  if (before === version) return;
  for (const id of new Set([saved.id, wallpaperPermissionId(saved)])) {
    const previous = permissionIdentity(scope, id, before);
    const grants = read(previous);
    if (themePermissions.some(kind => grants[kind] === true))
      localStorage.setItem(previous.key, JSON.stringify({ version, grants }));
  }
  notify();
}
export function permissionState(identity: Identity, kind: ThemePermission) {
  if (read(identity)[kind] === true) return 'always';
  return active.get(sessionKey(identity))?.decisions.get(kind) ? 'session' : 'off';
}
export function setPermission(identity: Identity, kind: ThemePermission, allow: boolean) {
  const grants = { ...read(identity), [kind]: allow };
  if (themePermissions.some(k => grants[k] === true))
    localStorage.setItem(identity.key, JSON.stringify({ version: identity.version, grants }));
  else localStorage.removeItem(identity.key);
  const session = active.get(sessionKey(identity));
  if (session) decide(session, kind, allow);
  else notify();
}

// All instances of one installed version share a session. Only its first mounted surface shows the dialog.
let nextOwner = 0;
export class ThemeAccess {
  private session: Session = { owners: new Set(), decisions: new Map() };
  constructor(readonly identity?: Identity) {}
  mount(surface = --nextOwner) {
    const key = this.identity && sessionKey(this.identity);
    if (key) {
      this.session = active.get(key) ?? this.session;
      active.set(key, this.session);
    }
    this.session.owners.add(surface);
    return () => {
      this.session.owners.delete(surface);
      if (this.session.owners.size) return notify();
      if (key) active.delete(key);
      this.session.pending?.resolve(false);
      this.session.pending = undefined;
      this.session.decisions.clear();
      notify();
    };
  }
  prompt = (surface?: number) => surface === undefined || surface === this.session.owners.values().next().value ? this.session.pending : undefined;
  allowed(kind: ThemePermission) {
    return this.session.decisions.get(kind) === true;
  }
  denied(kind: ThemePermission) {
    return this.session.decisions.get(kind) === false;
  }
  async request(kind: ThemePermission, canPrompt = true): Promise<boolean> {
    if (!this.session.owners.size) return false;
    const known = this.session.decisions.get(kind);
    if (known !== undefined) return known;
    if (this.identity && read(this.identity)[kind] === true) {
      this.decide(kind, true);
      return true;
    }
    if (!canPrompt) return false;
    if (this.session.pending) {
      if (this.session.pending.kind === kind) return this.session.pending.result;
      await this.session.pending.result;
      return this.request(kind);
    }
    let resolve!: (allowed: boolean) => void;
    const result = new Promise<boolean>(done => { resolve = done; });
    this.session.pending = { kind, resolve, result };
    notify();
    return result;
  }
  decide(kind: ThemePermission, allow: boolean) {
    decide(this.session, kind, allow);
  }
}

function decide(session: Session, kind: ThemePermission, allow: boolean) {
  session.decisions.set(kind, allow);
  if (session.pending?.kind === kind) {
    session.pending.resolve(allow);
    session.pending = undefined;
  }
  notify();
}
