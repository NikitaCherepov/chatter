import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import { AttachmentPicker } from './attachment-picker';
import { APPEARANCE_ASSET_LIMITS as limits, APPEARANCE_ASSET_MIME } from './appearance-project';
import { ThemeStorage } from './theme-storage';
import { validThemeStorageKey } from './theme-storage-types';

const formats = {
  glb: ['glb'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  hdr: ['hdr'],
};
type Asset = { name: string; size: number; file: string };
const allowed = /^[0-9a-f-]{36}\.(glb|hdr|png|jpe?g|webp|gif)$/;

// Only the host chooses the namespace. Metadata uses the usual atomic storage and
// subscriptions. Binary files live outside both portable projects and JSON state.
export class ThemeLocalAssets {
  private metadata: ThemeStorage;
  private busy = new Set<string>();

  constructor(directory: string) {
    this.metadata = new ThemeStorage(path.join(directory, 'local-assets'));
  }

  scope(account: string, themeId: string) {
    return createHash('sha256').update(JSON.stringify([account, themeId])).digest('hex');
  }

  private files(scope: string) {
    return this.metadata.read(scope).values as Record<string, Asset>;
  }

  subscribe(scope: string, base: string, send: (files: object | null) => void) {
    const publish = () => {
      try {
        send(Object.fromEntries(Object.entries(this.files(scope)).filter(([, a]) => allowed.test(a.file))
          .map(([key, { file, name, size }]) => [key, { name, size, url: base + file }])));
      } catch { send(null); }
    };
    publish();
    return this.metadata.subscribe(scope, publish);
  }

  async load(scope: string, file: string) {
    try {
      if (allowed.test(file) && Object.values(this.files(scope)).some(a => a.file === file)) {
        const source = path.join(this.metadata.directory, scope, file);
        const stat = await fs.lstat(source);
        if (stat.isFile() && stat.size <= limits.fileBytes) {
          const data = await fs.readFile(source);
          return new Response(data, { headers: {
            'Content-Type': APPEARANCE_ASSET_MIME[path.extname(file).slice(1)],
            'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
          } });
        }
      }
    } catch { /* Missing or replaced while loading. */ }
    return new Response('', { status: 404 });
  }

  async change(scope: string, host: BrowserWindow, key: string, kind: string, current: () => boolean) {
    if (!current() || !validThemeStorageKey(key) || (kind !== 'remove' && !Object.hasOwn(formats, kind)))
      throw Error('asset_unavailable');
    if (this.busy.has(scope)) throw Error('asset_busy');
    this.busy.add(scope);
    const directory = path.join(this.metadata.directory, scope);
    const owner = host.webContents.id;
    // A previous shell can still be closing its dialog when a new one opens on the same host.
    const picker = new AttachmentPicker();
    let pending: string | undefined;
    try {
      const files = this.files(scope);
      const old = Object.hasOwn(files, key) ? files[key] : undefined;
      if (kind === 'remove') {
        this.metadata.request(scope, { operation: 'remove', key });
      } else {
        const extensions = formats[kind as keyof typeof formats];
        const selection = await picker.choose(owner, async () => {
          const result = await dialog.showOpenDialog(host, {
            properties: ['openFile'], filters: [{ name: extensions.join(', ').toUpperCase(), extensions }],
          });
          return result.canceled ? [] : result.filePaths;
        }, limits.fileBytes);
        if (!selection.selectionId || !current()) return false;
        const { name, size } = selection.files[0];
        const ext = path.extname(name).slice(1).toLowerCase();
        if (!size || !extensions.includes(ext)) throw Error('asset_invalid');
        const used = Object.values(files).reduce((sum, item) => sum + item.size, 0);
        if (size > limits.fileBytes || used - (old?.size ?? 0) + size > limits.totalBytes
          || (!old && Object.keys(files).length >= limits.files)) throw Error('asset_limit');
        const data = Buffer.from(await picker.read(owner, selection.selectionId, 0));
        if (ext === 'glb' && (size < 20 || data.toString('ascii', 0, 4) !== 'glTF'
          || data.readUInt32LE(4) !== 2 || data.readUInt32LE(8) !== size)) throw Error('asset_invalid');
        const file = randomUUID() + '.' + ext;
        await fs.mkdir(directory, { recursive: true });
        pending = path.join(directory, file);
        await fs.writeFile(pending, data, { flag: 'wx', mode: 0o600 });
        if (!current()) return false;
        this.metadata.request(scope, { operation: 'set', key, value: { name, size, file } });
        pending = undefined;
      }
      if (old && allowed.test(old.file)) await fs.unlink(path.join(directory, old.file)).catch(() => {});
      return true;
    } finally {
      picker.release(owner);
      this.busy.delete(scope);
      if (pending) await fs.unlink(pending).catch(() => {});
    }
  }
}
