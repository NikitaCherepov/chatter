import { parseManifest, type ArchiveData } from './transfer-schema.js';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { Zip, ZipDeflate } from 'fflate';
import { pipeline } from 'node:stream/promises';
import type { Readable, Writable } from 'node:stream';
import { extractBackupStream, type ArchiveEntry } from './sillytavern-archive-stream.js';

// ZIP32. Leave space for the directory, checksums and compression overhead.
const max = 4 * 1024 ** 3 - 64 * 1024 ** 2;
const manifestLimit = 128 * 1024 ** 2;
const limits = { upload: 0xffffffff, extracted: max + 8 * 1024 ** 2, entry: max, count: 60002 };
export type Sources = Map<string, string | Buffer>;

export function streamArchive(data: ArchiveData, files: Sources, output: Writable) {
  const manifest = Buffer.from(JSON.stringify(data));
  let bytes = manifest.length;
  for (const file of files.values()) bytes += typeof file === 'string' ? fs.statSync(file).size : file.length;
  if (bytes > max || manifest.length > manifestLimit || files.size > limits.count - 2)
    throw Error('transfer_too_large');
  async function* encode() {
    const pending: Uint8Array[] = [];
    const zip = new Zip((error, chunk) => {
      if (error) throw error;
      pending.push(chunk);
    });
    const digests: Record<string, string> = {};
    async function* add(name: string, source: string | Buffer) {
      const file = new ZipDeflate(name, { level: 1 });
      zip.add(file);
      const hash = createHash('sha256');
      const input = typeof source === 'string' ? fs.createReadStream(source) : [source];
      for await (const chunk of input) {
        hash.update(chunk);
        file.push(chunk);
        yield* pending.splice(0);
      }
      file.push(new Uint8Array(), true);
      digests[name] = hash.digest('hex');
      yield* pending.splice(0);
    }
    yield* add('chatter.json', manifest);
    for (const [name, source] of files) yield* add(name, source);
    yield* add('checksums.json', Buffer.from(JSON.stringify(digests)));
    zip.end();
    yield* pending;
  }
  return pipeline(encode(), output);
}

export async function receiveArchive(input: Readable, directory: string) {
  const list = await extractBackupStream(
    input,
    directory,
    (name) => {
      if (!/^(chatter\.json|checksums\.json|files\/\d+)$/.test(name)) throw Error('transfer_invalid');
      return true;
    },
    limits,
  );
  const entries = new Map(list.map((e) => [e.name, e]));
  const manifest = entries.get('chatter.json');
  const sums = entries.get('checksums.json');
  if (!manifest || !sums || manifest.size > manifestLimit || sums.size > 8 * 1024 ** 2) throw Error('transfer_invalid');
  const checks = JSON.parse(sums.data.toString('utf8'));
  if (!checks || typeof checks !== 'object' || Array.isArray(checks)) throw Error('transfer_invalid');
  for (const entry of list) {
    if (entry === sums) continue;
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(entry.path!)) hash.update(chunk);
    if (hash.digest('hex') !== checks[entry.name]) throw Error('transfer_invalid');
  }
  return entries;
}

export function readArchive(entries: Map<string, ArchiveEntry>) {
  const data = parseManifest(entries.get('chatter.json')!.data);
  if (entries.size !== data.files.length + 2) throw Error('transfer_invalid');
  return data;
}
