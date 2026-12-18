import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync } from 'fflate';

export type SkillFile = { path: string; text: string };
export type SkillPackage = { name: string; description: string; files: SkillFile[]; skipped: number };

const MAX_FILES = 256;
const MAX_SIZE = 8 * 1024 * 1024;
const MAX_ENTRY = 1024 * 1024;
export const ignoredSkillPath = /^(?:\.|node_modules$|__MACOSX$|__pycache__$)|\.(?:pem|pfx|key|p12|pyc)$/i;
const ignored = ignoredSkillPath;
const isManifest = (p: string) => /(^|\/)skill\.md$/i.test(p);

export function validSkillPath(name: string) {
  const parts = name.split('/');
  return name.length <= 240 && parts.length <= 16 &&
    parts.every(p => p && !/[\\:<>|"?*\x00-\x1f]|[. ]$/.test(p) &&
      !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p));
}

// Validate the snapshot again before materializing any files on disk.
export async function parseSkill(files: SkillFile[], fallbackName: string, skipped = 0): Promise<SkillPackage> {
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) throw Error('skill_size');
  const seen = new Set<string>();
  let total = 0;
  for (const file of files) {
    if (typeof file.path !== 'string' || !validSkillPath(file.path) || seen.has(file.path.toLowerCase()) ||
        file.path.split('/').some(part => ignored.test(part)) ||
        typeof file.text !== 'string' || file.text.includes('\0')) throw Error('skill_invalid');
    const size = Buffer.byteLength(file.text);
    if (size > MAX_ENTRY || (total += size) > MAX_SIZE) throw Error('skill_size');
    seen.add(file.path.toLowerCase());
  }
  const source = files.find(f => f.path === 'SKILL.md')?.text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!source) throw Error('skill_missing');
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n([\s\S]*)$/.exec(source);
  if (!match || !match[2].trim() || match[1].length > 16384) throw Error('skill_invalid');
  let meta;
  try {
    const { parse } = await import('yaml');
    meta = parse(match[1], { maxAliasCount: 0, logLevel: 'error' });
  } catch { throw Error('skill_invalid'); }
  // Claude Code also accepts a skill named by its directory.
  const rawName = meta?.name ?? fallbackName;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  const description = typeof meta?.description === 'string' ? meta.description.replace(/\s+/g, ' ').trim() : '';
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u.test(name) || !validSkillPath(name) || !description || description.length > 1024)
    throw Error('skill_invalid');
  return { name, description, files, skipped };
}

export async function importSkill(source: string): Promise<SkillPackage> {
  let total = 0, count = 0, skipped = 0;
  const entries = new Map<string, Uint8Array>();
  const accept = (name: string, size: number) => {
    if (!validSkillPath(name)) throw Error('skill_invalid');
    if (++count > MAX_FILES || (total += size) > MAX_SIZE) throw Error('skill_size');
    if (isManifest(name) && size > MAX_ENTRY) throw Error('skill_size');
    if (name.split('/').some(part => ignored.test(part)) || size > MAX_ENTRY) {
      skipped++;
      return false;
    }
    return true;
  };
  async function visit(root: string, prefix = '') {
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (ignored.test(entry.name) || entry.isSymbolicLink()) { skipped++; continue; }
      const filename = path.join(root, entry.name), relative = prefix + entry.name;
      if (entry.isDirectory()) {
        if (!validSkillPath(relative) || ++count > MAX_FILES) throw Error('skill_size');
        await visit(filename, relative + '/');
      } else if (entry.isFile() && accept(relative, (await fs.lstat(filename)).size)) {
        entries.set(relative, await fs.readFile(filename));
      }
    }
  }
  const stat = await fs.lstat(source);
  if (stat.isDirectory()) {
    if (!(await fs.readdir(source)).some(isManifest)) throw Error('skill_missing');
    await visit(source);
  } else if (!stat.isFile() || stat.size > MAX_SIZE) throw Error('skill_size');
  else if (/\.md$/i.test(source)) {
    entries.set('SKILL.md', await fs.readFile(source));
  } else if (/\.(zip|skill)$/i.test(source)) {
    const seen = new Set<string>();
    try {
      const archive = unzipSync(await fs.readFile(source), { filter(entry) {
        if (entry.name.endsWith('/')) {
          if (++count > MAX_FILES) throw Error('skill_size');
          return false;
        }
        if (seen.has(entry.name.toLowerCase())) throw Error('skill_invalid');
        seen.add(entry.name.toLowerCase());
        return accept(entry.name, entry.originalSize);
      } });
      for (const [name, data] of Object.entries(archive)) entries.set(name, data);
    } catch (error) {
      if (error instanceof Error && error.message === 'skill_size') throw error;
      throw Error('skill_invalid');
    }
  } else throw Error('skill_invalid');

  const fallback = stat.isDirectory() ? path.basename(source)
    : isManifest(path.basename(source)) ? path.basename(path.dirname(source)) : path.parse(source).name;
  return decodeSkill(entries, fallback, skipped);
}

export async function decodeSkill(entries: Map<string, Uint8Array>, fallback: string, skipped: number) {
  const manifests = [...entries.keys()].filter(isManifest);
  if (!manifests.length) throw Error('skill_missing');
  if (manifests.length !== 1) throw Error('skill_multiple');
  const root = manifests[0].slice(0, -'SKILL.md'.length);
  const files: SkillFile[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const [name, bytes] of entries) {
    if (!name.startsWith(root)) continue;
    try {
      const text = decoder.decode(bytes);
      if (text.includes('\0')) { skipped++; continue; }
      files.push({ path: isManifest(name) ? 'SKILL.md' : name.slice(root.length), text });
    } catch { skipped++; }
  }
  files.sort((a, b) => a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path));
  const fallbackName = root ? path.posix.basename(root) : fallback;
  return parseSkill(files, fallbackName, skipped);
}
