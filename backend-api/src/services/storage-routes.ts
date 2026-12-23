import { parseListPage, type ListPage } from './list-page.js';
import { SUPPORTED_EXTENSIONS } from './document-parser.js';
import express from 'express';
import { db } from '../db.js';
import { deleteMessageAttachment, deleteMessageImage } from './chats.js';
import { deleteAttachmentFile } from './attachment-storage.js';
import { deleteMediaAssetIfUnreferenced } from './media-assets.js';
import { adminStorage, saveStorageSettings, storageConfig, userStorage } from './storage-quota.js';
import { discardUpload, storageError, uploadFile } from './storage-uploads.js';

const photoExpiry = "json_extract(a.metadata_json,'$.chatExpiresAt')";
type Notify = (chat: number, payload: Record<string, unknown>) => void;
function changed(row: { chatId: number; messageId: number }, notify?: Notify) {
  if (row.chatId && row.messageId)
    notify?.(row.chatId, {
      type: 'chat_updated',
      chat_id: row.chatId,
      message_id: row.messageId,
      phase: 'user',
    });
}
const listPhotos =
  `SELECT a.id assetId,a.storage_filename filename,a.local_url url,a.size_bytes,
  a.storage_filename name,m.chat_id chatId,m.id messageId,` +
  photoExpiry +
  ` expiresAt
  FROM media_assets a LEFT JOIN media_asset_references r ON r.asset_id=a.id AND r.entity_type='chat_message'
  LEFT JOIN chat_messages m ON m.id=r.entity_id AND m.user_id=a.user_id
  WHERE a.kind='user_photo'`;
const listDocs = `SELECT filename,name,size_bytes,user_id userId,chat_id chatId,message_id messageId,
  expires_at expiresAt,'/api/v1/attachments/'||filename url FROM storage_documents`;

const documents = new Set([
  ...SUPPORTED_EXTENSIONS,
  'doc',
  'xls',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  'epub',
]);
db.function('attachment_kind', { deterministic: true }, (value) => {
  const ext = /\.([^.]+)$/.exec(String(value))?.[1].toLowerCase() ?? '';
  if (/^(mp3|wav|m4a|ogg|flac|aac|opus|aiff|wma|oga)$/.test(ext)) return 'audio';
  if (/^(mp4|mov|mkv|avi|webm|m4v|mpg|mpeg|wmv|flv)$/.test(ext)) return 'video';
  if (/^(png|jpe?g|jfif|gif|webp|bmp|tiff?|heic|avif|svg)$/.test(ext)) return 'image';
  return documents.has(ext) ? 'document' : 'other';
});

// Page the lightweight file index before resolving message links and photo metadata.
const fileIndex = `SELECT filename,name,size_bytes,attachment_kind(name) kind, NULL asset
 FROM storage_documents WHERE user_id=@userId AND message_id IS NOT NULL
 UNION ALL SELECT storage_filename,storage_filename,size_bytes,'image',id
 FROM media_assets WHERE user_id=@userId AND kind='user_photo'`;

function files(userId: number, page: ListPage, kind: string) {
  const { search, limit, offset } = page;
  const filter = (kind ? ' AND kind=@kind' : '') + (search ? ' AND text_contains(name,@search)' : '');
  const params = { userId, kind, search, limit: limit + 1, offset };
  const rows = db
    .prepare(
      `WITH page AS MATERIALIZED (
 SELECT * FROM (${fileIndex}) WHERE 1=1 ${filter} ORDER BY size_bytes DESC,filename DESC LIMIT @limit OFFSET @offset
 )
 SELECT p.filename,p.name,p.size_bytes,p.kind,
 CASE WHEN p.asset IS NULL THEN '/api/v1/attachments/'||p.filename ELSE a.local_url END url,
 COALESCE(d.chat_id,m.chat_id) chatId,COALESCE(d.message_id,m.id) messageId,
 COALESCE(d.expires_at,${photoExpiry}) expiresAt
 FROM page p
 LEFT JOIN storage_documents d ON p.asset IS NULL AND d.filename=p.filename AND d.user_id=@userId
 LEFT JOIN media_assets a ON a.id=p.asset
 LEFT JOIN chat_messages m ON m.id=(SELECT r.entity_id FROM media_asset_references r
 JOIN chat_messages msg ON msg.id=r.entity_id WHERE r.asset_id=p.asset AND r.entity_type='chat_message' AND msg.user_id=@userId
 ORDER BY r.entity_id DESC LIMIT 1)
 ORDER BY p.size_bytes DESC,p.filename DESC`,
    )
    .all(params);
  const more = rows.length > limit;
  if (more) rows.pop();
  if (offset) return { files: rows, more };
  const totals = { document: 0, image: 0, audio: 0, video: 0, other: 0 };
  let total = 0;
  const sums = db
    .prepare(
      `SELECT kind,SUM(size_bytes) bytes,SUM(CASE WHEN 1=1 ${filter} THEN 1 ELSE 0 END) matches
 FROM (${fileIndex}) GROUP BY kind`,
    )
    .all(params) as { kind: keyof typeof totals; bytes: number; matches: number }[];
  for (const group of sums) {
    totals[group.kind] = group.bytes;
    total += group.matches;
  }
  return { files: rows, more, total, totals };
}

function removeDoc(row: any, notify?: Notify) {
  if (row.messageId != null) deleteMessageAttachment(row.userId, row.chatId, row.messageId, row.filename);
  else deleteAttachmentFile(row.filename);
  db.prepare('DELETE FROM storage_documents WHERE filename=?').run(row.filename);
  changed(row, notify);
}

function removePhoto(owner: number, filename: string, notify?: Notify) {
  const photos = db
    .prepare(listPhotos + ' AND a.user_id=? AND a.storage_filename=?')
    .all(owner, filename) as any[];
  if (!photos.length) return false;
  for (const p of photos)
    if (p.messageId) {
      deleteMessageImage(owner, p.messageId, p.url);
      changed(p, notify);
    }
  deleteMediaAssetIfUnreferenced(photos[0].assetId);
  return true;
}

export function pruneStorage(notify?: Notify) {
  const expired = db.prepare(listDocs + ' WHERE expires_at<=unixepoch() OR pending_until<=unixepoch()').all();
  for (const row of expired) removeDoc(row, notify);
  const pictures = db
    .prepare(
      `SELECT a.user_id,a.storage_filename FROM media_assets a WHERE kind='user_photo' AND ` +
        photoExpiry +
        '<=unixepoch()',
    )
    .all() as { user_id: number; storage_filename: string }[];
  for (const row of pictures) removePhoto(row.user_id, row.storage_filename, notify);
}

export function storageRouter(owner: (req: any) => number, notify: Notify) {
  const router = express.Router();
  router.get(['/', '/limits'], (req, res) => {
    const id = owner(req);
    const page = parseListPage(req.query, 500);
    const kind = req.query.kind ?? '';
    if (
      !page ||
      typeof kind !== 'string' ||
      !['', 'audio', 'video', 'image', 'document', 'other'].includes(kind)
    )
      return res.status(400).json({ error: 'invalid_page' });
    if (req.path === '/' && page.offset) return res.json(files(id, page, kind));
    const { fileMiB, analysisMiB } = storageConfig();
    res.json({
      ...userStorage(id),
      config: { fileMiB, analysisMiB, onDemandExtensions: [...SUPPORTED_EXTENSIONS] },
      ...(req.path === '/' ? files(id, page, kind) : {}),
    });
  });
  router.post('/uploads', async (req, res) => {
    try {
      res.json(await uploadFile(owner(req), req));
    } catch (e) {
      const error = storageError(e);
      if (!res.destroyed)
        res
          .status(
            error === 'file_too_large'
              ? 413
              : error.endsWith('_full')
                ? 507
                : error === 'upload_failed'
                  ? 500
                  : 400,
          )
          .json({ error });
    }
  });
  router.delete('/uploads/:id', (req, res) => {
    const ok = discardUpload(owner(req), req.params.id);
    res.status(ok ? 200 : 404).json({ ok });
  });
  router.delete('/files/:filename', (req, res) => {
    const id = owner(req);
    const file = db
      .prepare(listDocs + ' WHERE user_id=? AND filename=? AND message_id IS NOT NULL')
      .get(id, req.params.filename);
    if (file) removeDoc(file, notify);
    else if (!removePhoto(id, req.params.filename, notify))
      return res.status(404).json({ error: 'file_not_found' });
    res.json({ ok: true });
  });
  return router;
}

export function adminStorageRouter() {
  const router = express.Router();
  router.get('/', (_req, res) => res.json(adminStorage()));
  router.put('/', (req, res) => {
    if (!saveStorageSettings(req.body)) return res.status(400).json({ error: 'invalid_storage_settings' });
    res.json(adminStorage());
  });
  return router;
}
