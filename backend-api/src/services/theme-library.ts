import { randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { db } from '../db.js';
import { themeStorageBytes } from './theme-quota.js';
import { isWallpaperVideoPath, THEME_ARCHIVE_BYTES } from './appearance-project.js';
import { parseAppearanceProfile, artworkFiles, backgroundKeys, backgrounds } from './appearance-schema.js';
import { APPEARANCE_ASSET_LIMITS, appearanceDependencies, isAppearanceAssetPath, isAppearanceFilePath } from './appearance-project.js';

const MiB = 1024 * 1024;
export const themeLimits = {
  get bytes() { return themeStorageBytes(); },
  archive: THEME_ARCHIVE_BYTES,
};
const pageSize = 24;
type ProjectKind = 'theme' | 'widget' | 'wallpaper';

// Only inspect the project. Never execute it, fetch dependencies or expose its source in listings.
async function inspectBundle(data: Buffer, kind: ProjectKind) {
  const widget = kind === 'widget';
  let total = 0, assets = 0, assetBytes = 0, textBytes = 0;
  const videos = new Set<string>();
  let videoBytes = 0;
  const seen = new Set<string>(), assetNames = new Map<string, number>();
  const entries = unzipSync(data, { filter(entry) {
    const { name, originalSize: size } = entry;
    const canonical = name.toLowerCase();
    if (isWallpaperVideoPath(name)) {
      if (videos.size >= backgroundKeys.length || !size || entry.compression !== 0 || size !== entry.size) throw Error();
      videos.add(name);
      videoBytes += size;
    } else total += size;
    if (seen.has(canonical) || seen.size >= 1024 || !Number.isSafeInteger(size) ||
        total > APPEARANCE_ASSET_LIMITS.archiveBytes || total + videoBytes > THEME_ARCHIVE_BYTES || name.split('/').length > 8 ||
        name.split('/').some(part => ['__proto__', 'prototype', 'constructor'].includes(part)))
      throw Error();
    seen.add(canonical);
    if (videos.has(name)) return false;
    if (name === 'preview.webp') {
      if (size > 256 * 1024) throw Error();
      return true;
    }
    if (isAppearanceAssetPath(name)) {
      assetNames.set(name, size);
      assetBytes += size;
      if (!size || ++assets > APPEARANCE_ASSET_LIMITS.files || size > APPEARANCE_ASSET_LIMITS.fileBytes ||
          assetBytes > APPEARANCE_ASSET_LIMITS.totalBytes) throw Error();
      return false;
    }
    textBytes += size;
    if (textBytes > 4 * MiB || (name !== 'README.md' && !isAppearanceFilePath(name))) throw Error();
    return !name.endsWith('.d.ts') && name !== 'tsconfig.json';
  } });
  const decode = new TextDecoder('utf-8', { fatal: true });
  const manifest = JSON.parse(decode.decode(entries['theme.json']));
  if (manifest.readme !== undefined || manifest.styles !== undefined || manifest.artwork !== undefined || manifest.effectSource !== undefined || manifest.effectFiles !== undefined) throw Error();
  if (!manifest.shell && entries['effects.tsx']) {
    manifest.effectSource = decode.decode(entries['effects.tsx']);
    delete entries['effects.tsx'];
  }
  if (entries['README.md']) manifest.readme = decode.decode(entries['README.md']);
  if (!manifest.shell && entries['styles.css']) {
    manifest.styles = decode.decode(entries['styles.css']);
    delete entries['styles.css'];
  }
  const sources = Object.entries(entries).filter(([name]) => !['theme.json', 'README.md', 'preview.webp'].includes(name));
  if (manifest.shell) {
    if (manifest.shell.files || manifest.shell.assets) throw Error();
    manifest.shell.files = Object.fromEntries(sources.map(([name, bytes]) => [name, decode.decode(bytes)]));
  } else if (sources.length) {
    if (!manifest.effectSource) throw Error();
    manifest.effectFiles = Object.fromEntries(sources.map(([name, bytes]) => [name, decode.decode(bytes)]));
  }
  const profile = parseAppearanceProfile(manifest);
  const { name, light, dark, geometry, materials, shell, background, fonts } = profile;
  if (Boolean(profile.wallpaper) !== (kind === 'wallpaper')) throw Error();
  const video = videos.size > 0;
  if (widget && (!shell || video)) throw Error();
  const usedVideos = new Set<string>();
  const usedImages = artworkFiles(profile);
  for (const bg of backgrounds(profile)) {
    if (bg.type === 'video') usedVideos.add(bg.image);
    else if (bg.image) usedImages.add(bg.image);
  }
  if (usedVideos.size !== videos.size || [...usedVideos].some(file => !videos.has(file))) throw Error();
  for (const file of usedImages) {
    if (!assetNames.has(file) || assetNames.get(file)! > 8 * MiB) throw Error();
    assetNames.delete(file);
  }
  if (!shell) {
    const fontNames = new Set(Object.values(fonts ?? {}));
    if (assetNames.size !== fontNames.size || [...fontNames].some(name => !assetNames.has(name))) throw Error();
  }
  const dependencies = shell ? appearanceDependencies(shell) : {};
  let cover: string | undefined;
  const thumbnail = entries['preview.webp'];
  if (thumbnail) {
    const input = Buffer.from(thumbnail);
    if (input.toString('ascii', 0, 4) !== 'RIFF' || input.toString('ascii', 8, 12) !== 'WEBP') throw Error();
    const webp = await sharp(input, { limitInputPixels: 2_000_000 })
      .resize(360, 216, { fit: widget ? 'inside' : 'contain' }).webp({ quality: 80 }).toBuffer();
    cover = 'data:image/webp;base64,' + webp.toString('base64');
  }
  return { name, preview: JSON.stringify({ light, dark, geometry, materials, cover, language: shell?.language, dependencies,
    ...(profile.effectSource && { hasEffectCode: true }),
    ...(profile.wallpaper && { wallpaper: true }),
    ...(widget && { widget: true }), ...(video && { video: true }),
    background: { ...background, type: background.image ? 'solid' : background.type, image: '' } }) };
}

// Flags are stored in the version's preview. Existing entries have neither flag for ordinary themes and shells.
const projectKind = `CASE WHEN json_extract(v.preview, '$.wallpaper') = 1 THEN 'wallpaper'
  WHEN json_extract(v.preview, '$.widget') = 1 THEN 'widget' ELSE 'theme' END`;
type Entry = { id: string; version: string; published: string | null; kind: ProjectKind };
function ownerEntry(user: number, version: string) {
  const row = db.prepare(`SELECT id, current_version AS version, public_version AS published,
      ${projectKind} AS kind
    FROM theme_library JOIN theme_versions v ON v.version = current_version WHERE user_id = ? AND current_version = ?`).get(user, version) as Entry | undefined;
  if (!row) throw Error('theme_changed');
  return row;
}
function usage(user: number) {
  return db.prepare(`SELECT COALESCE(SUM(v.bytes), 0) AS bytes,
      COUNT(DISTINCT l.public_version) AS publications
    FROM theme_library l JOIN theme_versions v ON v.theme_id = l.id WHERE l.user_id = ?`)
    .get(user) as { bytes: number; publications: number };
}

export function listThemes(user: number, catalog: boolean, offset: number, kind?: 'shell' | 'appearance' | 'widget' | 'wallpaper') {
  // Filter the selected version before pagination: the public copy may differ from the private one.
  // A mixed request only includes ordinary themes and shells.
  const project = kind === 'widget' || kind === 'wallpaper' ? kind : 'theme';
  const filter = kind === 'shell' || kind === 'appearance'
    ? ` AND json_extract(v.preview, '$.language') IS ${kind === 'shell' ? 'NOT ' : ''}NULL` : '';
  const rows = db.prepare(`SELECT l.id, v.version, v.name, v.bytes, v.preview,
      l.user_id = ? AS mine, l.public_version AS published, u.name AS author,
      ${catalog ? 'l.published_at' : 'v.saved_at'} AS updated
    FROM theme_library l JOIN theme_versions v ON v.version = l.${catalog ? 'public_version' : 'current_version'}
    JOIN users u ON u.id = l.user_id
    WHERE ${catalog ? "l.public_version IS NOT NULL AND u.status = 'approved'" : 'l.user_id = ?'}
    AND ${projectKind} = ?${filter}
    ORDER BY updated DESC, l.id LIMIT ? OFFSET ?`)
    .all(user, ...(catalog ? [] : [user]), project, pageSize + 1, offset) as any[];
  return { items: rows.slice(0, pageSize).map(row => ({ ...row, mine: Boolean(row.mine), preview: JSON.parse(row.preview) })),
    more: rows.length > pageSize, usage: usage(user), limits: themeLimits };
}

// Only report the version this account can install. Never expose a private edit to subscribers.
export function themeVersions(user: number, ids: string[]) {
  if (!ids.length || ids.length > 64 || ids.some(id => !/^[a-f0-9-]{36}$/i.test(id))) throw Error('theme_invalid');
  return db.prepare(`SELECT l.id, v.version, l.public_version AS published, json_extract(v.preview, '$.language') AS language,
      json_extract(v.preview, '$.hasEffectCode') AS hasEffectCode, json_extract(v.preview, '$.wallpaper') AS wallpaper
    FROM theme_library l JOIN users u ON u.id = l.user_id
    JOIN theme_versions v ON v.version = CASE WHEN l.user_id = ? THEN l.current_version
      WHEN u.status = 'approved' THEN l.public_version END
    WHERE l.id IN (SELECT value FROM json_each(?))`).all(user, JSON.stringify(ids))
    .map(({ wallpaper, ...entry }: any) => wallpaper ? { ...entry, wallpaper } : entry);
}

export function downloadTheme(user: number, version: string) {
  const row = db.prepare(`SELECT v.bundle FROM theme_versions v JOIN theme_library l ON l.id = v.theme_id
    JOIN users u ON u.id = l.user_id WHERE v.version = ? AND
    (l.user_id = ? OR (l.public_version = v.version AND u.status = 'approved'))`)
    .get(version, user) as { bundle: Buffer } | undefined;
  if (!row) throw Error('theme_missing');
  return row.bundle;
}

// A published snapshot stays frozen until its owner explicitly publishes again.
function prune(id: string) {
  db.prepare(`DELETE FROM theme_versions WHERE theme_id = ? AND version NOT IN (
    SELECT current_version FROM theme_library WHERE id = ?
    UNION SELECT public_version FROM theme_library WHERE id = ? AND public_version IS NOT NULL)`).run(id, id, id);
}

export async function uploadTheme(user: number, data: Buffer, previous?: string, publication?: string, kind: ProjectKind = 'theme') {
  if (!Buffer.isBuffer(data) || !data.length) throw Error('theme_invalid');
  if (data.length > themeLimits.archive) throw Error('theme_oversize');
  let meta: Awaited<ReturnType<typeof inspectBundle>>;
  try { meta = await inspectBundle(data, kind); } catch { throw Error('theme_invalid'); }
  return db.transaction(() => {
    const old = previous && ownerEntry(user, previous);
    if (old && old.kind !== kind) throw Error('theme_changed');
    // A card can refresh an existing publication only. Recheck both versions inside the write lock.
    if (publication !== undefined && (!old || !old.published || old.published !== publication))
      throw Error('theme_changed');
    const id = old ? old.id : randomUUID(), version = randomUUID();
    if (old) {
      db.prepare('UPDATE theme_library SET current_version = ? WHERE id = ?').run(version, id);
      if (publication) publishEntry(user, id, version);
      else prune(id);
    } else {
      db.prepare('INSERT INTO theme_library (id, user_id, current_version) VALUES (?, ?, ?)').run(id, user, version);
    }
    const used = usage(user);
    if (used.bytes + data.length > themeLimits.bytes) throw Error('theme_quota');
    db.prepare(`INSERT INTO theme_versions (version, theme_id, saved_at, name, preview, bytes, bundle)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(version, id, Date.now(), meta.name, meta.preview, data.length, data);
    return { id, version };
  }).immediate();
}

function publishEntry(user: number, id: string, version: string | null) {
  // A login or a Telegram identifier must never stand in for a public profile name.
  if (version && !(db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(user) as string | null)?.trim())
    throw Error('theme_author_required');
  db.prepare('UPDATE theme_library SET public_version = ?, published_at = ? WHERE id = ?')
    .run(version, version ? Date.now() : null, id);
  prune(id);
}

export const setPublication = db.transaction((user: number, version: string, publish: boolean) => {
  const entry = ownerEntry(user, version);
  publishEntry(user, entry.id, publish ? version : null);
});

export function deleteTheme(user: number, version: string) {
  const result = db.prepare('DELETE FROM theme_library WHERE user_id = ? AND current_version = ?').run(user, version);
  if (!result.changes) throw Error('theme_changed');
}
