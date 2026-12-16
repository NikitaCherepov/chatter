import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { importSkill, parseSkill, type SkillFile, type SkillPackage } from './skill-package';

export type SkillEntry = Pick<SkillPackage, 'name' | 'description'> & { id: string; enabled: boolean };
export type SkillChange =
  | { action: 'save'; name: string; files: SkillFile[]; replaceId?: string }
  | { action: 'toggle'; id: string; enabled: boolean }
  | { action: 'delete'; id: string };
export type SkillQuery = { name: string; path?: string; offset?: number };

export class LocalSkills {
  private pending = Promise.resolve();
  constructor(private readonly root: string) {}

  private folder(scope: string) {
    if (!scope || typeof scope !== 'string' || scope.length > 2048) throw Error('skill_scope');
    return path.join(this.root, createHash('sha256').update(scope).digest('hex'));
  }

  private bundle(scope: string, id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw Error('skill_invalid');
    return path.join(this.folder(scope), id + '.json');
  }

  async list(scope: string): Promise<SkillEntry[]> {
    try {
      return JSON.parse(await fs.readFile(path.join(this.folder(scope), 'index.json'), 'utf8'));
    } catch (error: any) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async preview(scope: string, id: string): Promise<SkillFile[]> {
    return JSON.parse(await fs.readFile(this.bundle(scope, id), 'utf8'));
  }

  async read(scope: string, query: SkillQuery) {
    const item = (await this.list(scope)).find(s => s.enabled && s.name === query.name);
    if (!item) return { error: 'skill_unavailable' };
    const files = await this.preview(scope, item.id);
    const file = files.find(f => f.path === (query.path ?? 'SKILL.md'));
    if (!file) return { error: 'skill_file_not_found' };
    const offset = query.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.text.length) return { error: 'skill_invalid_offset' };
    let end = Math.min(file.text.length, offset + 16000);
    if (end < file.text.length && /[\uD800-\uDBFF]/.test(file.text[end - 1])) end--;
    const text = file.text.slice(offset, end);
    return {
      name: item.name, path: file.path, text,
      ...(file.path === 'SKILL.md' && !offset ? { files: files.map(f => f.path) } : {}),
      ...(end < file.text.length ? { next_offset: end } : {}),
    };
  }

  change(scope: string, request: SkillChange) {
    const result = this.pending.then(() => this.applyChange(scope, request));
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  private async applyChange(scope: string, request: SkillChange) {
    const folder = this.folder(scope);
    await fs.mkdir(folder, { recursive: true });
    const entries = await this.list(scope);
    let removed: string | undefined;
    if (request.action === 'save') {
      const { name, description, files } = await parseSkill(request.files, request.name);
      if (name !== request.name) throw Error('skill_invalid');
      const previous = entries.find(s => s.name.toLowerCase() === name.toLowerCase());
      if (previous?.id !== request.replaceId) throw Error('skill_changed');
      if (previous) removed = previous.id;
      const item = { name, description, id: randomUUID(), enabled: false };
      await fs.writeFile(this.bundle(scope, item.id), JSON.stringify(files), { flag: 'wx', mode: 0o600 });
      if (previous) entries.splice(entries.indexOf(previous), 1, item);
      else entries.push(item);
    } else {
      const item = entries.find(s => s.id === request.id);
      if (!item) throw Error('skill_changed');
      if (request.action === 'toggle') item.enabled = request.enabled === true;
      else if (request.action === 'delete') {
        removed = item.id;
        entries.splice(entries.indexOf(item), 1);
      } else throw Error('skill_invalid');
    }
    const enabled = entries.filter(s => s.enabled);
    if (enabled.length > 64 || enabled.reduce((sum, s) => sum + s.description.length, 0) > 16000)
      throw Error('skill_limit');
    const tmp = path.join(folder, 'index.tmp');
    await fs.writeFile(tmp, JSON.stringify(entries), { mode: 0o600 });
    await fs.rename(tmp, path.join(folder, 'index.json'));
    if (removed) await fs.unlink(this.bundle(scope, removed)).catch(error => console.warn('[skills] cleanup', error.code));
    return entries;
  }
}

export function registerSkillIpc(root: string, assertTrusted: (event: Electron.IpcMainInvokeEvent) => void) {
  const { ipcMain, dialog, BrowserWindow } = require('electron') as typeof import('electron');
  const store = new LocalSkills(root);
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
  ipcMain.handle('skills:read', (event, scope, query) => { assertTrusted(event); return store.read(scope, query); });
}
