import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseAppearanceProfile } from './appearance-schema';

const MAX_ENTRIES = 128;
const MAX_BYTES = 256 * 1024;
const cacheName = /^[a-f0-9]{64}\.jpg$/;

export function thumbnailIdentity(raw: unknown, mode: unknown) {
  if (mode !== 'light' && mode !== 'dark') throw Error('appearance_invalid');
  const profile = parseAppearanceProfile(raw);
  const { id, name, revision, readme, ...visual } = profile;
  const content = JSON.stringify(visual, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  const key = createHash('sha256').update('gallery-v2/en/' + mode + '\0' + content).digest('hex');
  return { profile, mode, key } as const;
}

export class ThemeThumbnailCache {
  constructor(private readonly directory: string) {}

  private file(key: string) {
    if (!cacheName.test(key + '.jpg')) throw Error('appearance_invalid');
    return path.join(this.directory, key + '.jpg');
  }
  read(key: string): string | null {
    const file = this.file(key);
    try {
      if (!fs.lstatSync(this.directory).isDirectory()) return null;
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || !stat.size || stat.size > MAX_BYTES) return null;
      const bytes = fs.readFileSync(file);
      if (bytes[0] !== 255 || bytes[1] !== 216) return null;
      return 'data:image/jpeg;base64,' + bytes.toString('base64');
    } catch { return null; }
  }
  write(key: string, bytes: Buffer): string | null {
    const file = this.file(key);
    if (!bytes.length || bytes.length > MAX_BYTES || bytes[0] !== 255 || bytes[1] !== 216) return null;
    fs.mkdirSync(this.directory, { recursive: true });
    if (!fs.lstatSync(this.directory).isDirectory()) throw Error('appearance_invalid_path');
    const temp = path.join(this.directory, randomUUID() + '.tmp');
    try {
      fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, file);
    } finally { fs.rmSync(temp, { force: true }); }
    const entries = fs.readdirSync(this.directory, { withFileTypes: true })
      .filter(item => item.isFile() && cacheName.test(item.name) && item.name !== path.basename(file))
      .map(item => {
        const saved = path.join(this.directory, item.name);
        return { saved, time: fs.statSync(saved).mtimeMs };
      }).sort((a, b) => b.time - a.time);
    for (const { saved } of entries.slice(MAX_ENTRIES - 1)) fs.unlinkSync(saved);
    return 'data:image/jpeg;base64,' + bytes.toString('base64');
  }
}
