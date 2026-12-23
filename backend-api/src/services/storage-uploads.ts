import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import type { IncomingMessage } from 'node:http';
import { db } from '../db.js';
import {
  MAX_EXTRACTED_TEXT_CHARS,
  createAttachmentTarget,
  deleteAttachmentFile,
  resolveAttachmentFile,
  saveUserDocument,
} from './attachment-storage.js';
import { guessMimeType, TEXT_EXTENSIONS, SUPPORTED_EXTENSIONS } from './document-parser.js';
import { inspectDocument } from './attachment-reader.js';
import { withAttachmentMetadata } from './chat-attachments.js';
import { MiB, reserveStorage, storageConfig, expiry } from './storage-quota.js';

function safeName(raw: unknown) {
  if (
    typeof raw !== 'string' ||
    !raw.trim() ||
    raw.length > 255 ||
    /[\\/\x00-\x1f\x7f]/.test(raw) ||
    /^\.+$/.test(raw)
  )
    throw Error('bad_filename');
  return raw.trim();
}

function stage(userId: number, name: string, filename: string, size: number, expiresAt: number | null) {
  const uploadId = randomUUID();
  db.prepare(
    `INSERT INTO storage_documents(filename,user_id,name,size_bytes,upload_id,pending_until,expires_at)
    VALUES(?,?,?,?,?,unixepoch()+86400,?)`,
  ).run(filename, userId, name, size, uploadId, expiresAt);
  return uploadId;
}

const canAnalyze = (name: string, bytes: number) =>
  bytes <= storageConfig().analysisMiB * MiB &&
  SUPPORTED_EXTENSIONS.has(path.extname(name).slice(1).toLowerCase());

export async function uploadFile(userId: number, req: IncomingMessage & { query: Record<string, unknown> }) {
  const name = safeName(req.query.name);
  const expiresAt = expiry(req.query.ttlDays);
  const size = Number(req.headers['content-length']);
  if (req.headers['content-type'] !== 'application/octet-stream' || !Number.isSafeInteger(size) || size <= 0)
    throw Error('invalid_upload');
  const release = reserveStorage(userId, size);
  try {
    const { filename, filepath } = createAttachmentTarget(name);
    const output = fs.createWriteStream(filepath, { flags: 'wx' });
    try {
      await pipeline(req, output);
      if (output.bytesWritten !== size) throw Error('invalid_upload');
      const uploadId = stage(userId, name, filename, size, expiresAt);
      return { uploadId, filename: name, size_bytes: size, analyzed: canAnalyze(name, size) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') deleteAttachmentFile(filename);
      throw e;
    }
  } finally {
    release();
  }
}

export function discardUpload(userId: number, uploadId: string) {
  const file = db
    .prepare(
      'DELETE FROM storage_documents WHERE user_id=? AND upload_id=? AND message_id IS NULL RETURNING filename',
    )
    .get(userId, uploadId) as { filename: string } | undefined;
  if (file) deleteAttachmentFile(file.filename);
  return !!file;
}

type Upload = { name: string; filename: string; size_bytes: number };
async function legacyUpload(userId: number, doc: any) {
  if (typeof doc?.base64 !== 'string') throw Error('invalid_upload');
  const name = safeName(doc.filename || 'document');
  const bytes = Buffer.from(doc.base64, 'base64');
  const release = reserveStorage(userId, bytes.length);
  try {
    const saved = await saveUserDocument(bytes, name);
    try {
      return stage(userId, name, saved.filename, bytes.length, expiry(doc.ttlDays));
    } catch (e) {
      deleteAttachmentFile(saved.filename);
      throw e;
    }
  } finally {
    release();
  }
}

export async function chatDocuments(userId: number, docs: any[], chatId?: number) {
  if (!Array.isArray(docs) || !docs.length) return null;
  const humanOnly =
    chatId &&
    db
      .prepare(
        `SELECT 1 FROM user_chats WHERE id=? AND room_enabled=1 AND
    NOT EXISTS (SELECT 1 FROM chat_agents WHERE chat_id=? AND is_active=1)`,
      )
      .get(chatId, chatId);
  const saved = [];
  const claims: Array<{ id: string; filename: string }> = [];
  const legacy: string[] = [];
  try {
    for (const doc of docs) {
      const id = typeof doc?.uploadId === 'string' ? doc.uploadId : await legacyUpload(userId, doc);
      if (!doc?.uploadId) legacy.push(id);
      // Claim atomically. The chat_messages trigger finalizes ownership on persistence.
      const file = db
        .prepare(
          `UPDATE storage_documents SET upload_id=NULL
        WHERE user_id=? AND upload_id=? AND pending_until>unixepoch() AND (expires_at IS NULL OR expires_at>unixepoch())
        RETURNING filename,name,size_bytes`,
        )
        .get(userId, id) as Upload | undefined;
      if (!file) throw Error('upload_expired');
      claims.push({ id, filename: file.filename });
      const filepath = resolveAttachmentFile(file.filename);
      if (!filepath) throw Error('upload_expired');
      const ext = path.extname(file.name).slice(1).toLowerCase();
      const supported = !humanOnly && SUPPORTED_EXTENSIONS.has(ext);
      let text = '';
      let page_count: number | undefined;
      if (supported && canAnalyze(file.name, file.size_bytes)) {
        if (TEXT_EXTENSIONS.has(ext)) {
          if (file.size_bytes <= MAX_EXTRACTED_TEXT_CHARS)
            text = await fs.promises.readFile(filepath, 'utf8');
        } else {
          const preview = await inspectDocument(file.filename, file.name, { page: 1, auto: true }).catch(
            () => null,
          );
          page_count = preview?.total_pages;
          text = preview?.text || '';
        }
      }
      saved.push(
        withAttachmentMetadata({
          ...file,
          mime_type: guessMimeType(file.name),
          extracted_text: text,
          on_demand: supported && !text,
          page_count,
          url: '/api/v1/attachments/' + file.filename,
        }),
      );
    }
    return saved;
  } catch (e) {
    for (const { id, filename } of claims) {
      db.prepare('UPDATE storage_documents SET upload_id=? WHERE filename=? AND message_id IS NULL').run(
        id,
        filename,
      );
    }
    for (const id of legacy) discardUpload(userId, id);
    throw e;
  }
}

export function storageError(e: unknown) {
  const err = e as NodeJS.ErrnoException;
  if (err?.code === 'ENOSPC' || err?.code === 'EDQUOT' || err?.code === 'SQLITE_FULL')
    return 'server_storage_full';
  return [
    'server_storage_full',
    'user_storage_full',
    'file_too_large',
    'upload_expired',
    'bad_filename',
    'invalid_expiry',
    'invalid_upload',
    'image_format_not_supported',
  ].includes(err?.message)
    ? err.message
    : 'upload_failed';
}
