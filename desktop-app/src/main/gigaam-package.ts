import { createHash } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const revision = '8bfa195d60dac36259ad86d1a5ac0e2d9e1a0bad';
const url = 'https://huggingface.co/Tdhdcd/gigaam-v4-rnnt-stream-int8-onnx/resolve/' + revision + '/gigaam-v4-rnnt-stream-int8.tar';
const checksum = '819f8f3bf414c6316543119b3658c8d30d5eac038205f961d08c19518ade13a5';
const archiveSize = 250695680;
const members = {
  'frontend.onnx': 3228802,
  'step.onnx': 240140760,
  'decoder.onnx': 4599970,
  'joint.onnx': 2712938,
  'pieces.txt': 5961,
};

export class GigaPackage {
  readonly directory: string;
  private pending?: Promise<void>;
  private received = 0;
  constructor(private readonly root: string, private readonly download: (url: string, init: { signal: AbortSignal }) => Promise<Response>) {
    this.directory = join(root, 'gigaam-' + revision);
  }

  private async installed() {
    try {
      const sizes = await Promise.all(Object.entries(members).map(async ([name, size]) =>
        (await fs.stat(join(this.directory, name))).size === size));
      return sizes.every(Boolean);
    } catch { return false; }
  }

  async status() {
    return { installed: await this.installed(), downloading: Boolean(this.pending), received: this.received, total: archiveSize };
  }

  install() {
    if (!this.pending) this.pending = this.prepare().finally(() => { this.pending = undefined; this.received = 0; });
    return this.pending;
  }

  private async prepare() {
    if (await this.installed()) return;
    await fs.mkdir(this.root, { recursive: true });
    const staging = await fs.mkdtemp(join(this.root, '.install-'));
    const archive = join(staging, 'weights.tar');
    try {
      const response = await this.download(url, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!response.ok || !response.body) throw new Error('Model download failed (HTTP ' + response.status + ')');
      const hash = createHash('sha256');
      const owner = this;
      await pipeline(response.body as unknown as AsyncIterable<Uint8Array>, async function* (chunks) {
        for await (const chunk of chunks) {
          owner.received += chunk.length;
          if (owner.received > archiveSize) throw new Error('Incorrect model download size');
          hash.update(chunk);
          yield chunk;
        }
      }, createWriteStream(archive));
      if (this.received !== archiveSize || hash.digest('hex') !== checksum) throw new Error('Model checksum mismatch');
      // Extract only the expected members of the verified, immutable archive.
      await promisify(execFile)(process.platform === 'win32' ? 'tar.exe' : 'tar',
        ['-xf', archive, '-C', staging, ...Object.keys(members)], { windowsHide: true });
      await fs.unlink(archive);
      if (await this.installed()) return;
      await fs.rm(this.directory, { recursive: true, force: true });
      await fs.rename(staging, this.directory);
    } finally { await fs.rm(staging, { recursive: true, force: true }); }
  }
}
