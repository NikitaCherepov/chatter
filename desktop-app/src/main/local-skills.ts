import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { importGithubSkill } from './skill-github';
import { importSkill, parseSkill, validSkillPath, type SkillFile, type SkillPackage } from './skill-package';

export type SkillEntry = Pick<SkillPackage, 'name' | 'description'> & {
  id: string; enabled: boolean; revision: string; source?: string; builtinHash?: string;
};
export type SkillDraft = {
  id: string; name: string; replaceId?: string; base?: string; source?: string; skipped: number;
};
export type SkillReview = SkillPackage & {
  version: string; previous: SkillFile[]; conflict: boolean; changed: boolean;
};
export type SkillChange =
  | { action: 'save' | 'stage'; name: string; files: SkillFile[]; skipped?: number; replaceId?: string }
  | { action: 'apply'; id: string; version: string }
  | { action: 'discard'; id: string; version?: string }
  | { action: 'toggle'; id: string; enabled: boolean; revision?: string }
  | { action: 'delete'; id: string; revision?: string };
export type SkillQuery = { name: string; path?: string; offset?: number };
export type SkillManagement = {
  action: 'list' | 'edit' | 'install' | 'toggle' | 'delete';
  id?: string; draft_id?: string; name?: string; source?: string; query?: string; offset?: number; enabled?: boolean;
};
export type SkillProposal = Pick<SkillDraft, 'name' | 'id' | 'source' | 'replaceId'> & {
  action: 'apply' | 'delete' | 'toggle'; version: string; enabled?: boolean;
};
type Catalog = { installed: SkillEntry[]; drafts: SkillDraft[]; removedBuiltins?: string[] };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const fingerprint = (files: SkillFile[]) => createHash('sha256').update(JSON.stringify(files)).digest('hex');
const matchName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function location(root: string, item: SkillDraft | SkillEntry) {
  const installed = 'revision' in item;
  const key = installed ? item.revision : item.id;
  if (!uuid.test(key) || !validSkillPath(item.name) || item.name.includes('/')) throw Error('skill_invalid');
  return path.join(root, installed ? 'installed' : '.drafts', key, item.name);
}

async function ensureDirectory(dir: string) {
  await fs.mkdir(dir, { recursive: true });
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('skill_invalid');
}

async function checkFolder(dir: string) {
  // Managed paths always end in <installed|.drafts>/<uuid>/<name>.
  for (let i = 0, current = dir; i < 3; i++, current = path.dirname(current)) {
    if (!(await fs.lstat(current)).isDirectory()) throw Error('skill_invalid');
  }
  return dir;
}

export class LocalSkills {
  private pending = Promise.resolve();
  private readonly initialized = new Set<string>();
  constructor(private readonly root: string, private readonly builtinDirs: readonly string[] = []) {}

  private folder(scope: string) {
    if (!scope || typeof scope !== 'string' || scope.length > 2048) throw Error('skill_scope');
    return path.join(this.root, createHash('sha256').update(scope).digest('hex'));
  }

  // Publish a complete snapshot by switching the index. Never write into a live folder.
  private async put(root: string, item: SkillEntry | SkillDraft, files: SkillFile[]) {
    const dir = location(root, item);
    await ensureDirectory(path.dirname(path.dirname(dir)));
    await fs.mkdir(path.dirname(dir));
    await fs.mkdir(dir);
    for (const { path: relative, text } of files) {
      const file = path.join(dir, relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text, { flag: 'wx', mode: 0o600 });
    }
  }

  private async commit(root: string, catalog: Catalog, obsolete: Array<SkillEntry | SkillDraft> = []) {
    const tmp = path.join(root, randomUUID() + '.tmp');
    await fs.writeFile(tmp, JSON.stringify(catalog), { flag: 'wx', mode: 0o600 });
    await fs.rename(tmp, path.join(root, 'index.json'));
    for (const item of obsolete) {
      const dir = location(root, item);
      await checkFolder(dir).then(() => fs.rm(path.dirname(dir), { recursive: true, force: true }))
        .catch(error => console.warn('[skills] cleanup', error.code));
    }
  }

  private async load(root: string, legacyFiles?: Map<string, SkillFile[]>): Promise<Catalog> {
    let index;
    try { index = JSON.parse(await fs.readFile(path.join(root, 'index.json'), 'utf8')); }
    catch (error: any) {
      if (error.code !== 'ENOENT') throw error;
      return { installed: [], drafts: [] };
    }
    if (!Array.isArray(index)) return index;
    // Original installs used one JSON file per package. Keep that index usable until
    // every package has been validated and written, including disabled skills.
    const catalog: Catalog = { installed: [], drafts: [] };
    for (const entry of index) {
      if (!uuid.test(entry.id)) throw Error('skill_invalid');
      const files = JSON.parse(await fs.readFile(path.join(root, entry.id + '.json'), 'utf8'));
      const pkg = await parseSkill(files, entry.name);
      const item = { ...entry, name: pkg.name, description: pkg.description, revision: randomUUID() };
      if (legacyFiles) legacyFiles.set(item.id, pkg.files);
      else await this.put(root, item, pkg.files);
      catalog.installed.push(item);
    }
    if (legacyFiles) return catalog; // Recovery must leave the original JSON packages untouched.
    await this.commit(root, catalog);
    for (const entry of index) await fs.unlink(path.join(root, entry.id + '.json')).catch(() => {});
    return catalog;
  }

  // Run once per catalog on first access, before publishing the local skill catalog.
  private async syncBuiltins(root: string, catalog: Catalog) {
    for (const dir of this.builtinDirs) {
      const name = path.basename(dir);
      if (catalog.removedBuiltins?.includes(name) || catalog.drafts.some(d => matchName(d.name, name))) continue;
      const previous = catalog.installed.find(item => matchName(item.name, name));
      // Imports and applied edits are user-owned, even when they share the bundled name.
      if (previous && !previous.builtinHash) continue;
      try {
        const pkg = await importSkill(dir);
        if (pkg.name !== name || pkg.skipped) throw Error('skill_invalid');
        const builtinHash = fingerprint(pkg.files);
        if (previous) {
          if (previous.builtinHash === builtinHash) continue;
          const current = await this.snapshot(root, previous);
          if (current.skipped || fingerprint(current.files) !== previous.builtinHash) continue;
        }
        const item: SkillEntry = { name, description: pkg.description, builtinHash, revision: randomUUID(),
          id: previous?.id ?? randomUUID(), enabled: previous?.enabled ?? true };
        await this.put(root, item, pkg.files);
        const installed = previous ? catalog.installed.map(s => s === previous ? item : s) : [...catalog.installed, item];
        await this.commit(root, { ...catalog, installed }, previous ? [previous] : []);
        catalog.installed = installed;
      } catch (error) {
        // A missing bundle or an invalid local edit must not block other skills.
        console.warn('[skills] bundled skill unavailable', name, error);
      }
    }
    this.initialized.add(root);
  }

  private run<T>(scope: string, task: (root: string, catalog: Catalog) => Promise<T> | T): Promise<T> {
    const job = this.pending.then(async () => {
      const root = this.folder(scope);
      await ensureDirectory(root);
      const catalog = await this.load(root);
      if (this.builtinDirs.length && !this.initialized.has(root)) await this.syncBuiltins(root, catalog);
      return task(root, catalog);
    });
    this.pending = job.then(() => {}, () => {});
    return job;
  }

  list(scope: string) { return this.run(scope, (_, c) => c.installed); }
  recover(source: string, target: string) {
    return this.run(target, async (root, c) => {
      const from = this.folder(source);
      if (from === root) return 0;
      const stat = await fs.lstat(from).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!stat) return 0;
      if (!stat.isDirectory()) throw Error('skill_invalid');
      const legacyFiles = new Map<string, SkillFile[]>();
      const old = await this.load(from, legacyFiles);
      let copied = 0;
      for (const item of [...old.installed, ...old.drafts]) {
        if ([...c.installed, ...c.drafts].some(entry => entry.id === item.id)) continue;
        if (c.drafts.some(d => matchName(d.name, item.name))) continue;
        const installed = c.installed.find(entry => matchName(entry.name, item.name));
        if ('revision' in item) {
          if (installed || c.removedBuiltins?.includes(item.name)) continue;
          c.installed.push(item);
        } else {
          if (item.replaceId !== installed?.id) continue;
          c.drafts.push(item);
        }
        const files = legacyFiles.get(item.id) ?? (await this.snapshot(from, item)).files;
        await this.put(root, item, files);
        await this.commit(root, c);
        copied++;
      }
      return copied;
    });
  }
  drafts(scope: string) { return this.run(scope, (_, c) => c.drafts); }
  directory(scope: string, id: string) {
    return this.run(scope, (root, c) => {
      const item = [...c.installed, ...c.drafts].find(s => s.id === id);
      if (!item) throw Error('skill_changed');
      return checkFolder(location(root, item));
    });
  }

  private async snapshot(root: string, item: SkillDraft | SkillEntry) {
    const pkg = await importSkill(await checkFolder(location(root, item)));
    if (pkg.name !== item.name) throw Error('skill_invalid');
    return pkg;
  }

  preview(scope: string, id: string) {
    return this.run(scope, async (root, c) => {
      const item = c.installed.find(s => s.id === id);
      if (!item) throw Error('skill_changed');
      return (await this.snapshot(root, item)).files;
    });
  }

  read(scope: string, query: SkillQuery) {
    return this.run(scope, async (root, c) => {
      const item = c.installed.find(s => s.enabled && s.name === query.name);
      if (!item) return { error: 'skill_unavailable' };
      const { files } = await this.snapshot(root, item);
      const file = files.find(f => f.path === (query.path ?? 'SKILL.md'));
      if (!file) return { error: 'skill_file_not_found' };
      const offset = query.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.text.length) return { error: 'skill_invalid_offset' };
      let end = Math.min(file.text.length, offset + 16000);
      if (end < file.text.length && /[\uD800-\uDBFF]/.test(file.text[end - 1])) end--;
      return {
        name: item.name, path: file.path, text: file.text.slice(offset, end),
        ...(file.path === 'SKILL.md' && !offset ? { files: files.map(f => f.path), directory: location(root, item) } : {}),
        ...(end < file.text.length ? { next_offset: end } : {}),
      };
    });
  }

  private async stage(root: string, c: Catalog, pkg: SkillPackage, previous?: SkillEntry, source?: string, copying = false) {
    if (c.drafts.some(d => matchName(d.name, pkg.name))) throw Error('skill_draft_exists');
    const base = previous && fingerprint(copying ? pkg.files : (await this.snapshot(root, previous)).files);
    const draft: SkillDraft = { id: randomUUID(), name: pkg.name, replaceId: previous?.id, base, source, skipped: pkg.skipped };
    await this.put(root, draft, pkg.files);
    c.drafts.push(draft);
    await this.commit(root, c);
    return draft;
  }

  private async compare(root: string, c: Catalog, draft: SkillDraft): Promise<SkillReview> {
    const pkg = await this.snapshot(root, draft);
    const original = c.installed.find(s => matchName(s.name, draft.name));
    const previous = original ? (await this.snapshot(root, original)).files : [];
    const base = original && fingerprint(previous);
    const conflict = original?.id !== draft.replaceId || draft.base !== base;
    const version = fingerprint(pkg.files);
    return { ...pkg, skipped: pkg.skipped + draft.skipped, previous, conflict, version, changed: version !== base };
  }

  review(scope: string, id: string) {
    return this.run(scope, (root, c) => {
      const draft = c.drafts.find(d => d.id === id);
      if (!draft) throw Error('skill_changed');
      return this.compare(root, c, draft);
    });
  }

  change(scope: string, request: SkillChange) {
    return this.run(scope, async (root, c) => {
      const obsolete: Array<SkillEntry | SkillDraft> = [];
      if (request.action === 'save' || request.action === 'stage' || request.action === 'apply') {
        let pkg: SkillPackage, previous: SkillEntry | undefined, draft: SkillDraft | undefined;
        if (request.action === 'apply') {
          draft = c.drafts.find(d => d.id === request.id);
          if (!draft) throw Error('skill_changed');
          const review = await this.compare(root, c, draft);
          if (review.conflict || !review.changed || request.version !== review.version) throw Error('skill_changed');
          pkg = review;
          previous = c.installed.find(s => s.id === draft!.replaceId);
          c.drafts.splice(c.drafts.indexOf(draft), 1);
          obsolete.push(draft);
        } else {
          pkg = await parseSkill(request.files, request.name, request.skipped);
          previous = c.installed.find(s => matchName(s.name, pkg.name));
          if (pkg.name !== request.name || previous?.id !== request.replaceId) throw Error('skill_changed');
          if (request.action === 'stage') {
            await this.stage(root, c, pkg, previous);
            return c.installed;
          }
        }
        const item: SkillEntry = { name: pkg.name, description: pkg.description, revision: randomUUID(),
          id: draft && previous ? previous.id : randomUUID(), enabled: previous?.enabled ?? true, source: draft?.source };
        await this.put(root, item, pkg.files);
        if (previous) {
          obsolete.push(previous);
          c.installed.splice(c.installed.indexOf(previous), 1, item);
        } else c.installed.push(item);
      } else if (request.action === 'discard') {
        const draft = c.drafts.find(d => d.id === request.id);
        if (!draft) throw Error('skill_changed');
        if (request.version && fingerprint((await this.snapshot(root, draft)).files) !== request.version) throw Error('skill_changed');
        c.drafts.splice(c.drafts.indexOf(draft), 1);
        obsolete.push(draft);
      } else if (request.action === 'toggle' || request.action === 'delete') {
        const item = c.installed.find(s => s.id === request.id);
        if (!item || (request.revision && request.revision !== item.revision)) throw Error('skill_changed');
        if (request.action === 'toggle') item.enabled = request.enabled === true;
        else {
          if (c.drafts.some(d => d.replaceId === item.id)) throw Error('skill_draft_exists');
          const builtin = this.builtinDirs.find(dir => matchName(path.basename(dir), item.name));
          if (builtin && !c.removedBuiltins?.includes(path.basename(builtin))) (c.removedBuiltins ??= []).push(path.basename(builtin));
          c.installed.splice(c.installed.indexOf(item), 1);
          obsolete.push(item);
        }
      } else throw Error('skill_invalid');
      await this.commit(root, c, obsolete);
      return c.installed;
    });
  }

  // Tool calls prepare local files and proposals only. Only the trusted UI calls change().
  async manage(scope: string, q: SkillManagement): Promise<{
    result: Record<string, unknown>; proposal?: SkillProposal;
  }> {
    let source: string | undefined, pkg: SkillPackage | undefined;
    if (q.action === 'install' && !q.draft_id) {
      if (!q.source || typeof q.source !== 'string' || q.source.length > 2048) throw Error('skill_invalid');
      if (q.source.startsWith('https://')) {
        const download = await importGithubSkill(q.source);
        source = download.source;
        pkg = download.pkg;
      } else {
        source = q.source;
        if (!path.isAbsolute(source) || /^[/\\]{2}/.test(source) ||
            (/\.md$/i.test(source) && !/^skill\.md$/i.test(path.basename(source)))) throw Error('skill_invalid');
        const relative = path.relative(this.root, await fs.realpath(source));
        if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) throw Error('skill_invalid');
        pkg = await importSkill(source);
      }
    }
    return this.run(scope, async (root, c) => {
      if (q.action === 'list') {
        const offset = q.offset ?? 0;
        if (!Number.isSafeInteger(offset) || offset < 0 || (q.query && typeof q.query !== 'string')) throw Error('skill_invalid');
        const query = q.query?.toLowerCase() || '';
        const entries = [
          ...c.installed.map(({ id, name, description, enabled }) => ({ id, name, description: enabled ? description : '', enabled })),
          ...c.drafts.map(({ id, name, replaceId }) => ({ draft_id: id, name, replace_id: replaceId, description: '' })),
        ].filter(s => (s.name + ' ' + s.description).toLowerCase().includes(query));
        return { result: { items: entries.slice(offset, offset + 16), total: entries.length,
          ...(entries.length > offset + 16 && { next_offset: offset + 16 }) } };
      }
      const item = c.installed.find(s => q.id ? s.id === q.id : s.name === q.name);
      let draft = q.draft_id ? c.drafts.find(d => d.id === q.draft_id) : undefined;
      if (q.draft_id && !draft) throw Error('skill_changed');
      if (q.action === 'edit') {
        if (!draft && item) {
          draft = c.drafts.find(d => d.replaceId === item.id) ??
            await this.stage(root, c, await this.snapshot(root, item), item, undefined, true);
        }
        if (!draft) throw Error('skill_unavailable');
        return { result: { status: 'draft', draft_id: draft.id, name: draft.name,
          directory: await checkFolder(location(root, draft)) } };
      }
      let proposal: SkillProposal;
      if (q.action === 'install') {
        if (pkg) {
          const previous = c.installed.find(s => matchName(s.name, pkg!.name));
          // Some models echo the package name as id on first install. Replacements still require the installed UUID.
          const redundantName = !previous && q.id === pkg.name && !uuid.test(q.id);
          if (!redundantName && previous?.id !== q.id) throw Error('skill_changed');
          draft = await this.stage(root, c, pkg, previous, source);
        }
        if (!draft) throw Error('skill_invalid');
        const review = await this.compare(root, c, draft);
        if (review.conflict) throw Error('skill_changed');
        if (!review.changed) return { result: { status: 'unchanged', draft_id: draft.id } };
        proposal = { action: 'apply', id: draft.id, name: draft.name, version: review.version,
          source: draft.source, replaceId: draft.replaceId };
      } else if (q.action === 'delete' || q.action === 'toggle') {
        if (!item || (q.action === 'toggle' && typeof q.enabled !== 'boolean')) throw Error('skill_invalid');
        if (q.action === 'delete' && c.drafts.some(d => d.replaceId === item.id)) throw Error('skill_draft_exists');
        proposal = { action: q.action, id: item.id, name: item.name, enabled: q.enabled, version: item.revision };
      } else throw Error('skill_invalid');
      return { result: { status: 'proposed', name: proposal.name, draft_id: draft?.id,
        message: 'Pending user confirmation. No changes applied.' }, proposal };
    });
  }
}

export function registerSkillIpc(root: string, assertTrusted: (event: Electron.IpcMainInvokeEvent) => void) {
  const { ipcMain, dialog, BrowserWindow } = require('electron') as typeof import('electron');
  const store = new LocalSkills(root, [path.join(__dirname, '../../skills/chatter-drawing')]);
  ipcMain.handle('skills:choose', async (event, folder: boolean) => {
    assertTrusted(event);
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = folder ? { properties: ['openDirectory'] } : {
      properties: ['openFile'], filters: [{ name: 'SKILL.md / ZIP', extensions: ['md', 'zip', 'skill'] }],
    };
    const chosen = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
    if (chosen.canceled || !chosen.filePaths[0]) return null;
    return importSkill(chosen.filePaths[0]);
  });
  ipcMain.handle('skills:list', (event, scope) => { assertTrusted(event); return store.list(scope); });
  ipcMain.handle('skills:preview', (event, scope, id) => { assertTrusted(event); return store.preview(scope, id); });
  ipcMain.handle('skills:change', (event, scope, change) => { assertTrusted(event); return store.change(scope, change); });
  ipcMain.handle('skills:drafts', (event, scope) => { assertTrusted(event); return store.drafts(scope); });
  ipcMain.handle('skills:review', (event, scope, id) => { assertTrusted(event); return store.review(scope, id); });
  ipcMain.handle('skills:manage', (event, scope, query) => { assertTrusted(event); return store.manage(scope, query); });
  ipcMain.handle('skills:folder', async (event, scope, id) => {
    assertTrusted(event);
    const { shell } = require('electron') as typeof import('electron');
    if (await shell.openPath(await store.directory(scope, id))) throw Error('skill_unavailable');
  });
  ipcMain.handle('skills:read', (event, scope, query) => { assertTrusted(event); return store.read(scope, query); });
  return store;
}
