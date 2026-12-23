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
    notify?.(row.chatId, { type: 'chat_updated', chat_id: row.chatId, message_id: row.messageId, phase: 'user' });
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

function files(userId: number) {
  const docs = db.prepare(listDocs + ' WHERE user_id=? AND message_id IS NOT NULL').all(userId) as any[];
  const images = db.prepare(listPhotos + ' AND a.user_id=? GROUP BY a.id').all(userId) as any[];
  return [
    ...docs.map((f) => ({
      ...f,
      kind: /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(f.name)
        ? 'audio'
        : /\.(mp4|mov|mkv|avi|webm)$/i.test(f.name)
          ? 'video'
          : 'document',
    })),
    ...images.map((f) => ({ ...f, kind: 'image' })),
  ].sort((a, b) => b.size_bytes - a.size_bytes);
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
    const { fileMiB, analysisMiB } = storageConfig();
    res.json({
      ...userStorage(id),
      config: { fileMiB, analysisMiB },
      files: req.path === '/' ? files(id) : undefined,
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
