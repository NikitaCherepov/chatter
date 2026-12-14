import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, promises as fs } from 'node:fs';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { SavedTranscript, TranscriptData, TranscriptEntry } from './voice-transcription-contract';

export const transcriptScheme = 'chatter-transcript';
const validId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const audioExtension = /^\.(mp3|wav|flac|ogg)$/;
const omitCues = ({ cues, ...entry }: SavedTranscript): TranscriptEntry => entry;

function account(scope: string) {
  const [base, user] = JSON.parse(scope);
  if (!base || typeof base !== 'string' || !Number.isSafeInteger(user) || user <= 0) throw Error('transcript_scope');
  return createHash('sha256').update(scope).digest('hex');
}

function checkData(data: TranscriptData) {
  if (!audioExtension.test(extname(data.name).toLowerCase()) || !Number.isSafeInteger(data.size) || data.size <= 0
    || !Number.isFinite(data.processed) || !Number.isFinite(data.elapsed) || !['done', 'stopped', 'failed'].includes(data.status)
    || !Array.isArray(data.cues) || !data.cues.length
    || !data.cues.every(c => Number.isFinite(c.start) && c.start >= 0 && c.end > c.start && c.end <= data.processed
      && typeof c.text === 'string')) throw Error('transcript_invalid');
}

export class TranscriptArchive {
  constructor(private readonly root: string) {}

  async folder(scope: string) {
    const path = join(this.root, account(scope));
    await fs.mkdir(path, { recursive: true });
    if (!(await fs.lstat(path)).isDirectory()) throw Error('transcript_scope');
    return path;
  }

  private async recordFolder(hash: string, id: string) {
    if (!/^[a-f0-9]{64}$/.test(hash) || !validId.test(id)) throw Error('transcript_id');
    const path = join(this.root, hash, id);
    if (!(await fs.lstat(join(this.root, hash))).isDirectory() || !(await fs.lstat(path)).isDirectory()) throw Error('transcript_id');
    return path;
  }

  async open(scope: string, id: string): Promise<SavedTranscript> {
    const hash = account(scope);
    const dir = await this.recordFolder(hash, id);
    const file = join(dir, 'transcript.json');
    if (!(await fs.lstat(file)).isFile()) throw Error('transcript_invalid');
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (data.version !== 1 || data.id !== id || !Number.isFinite(data.createdAt)) throw Error('transcript_invalid');
    checkData(data);
    const name = 'audio' + extname(data.name).toLowerCase();
    const audio = await fs.lstat(join(dir, name)).catch(() => null);
    const audioUrl = audio?.isFile() && audio.size === data.size ? transcriptScheme + '://audio/' + hash + '/' + id + '/' + name : null;
    return { ...data, audioUrl };
  }

  async list(scope: string) {
    const rows: TranscriptEntry[] = [];
    for (const id of await fs.readdir(await this.folder(scope))) {
      if (!validId.test(id)) continue;
      // A damaged or incomplete entry must not hide the rest of the library.
      try { rows.push(omitCues(await this.open(scope, id))); } catch { continue; }
    }
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  }

  async save(scope: string, data: TranscriptData, source: string) {
    checkData(data);
    const id = randomUUID();
    const dir = join(await this.folder(scope), id);
    const extension = extname(data.name).toLowerCase();
    const audio = join(dir, 'audio' + extension);
    await fs.mkdir(dir);
    // Keep the text even if the original disappeared or there is not enough space for audio.
    const metadata = { ...data, version: 1, id, createdAt: Date.now() };
    await fs.writeFile(join(dir, 'transcript.json'), JSON.stringify(metadata), { flag: 'wx' });
    try {
      if (!source || extname(source).toLowerCase() !== extension || (await fs.stat(source)).size !== data.size) throw Error('transcript_source');
      await fs.copyFile(source, audio + '.part', constants.COPYFILE_EXCL);
      await fs.rename(audio + '.part', audio);
    } catch {
      await fs.rm(audio + '.part', { force: true }).catch(() => {});
    }
    return omitCues(await this.open(scope, id));
  }

  async remove(scope: string, id: string) {
    const { name } = await this.open(scope, id);
    const dir = await this.recordFolder(account(scope), id);
    await fs.rm(join(dir, 'audio' + extname(name).toLowerCase()), { force: true });
    await fs.unlink(join(dir, 'transcript.json'));
    // Never delete files the user may have added to this folder.
    await fs.rmdir(dir).catch(() => {});
  }

  // Electron's file: fetch returns 200 even for a partial read. Chromium needs
  // a 206 and Content-Range before it will let the player seek to a cue.
  async media(request: Request) {
    const { hostname, pathname } = new URL(request.url);
    const [, hash, id, name, ...extra] = pathname.split('/');
    if (hostname !== 'audio' || extra.length || !/^audio\.(mp3|wav|flac|ogg)$/.test(name)) throw Error('transcript_media');
    const file = join(await this.recordFolder(hash, id), name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || !stat.size) throw Error('transcript_media');
    const size = stat.size;
    const range = request.headers.get('range');
    const match = range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    const type = extname(name).slice(1);
    const body = request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file, { start, end }), {
      strategy: { highWaterMark: 2 },
    }) as ReadableStream;
    return new Response(body, {
      status: match ? 206 : 200,
      headers: {
        'Content-Type': 'audio/' + (type === 'mp3' ? 'mpeg' : type),
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Cache-Control': 'no-store',
        ...(match && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
      },
    });
  }
}
