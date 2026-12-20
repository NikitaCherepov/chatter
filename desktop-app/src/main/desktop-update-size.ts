import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { computeOperations, OperationKind } from 'electron-updater/out/differentialDownloader/downloadPlanBuilder';
import type { UpdateInfo } from 'electron-updater';

type BlockMap = Parameters<typeof computeOperations>[0];
const parse = (data: Uint8Array): BlockMap =>
  JSON.parse(gunzipSync(data, { maxOutputLength: 16 * 1024 * 1024 }).toString());
const validVersion = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

async function releaseMap(version: string, file: string) {
  const url = `https://github.com/NikitaCherepov/chatter/releases/download/v${version}/${file}.blockmap`;
  const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!response.ok || Number(response.headers.get('content-length')) > 4 * 1024 * 1024)
    throw Error('blockmap unavailable');
  return parse(new Uint8Array(await response.arrayBuffer()));
}

// NSIS reuses blocks from installer.exe. The downloaded installer on disk is always full size.
export async function desktopUpdateSize(info: UpdateInfo, installed: string, cache: string, log: (msg: string) => void) {
  const file = info.files?.find(item => /\.exe$/i.test(item.url)) ?? info.files?.[0];
  const size = file?.size ?? 0;
  if (!file || !size || !cache || !validVersion.test(info.version) || !validVersion.test(installed) ||
      !/^[\w.+-]+\.exe$/i.test(file.url) || !file.url.includes(info.version)) return { size };
  try {
    const installer = await stat(join(cache, 'installer.exe'));
    const [oldMap, newMap] = await Promise.all([
      readFile(join(cache, 'current.blockmap')).then(parse)
        .catch(() => releaseMap(installed, file.url.replace(info.version, installed))),
      releaseMap(info.version, file.url),
    ]);
    if (oldMap.files[0].sizes.reduce((a, b) => a + b, 0) !== installer.size) throw Error('stale installer cache');
    const operations = computeOperations(oldMap, newMap, { info: log, warn: log, error: log });
    let download = 0, copied = 0;
    for (const op of operations) {
      if (op.kind === OperationKind.DOWNLOAD) download += op.end - op.start;
      else copied += op.end - op.start;
    }
    if (download + copied !== size || download <= 0 || !copied) return { size };
    log(`estimated download: ${download} bytes, reuse: ${copied} bytes, installer: ${size} bytes`);
    return { size, estimatedSize: download };
  } catch {
    log('Differential estimate unavailable. Showing installer size.');
    return { size };
  }
}
