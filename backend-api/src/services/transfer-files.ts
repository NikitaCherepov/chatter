import type { ArchiveRows, ChatRows, MediaRow } from './transfer-schema.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { ownsPersonalChat } from './chats.js';
import { db } from '../db.js';
import { createAttachmentTarget, resolveAttachmentFile } from './attachment-storage.js';
import { getUploadsDir } from './image-storage.js';
import { getMediaAssetByFilename, getMediaAssetById, registerExistingImageAsset } from './media-assets.js';
import { guessMimeType } from './document-parser.js';
import { MiB, reserveStorage, storageConfig } from './storage-quota.js';
import type { ArchiveEntry } from './sillytavern-archive-stream.js';
import type { TransferContext } from './user-transfer.js';

export type FileEntry = ArchiveRows['files'][number];
type Avatar = { image_url?: string | null };
type Reference = { image: boolean; message?: number; name?: string };
type Target = { url: string; filename: string; size_bytes: number };
const targets = new WeakMap<TransferContext, Map<string, Target>>();
const imagePattern = /^\/(?:api\/v1\/images|uploads)\/([a-zA-Z0-9_-]+\.(?:png|webp|gif|jpe?g|avif))$/i;
const docPattern = /^\/api\/v1\/attachments\/([a-f0-9]{24}_[a-zA-Z0-9._-]{1,80})$/;
const expired = (time?: number | null) => time != null && time <= Date.now() / 1000;

function list(raw: string | null): any[] {
  const values = raw && JSON.parse(raw);
  return Array.isArray(values) ? values : [];
}

function references(userId: number, chats: ChatRows, avatars: Avatar[], ctx?: TransferContext) {
  const refs = new Map<string, Reference>();
  const image = (url: string) => {
    if (typeof url === 'string' && imagePattern.test(url)) refs.set(url, { image: true });
  };
  for (const avatar of avatars) if (avatar.image_url) image(avatar.image_url);
  function collect(row: MediaRow, message: number) {
    for (const item of list(row.images)) image(item?.url);
    for (const item of list(row.attachments)) {
      if (
        typeof item?.url === 'string' &&
        docPattern.exec(item.url)?.[1] === item.filename &&
        item.filename &&
        typeof item.name === 'string' &&
        /^[^\\/\x00-\x1f\x7f]{1,255}$/.test(item.name)
      )
        refs.set(item.url, { image: false, message, name: item.name });
    }
  }
  const skipped = new Set<number>();
  for (const chat of chats?.chats ?? []) {
    const localId = ctx?.id('chat', chat.id);
    if (localId && !ownsPersonalChat(userId, localId)) skipped.add(chat.id);
  }
  const copying = new Set<number>();
  for (const row of chats?.messages ?? []) {
    if (skipped.has(row.chat_id) || ctx?.id('message', row.id)) continue;
    copying.add(row.id);
    collect(row, row.id);
  }
  for (const row of chats?.variants ?? []) if (copying.has(row.message_id)) collect(row, row.message_id);
  return refs;
}

// Only accept regular files directly under uploads. Never use a ZIP name as a target path.
function regularFile(filename: string) {
  const file = resolveAttachmentFile(filename);
  if (!file) return;
  const stat = fs.lstatSync(file);
  if (stat.isFile() && stat.size > 0) return { file, size: stat.size };
}

export function exportFiles(
  userId: number,
  chats: ChatRows,
  add: (name: string, source: string | Buffer) => void,
  avatars: Avatar[] = [],
) {
  const files: FileEntry[] = [];
  const doc = db.prepare('SELECT user_id, expires_at FROM storage_documents WHERE filename=?');
  const owned = db.prepare('SELECT 1 FROM chat_messages WHERE id=? AND user_id=?');
  for (const [url, ref] of references(userId, chats, avatars)) {
    const filename = path.basename(url);
    let expiresAt: number | null = null;
    if (ref.image) {
      const asset = getMediaAssetByFilename(filename);
      if (asset?.user_id !== userId || expired(asset.expires_at)) continue;
      expiresAt = JSON.parse(asset.metadata_json || '{}')?.chatExpiresAt ?? null;
    } else {
      // Assistant response files aren't indexed by the user-upload trigger.
      const tracked = doc.get(filename) as { user_id: number; expires_at: number | null } | undefined;
      if ((tracked && tracked.user_id !== userId) || !owned.get(ref.message, userId)) continue;
      expiresAt = tracked?.expires_at ?? null;
    }
    if (expired(expiresAt)) continue;
    const source = regularFile(filename);
    if (!source) continue;
    add('files/' + files.length, source.file);
    files.push({ url, size: source.size, expiresAt });
  }
  return files;
}

export async function prepareFiles(
  userId: number,
  files: FileEntry[],
  entries: Map<string, ArchiveEntry>,
  ctx: TransferContext,
  chats: ChatRows,
  avatars: Avatar[] = [],
) {
  const refs = references(userId, chats, avatars, ctx);
  const mapped = new Map<string, Target>();
  const pending: Array<{ item: FileEntry; ref: Reference; entry: ArchiveEntry; ext?: string }> = [];
  const limit = storageConfig().fileMiB * MiB;
  const seen = new Set<string>();
  let bytes = 0;
  for (const [index, item] of files.entries()) {
    const entry = entries.get('files/' + index);
    if (
      !entry ||
      !item ||
      typeof item.url !== 'string' ||
      seen.has(item.url) ||
      item.size !== entry.size ||
      !Number.isSafeInteger(item.size) ||
      item.size <= 0 ||
      (item.expiresAt !== null && !Number.isSafeInteger(item.expiresAt))
    )
      throw Error('invalid_transfer');
    seen.add(item.url);
    const ref = refs.get(item.url);
    if (!ref || expired(item.expiresAt)) continue;
    let ext: string | undefined;
    if (ref.image) {
      const id = ctx.id('image', item.url);
      const asset = id && getMediaAssetById(id);
      if (asset && asset.user_id === userId && regularFile(asset.storage_filename)?.size === asset.size_bytes) {
        mapped.set(item.url, { url: asset.local_url, filename: asset.storage_filename, size_bytes: asset.size_bytes });
        continue;
      }
    }
    if (item.size > limit) throw Error('file_too_large');
    if (ref.image) {
      const meta = await sharp(entry.path ?? entry.data, { animated: true, limitInputPixels: 60_000_000 }).metadata();
      ext =
        meta.format === 'jpeg' ? 'jpg' : meta.format === 'heif' && meta.compression === 'av1' ? 'avif' : meta.format;
      if (!['png', 'jpg', 'gif', 'webp', 'avif'].includes(ext)) throw Error('image_format_not_supported');
    }
    bytes += item.size;
    pending.push({ item, ref, entry, ext });
  }
  // Preview holds no reservation. Recheck synchronously before writing the batch.
  if (bytes) reserveStorage(userId, bytes, true)();
  const written: string[] = [];
  return {
    bytes,
    count: pending.length,
    write() {
      const release = bytes ? reserveStorage(userId, bytes, true) : undefined;
      try {
        for (const { item, ref, entry, ext } of pending) {
          const filename = ref.image
            ? randomBytes(12).toString('hex') + '.' + ext
            : createAttachmentTarget(ref.name!).filename;
          const file = path.join(getUploadsDir(), filename);
          const url = '/api/v1/' + (ref.image ? 'images/' : 'attachments/') + filename;
          if (entry.path) {
            fs.copyFileSync(entry.path, file, fs.constants.COPYFILE_EXCL);
            written.push(file);
          } else {
            const fd = fs.openSync(file, 'wx');
            written.push(file);
            try {
              fs.writeFileSync(fd, entry.data);
            } finally {
              fs.closeSync(fd);
            }
          }
          if (fs.statSync(file).size !== item.size) throw Error('invalid_transfer');
          mapped.set(item.url, { filename, url, size_bytes: item.size });
          if (ref.image) {
            const asset = registerExistingImageAsset(userId, url, 'user_photo');
            if (!asset || asset.user_id !== userId) throw Error('invalid_transfer');
            if (item.expiresAt)
              db.prepare('UPDATE media_assets SET metadata_json=? WHERE id=?').run(
                JSON.stringify({ chatExpiresAt: item.expiresAt }),
                asset.id,
              );
            ctx.remember('image', item.url, asset.id);
          }
        }
        targets.set(ctx, mapped);
      } finally {
        release?.();
      }
    },
    finish() {
      const track = db.prepare(
        'INSERT INTO storage_documents(filename,user_id,name,size_bytes,message_id,chat_id,expires_at) ' +
          'SELECT ?,?,?,?,id,chat_id,? FROM chat_messages WHERE id=? AND user_id=? ' +
          'ON CONFLICT(filename) DO UPDATE SET expires_at=excluded.expires_at',
      );
      for (const { item, ref } of pending) {
        if (ref.image) continue;
        const id = ctx.id('message', ref.message!);
        if (
          !id ||
          !track.run(mapped.get(item.url)!.filename, userId, ref.name, item.size, item.expiresAt, id, userId).changes
        )
          throw Error('invalid_transfer');
      }
    },
    rollback() {
      for (const file of written) {
        try {
          fs.unlinkSync(file);
        } catch {
          /* best effort after database rollback */
        }
      }
    },
  };
}

export function importedImageUrl(_userId: number, url: string | null, ctx: TransferContext) {
  return typeof url === 'string' && imagePattern.test(url) ? (targets.get(ctx)?.get(url)?.url ?? null) : null;
}

export function importedMedia(userId: number, row: MediaRow, ctx: TransferContext) {
  let content = row.content;
  const images = list(row.images).flatMap((item) => {
    const url = importedImageUrl(userId, item?.url, ctx);
    if (!url) return [];
    content = content.replaceAll(item.url, url);
    return [{ url, type: ['generated', 'external'].includes(item.type) ? item.type : 'user_photo' }];
  });
  const attachments = list(row.attachments).flatMap((item) => {
    const file = item?.url && docPattern.test(item.url) && targets.get(ctx)?.get(item.url);
    if (!file || typeof item.name !== 'string' || item.name.length > 255) return [];
    content = content.replaceAll(item.url, file.url);
    const { name, extracted_text, on_demand, page_count } = item;
    return [
      {
        ...file,
        name,
        mime_type: guessMimeType(name),
        extracted_text: typeof extracted_text === 'string' ? extracted_text : '',
        on_demand: on_demand === true,
        page_count: Number.isSafeInteger(page_count) ? page_count : undefined,
      },
    ];
  });
  return {
    content,
    images: images.length ? JSON.stringify(images) : null,
    attachments: attachments.length ? JSON.stringify(attachments) : null,
  };
}
