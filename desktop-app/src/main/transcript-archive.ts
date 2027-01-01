import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, promises as fs } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { SavedTranscript, TranscriptData, TranscriptEntry, TranscriptProgress } from './voice-transcription-contract';

export const transcriptScheme = 'chatter-transcript';
const validId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const audioExtension = /^\.(mp3|wav|flac|ogg)$/;
const omitCues = ({ cues, translations, ...entry }: SavedTranscript): TranscriptEntry => entry;
const translationFile = /^translation-([a-z]{2,3})\.json$/;
const validTexts = (texts: unknown, length: number): texts is string[] =>
  Array.isArray(texts) && texts.length > 0 && texts.length <= length &&
  texts.every(text => typeof text === 'string' && text.trim().length > 0);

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

  private async original(scope: string, id: string): Promise<SavedTranscript> {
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

  async open(scope: string, id: string): Promise<SavedTranscript> {
    const record = await this.original(scope, id);
    const dir = await this.recordFolder(account(scope), id);
    const translations: Record<string, string[]> = {};
    for (const file of await fs.readdir(dir, { withFileTypes: true })) {
      const language = translationFile.exec(file.name)?.[1];
      if (!language || !file.isFile()) continue;
      try {
        const data = JSON.parse(await fs.readFile(join(dir, file.name), 'utf8'));
        if (data.id === id && validTexts(data.texts, record.cues.length)) translations[language] = data.texts;
      } catch { /* A damaged translation must not hide the original. */ }
    }
    return { ...record, translations };
  }

  async saveTranslation(scope: string, id: string, language: string, texts: string[]) {
    if (typeof language !== 'string' || !/^[a-z]{2,3}$/.test(language)) throw Error('transcript_language');
    const record = await this.original(scope, id);
    if (!validTexts(texts, record.cues.length)) throw Error('transcript_translation');
    const dir = await this.recordFolder(account(scope), id);
    await this.replaceJson(join(dir, 'translation-' + language + '.json'), { id, texts });
  }

  async append(scope: string, id: string, from: number, progress: TranscriptProgress) {
    const { audioUrl, ...record } = await this.original(scope, id);
    const { processed, elapsed, status, format, timestamps, cues } = progress;
    if (record.status === 'done' || record.processed !== from || processed < from ||
        !Array.isArray(cues) || cues.some(cue => cue.start < from)) throw Error('transcript_progress');
    // Keep the original cues, audio and translations. Translations now cover a prefix.
    const next = { ...record, processed, elapsed, status, format, timestamps, cues: record.cues.concat(cues) };
    checkData(next);
    const dir = await this.recordFolder(account(scope), id);
    await this.replaceJson(join(dir, 'transcript.json'), next);
    return omitCues({ ...next, audioUrl });
  }

  private async replaceJson(file: string, data: unknown) {
    const temp = file + '.' + randomUUID() + '.part';
    try {
      await fs.writeFile(temp, JSON.stringify(data), { flag: 'wx' });
      await fs.rename(temp, file);
    } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
  }

  async list(scope: string) {
    const rows: TranscriptEntry[] = [];
    for (const id of await fs.readdir(await this.folder(scope))) {
      if (!validId.test(id)) continue;
      // A damaged or incomplete entry must not hide the rest of the library.
      try { rows.push(omitCues(await this.original(scope, id))); } catch { continue; }
    }
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  }

  async recover(source: string, target: string): Promise<number> {
    if (source === target) return 0;
    const from = join(this.root, account(source));
    const stat = await fs.lstat(from).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!stat) return 0;
    if (!stat.isDirectory()) throw Error('transcript_scope');
    const to = await this.folder(target);
    let copied = 0;
    for (const id of await fs.readdir(from)) {
      if (!validId.test(id)) continue;
      const dest = join(to, id);
      if (await fs.lstat(dest).then(() => true, error => {
        if (error.code !== 'ENOENT') throw error;
        return false;
      })) continue;
      // Reuse the archive's validation and keep text-only entries when audio is missing or damaged.
      const record = await this.open(source, id).catch(() => null);
      if (!record) continue;
      const { audioUrl, translations, ...metadata } = record;
      const temp = await fs.mkdtemp(join(to, '.recover-'));
      try {
        if (audioUrl) {
          const { file, name } = await this.mediaFile(audioUrl);
          await fs.copyFile(file, join(temp, name), constants.COPYFILE_EXCL);
        }
        for (const [language, texts] of Object.entries(translations ?? {})) {
          await fs.writeFile(join(temp, 'translation-' + language + '.json'), JSON.stringify({ id, texts }), { flag: 'wx' });
        }
        await fs.writeFile(join(temp, 'transcript.json'), JSON.stringify(metadata), { flag: 'wx' });
        await fs.rename(temp, dest);
        copied++;
      } catch (error) {
        await fs.rm(temp, { recursive: true, force: true });
        throw error;
      }
    }
    return copied;
  }

  // A converted track can be played and exported even before speech recognition starts.
  async prepareMp3(scope: string, source: string, convert: (output: string) => Promise<void>, signal: AbortSignal) {
    const id = randomUUID();
    const dir = join(await this.folder(scope), id);
    const path = join(dir, 'audio.mp3');
    await fs.mkdir(dir);
    const discard = async () => {
      // Saving the transcript adopts this directory. Never remove an archived track.
      if (await fs.lstat(join(dir, 'transcript.json')).then(() => true, error => error.code !== 'ENOENT')) return;
      await fs.rm(path, { force: true }).catch(() => {});
      await fs.rmdir(dir).catch(() => {});
    };
    try {
      signal.throwIfAborted();
      await convert(path);
      const { size } = await fs.stat(path);
      if (!size) throw Error('audio_file_invalid');
      signal.throwIfAborted();
      signal.addEventListener('abort', discard, { once: true });
      return { name: basename(source, extname(source)) + '.mp3', size,
        audioUrl: transcriptScheme + '://audio/' + account(scope) + '/' + id + '/audio.mp3' };
    } catch (error) {
      await discard();
      throw error;
    }
  }

  async save(scope: string, data: TranscriptData, source: string | { audioUrl: string }) {
    checkData(data);
    if (typeof source !== 'string') {
      const { file, name, stat, hash, id, dir } = await this.mediaFile(source.audioUrl);
      if (hash !== account(scope) || name !== 'audio' + extname(data.name).toLowerCase() || stat.size !== data.size)
        throw Error('transcript_source');
      // A second recognition pass creates a new entry, just like a regular audio import.
      const metadata = join(dir, 'transcript.json');
      try {
        await fs.writeFile(metadata, JSON.stringify({ ...data, version: 1, id, createdAt: Date.now() }), { flag: 'wx' });
        return omitCues(await this.original(scope, id));
      } catch (error: any) {
        if (error.code !== 'EEXIST') throw error;
        source = file;
      }
    }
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
    return omitCues(await this.original(scope, id));
  }

  async remove(scope: string, id: string) {
    const { name, translations } = await this.open(scope, id);
    const dir = await this.recordFolder(account(scope), id);
    for (const language of Object.keys(translations ?? {})) {
      await fs.rm(join(dir, 'translation-' + language + '.json'), { force: true });
    }
    await fs.rm(join(dir, 'audio' + extname(name).toLowerCase()), { force: true });
    await fs.unlink(join(dir, 'transcript.json'));
    // Never delete files the user may have added to this folder.
    await fs.rmdir(dir).catch(() => {});
  }

  private async mediaFile(url: string) {
    const { protocol, hostname, pathname } = new URL(url);
    const [, hash, id, name, ...extra] = pathname.split('/');
    if (protocol !== transcriptScheme + ':' || hostname !== 'audio' || extra.length || !/^audio\.(mp3|wav|flac|ogg)$/.test(name)) throw Error('transcript_media');
    const dir = await this.recordFolder(hash, id);
    const file = join(dir, name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || !stat.size) throw Error('transcript_media');
    return { file, stat, name, hash, id, dir };
  }

  async audioPath(url: string) {
    return (await this.mediaFile(url)).file;
  }

  async mp3Path(url: string) {
    const { name, file } = await this.mediaFile(url);
    if (name !== 'audio.mp3') throw Error('transcript_media');
    return file;
  }

  // Electron's file: fetch returns 200 even for a partial read. Chromium needs
  // a 206 and Content-Range before it will let the player seek to a cue.
  async media(request: Request) {
    const { file, stat, name } = await this.mediaFile(request.url);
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
