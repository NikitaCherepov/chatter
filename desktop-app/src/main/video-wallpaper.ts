import * as fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { VIDEO_WALLPAPER_BYTES } from './appearance-project';

function videoInfo(file: string) {
  const stat = fs.lstatSync(file);
  const ext = extname(file).toLowerCase();
  if (!stat.isFile() || stat.size < 12 || stat.size > VIDEO_WALLPAPER_BYTES)
    throw Error('appearance_video_invalid');
  const header = Buffer.alloc(12);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, header, 0, header.length, 0); }
  finally { fs.closeSync(fd); }
  if (!(ext === '.mp4' && header.toString('ascii', 4, 8) === 'ftyp') &&
      !(ext === '.webm' && header.readUInt32BE(0) === 0x1a45dfa3))
    throw Error('appearance_video_invalid');
  return { ext, size: stat.size };
}

// The picker copies once, incrementally. Never send the video over renderer IPC.
export async function importVideo(file: string, asset: (name: string) => string) {
  const { ext, size } = videoInfo(file);
  const tmp = asset(randomUUID() + '.tmp');
  try {
    const hash = createHash('sha256');
    const source = fs.createReadStream(file, { end: size - 1 });
    source.on('data', chunk => hash.update(chunk));
    await pipeline(source, fs.createWriteStream(tmp, { flags: 'wx' }));
    if (source.bytesRead !== size) throw Error('appearance_video_invalid');
    const name = hash.digest('hex') + ext;
    if (!fs.existsSync(asset(name))) fs.renameSync(tmp, asset(name));
    return { name, size };
  } finally { fs.rmSync(tmp, { force: true }); }
}

// Drafts and ZIP imports use the synchronous project reader. Bound the scratch buffer.
export function cacheVideo(file: string, asset?: (name: string) => string) {
  const { ext, size } = videoInfo(file);
  const fd = fs.openSync(file, 'r');
  const hash = createHash('sha256');
  try {
    const bytes = Buffer.allocUnsafe(Math.min(size, 1024 ** 2));
    for (let left = size; left > 0;) {
      const read = fs.readSync(fd, bytes, 0, Math.min(bytes.length, left), null);
      if (!read) throw Error('appearance_video_invalid');
      hash.update(bytes.subarray(0, read));
      left -= read;
    }
  } finally { fs.closeSync(fd); }
  const name = hash.digest('hex') + ext;
  if (asset && !fs.existsSync(asset(name))) fs.copyFileSync(file, asset(name), fs.constants.COPYFILE_EXCL);
  return name;
}

export function videoResponse(file: string, range?: string | null) {
  const { size, ext } = videoInfo(file);
  let start = 0, end = size - 1;
  const headers = new Headers({
    'Content-Type': ext === '.mp4' ? 'video/mp4' : 'video/webm',
    'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) start = Number(match[1]);
    else start = Math.max(0, size - Number(match?.[2]));
    if (match?.[1] && match[2]) end = Math.min(end, Number(match[2]));
    if (!match || start > end || start >= size)
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  }
  headers.set('Content-Length', String(end - start + 1));
  const stream = fs.createReadStream(file, { start, end });
  return new Response(Readable.toWeb(stream, { strategy: { highWaterMark: 2 } }) as ReadableStream<Uint8Array>,
    { status: range ? 206 : 200, headers });
}
