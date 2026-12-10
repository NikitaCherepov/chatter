import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, rm, stat, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = join(tmpdir(), 'chatter-tts-streams');
const headerSize = 44;
const staleAfterMs = 2 * 60 * 60_000;
let nextCleanup = 0;

async function removeStaleSpools() {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[\da-f-]{36}\.wav$/.test(entry.name)) continue;
    const file = join(directory, entry.name);
    const info = await stat(file).catch(() => undefined);
    if (info && Date.now() - info.mtimeMs > staleAfterMs) await rm(file, { force: true }).catch(() => {});
  }
}

export function pcmWaveHeader(bytes: number, sampleRate: number): Buffer {
  const header = Buffer.alloc(headerSize);
  header.write('RIFF', 0);
  header.writeUInt32LE(bytes + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(bytes, 40);
  return header;
}

export class TtsPcmSpool {
  private constructor(private readonly file: FileHandle, readonly path: string) {}

  static async create(): Promise<TtsPcmSpool> {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (Date.now() >= nextCleanup) {
      nextCleanup = Date.now() + 60 * 60_000;
      void removeStaleSpools().catch(() => {});
    }
    const path = join(directory, randomUUID() + '.wav');
    return new TtsPcmSpool(await open(path, 'wx+', 0o600), path);
  }

  private async write(buffer: Buffer, position: number): Promise<void> {
    for (let offset = 0; offset < buffer.length;) {
      const { bytesWritten } = await this.file.write(buffer, offset, buffer.length - offset, position + offset);
      if (!bytesWritten) throw new Error('Empty write to TTS spool');
      offset += bytesWritten;
    }
  }

  append(chunk: Buffer, offset: number) {
    return this.write(chunk, headerSize + offset);
  }

  async read(size: number, start: number): Promise<Buffer> {
    const buffer = Buffer.allocUnsafe(size);
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await this.file.read(buffer, offset, size - offset, headerSize + start + offset);
      if (!bytesRead) throw new Error('Unexpected end of TTS spool');
      offset += bytesRead;
    }
    return buffer;
  }

  writeHeader(bytes: number, sampleRate: number) {
    return this.write(pcmWaveHeader(bytes, sampleRate), 0);
  }

  async close() {
    try { await this.file.close(); }
    finally { await rm(this.path, { force: true }); }
  }
}
