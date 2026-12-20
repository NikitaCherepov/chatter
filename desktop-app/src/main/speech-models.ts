import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createWriteStream, promises as fs, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { promisify } from 'node:util';
import manifest from './speech-model-manifest.json';

type PackageId = keyof typeof manifest;
export type SpeechModelId = Extract<PackageId, 'local' | 'gigaam' | 'gigaam-multi'>;
export type OptionalSpeechModel = Exclude<SpeechModelId, 'gigaam'>;
type DownloadablePackage = Exclude<PackageId, 'gigaam' | 'kitten-nano'>;
function isBundled(id: PackageId): id is 'gigaam' | 'kitten-nano' {
  return id === 'gigaam' || id === 'kitten-nano';
}
export type SpeechModelAction = 'install' | 'remove' | 'cancel';
export type SpeechModelStatus = { installed: boolean; bundled: boolean; downloading: boolean; received: number; total: number; runtimeAvailable?: boolean };
export type SpeechModelStatuses = Record<SpeechModelId, SpeechModelStatus>;
type Download = (url: string, init: { signal: AbortSignal }) => Promise<Response>;
type FilePackage = {
  runtime?: { url: string; bytes: number; sha256: string; files: Record<string, number> };
  folders?: Record<string, string>;
  directory: string; url: string; bytes: number; files: Record<string, number> } & (
  { sha256: string; archive?: string; fileHashes?: Record<string, string> } |
  { sha256?: never; archive?: never; fileHashes: Record<string, string> }
);
type Job = { action: 'install' | 'remove'; controller: AbortController; received: number; done: Promise<void> };

export class SpeechModels {
  private readonly jobs = new Map<DownloadablePackage, Job>();
  private readonly users = new Map<PackageId, number>();
  constructor(private readonly root: string, private readonly bundledModels: string, private readonly fetchFile: Download,
    private readonly specs: Record<PackageId, FilePackage> = manifest) {}

  directory(id: PackageId) {
    return join(isBundled(id) ? this.bundledModels : this.root, this.specs[id].directory);
  }

  private installed(id: PackageId, dir = this.directory(id)) {
    const spec = this.specs[id];
    return Object.entries({ ...spec.files, ...spec.runtime?.files }).every(([name, size]) =>
      statSync(join(dir, name), { throwIfNoEntry: false })?.size === size);
  }

  packageStatus(id: PackageId): SpeechModelStatus {
    const job = isBundled(id) ? undefined : this.jobs.get(id);
    return { installed: this.installed(id), bundled: isBundled(id), downloading: job?.action === 'install',
      received: job?.received ?? 0, total: this.specs[id].bytes };
  }

  status(): SpeechModelStatuses {
    return { gigaam: this.packageStatus('gigaam'), local: this.packageStatus('local'), 'gigaam-multi': this.packageStatus('gigaam-multi') };
  }

  available(id: PackageId) {
    return (isBundled(id) || this.jobs.get(id)?.action !== 'remove') && this.installed(id);
  }

  // Hold model files through streaming, full-recording retries and CLI fallback.
  retain(id: PackageId) {
    if (!this.available(id)) throw new Error('speech_model_not_installed');
    this.users.set(id, (this.users.get(id) ?? 0) + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.users.set(id, this.users.get(id)! - 1);
    };
  }

  async change(id: DownloadablePackage, action: SpeechModelAction, unload?: () => void) {
    if (!Object.prototype.hasOwnProperty.call(this.specs, id) || isBundled(id)) throw new Error('invalid_speech_model');
    const pending = this.jobs.get(id);
    if (action === 'cancel') {
      if (pending?.action === 'install') {
        pending.controller.abort();
        await pending.done.catch(() => {});
      }
      return;
    }
    if (action !== 'install' && action !== 'remove') throw new Error('invalid_speech_model_action');
    if (pending) {
      if (pending.action === action) return pending.done;
      throw new Error('speech_model_busy');
    }
    if (action === 'remove' && this.users.get(id)) throw new Error('speech_model_in_use');
    const job: Job = { action, controller: new AbortController(), received: 0, done: Promise.resolve() };
    this.jobs.set(id, job);
    job.done = Promise.resolve().then(async () => {
      if (action === 'install') return this.install(id, job);
      unload?.();
      await fs.rm(this.directory(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    }).finally(() => { this.jobs.delete(id); });
    return job.done;
  }

  close() {
    for (const job of this.jobs.values()) job.controller.abort();
  }

  private async download(url: string, destination: string, bytes: number, sha256: string, signal: AbortSignal, job: Job) {
    const response = await this.fetchFile(url, { signal });
    if (!response.ok || !response.body) throw new Error('Model download failed (HTTP ' + response.status + ')');
    const hash = createHash('sha256');
    let received = 0;
    const counter = new Transform({ transform(chunk: Buffer, _encoding, done) {
      received += chunk.length;
      if (received > bytes) return done(new Error('Invalid model size'));
      job.received += chunk.length;
      hash.update(chunk);
      done(null, chunk);
    } });
    await pipeline(response.body as unknown as AsyncIterable<Uint8Array>, counter, createWriteStream(destination), { signal });
    if (received !== bytes || hash.digest('hex') !== sha256) throw new Error('Model checksum mismatch');
  }

  private async install(id: DownloadablePackage, job: Job) {
    if (this.installed(id)) return;
    const spec = this.specs[id];
    const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(60 * 60_000)]);
    await fs.mkdir(this.root, { recursive: true });
    const staging = await fs.mkdtemp(join(this.root, '.install-' + id + '-'));
    try {
      const names = Object.keys(spec.files);
      if (spec.sha256 !== undefined) {
        const downloaded = join(staging, spec.archive ? 'weights.tar' : names[0]);
        await this.download(spec.url, downloaded, spec.bytes, spec.sha256, signal, job);
        if (spec.archive) {
          await promisify(execFile)(process.platform === 'win32' ? 'tar.exe' : 'tar',
            ['-xf', downloaded, '-C', staging, ...names], { signal, windowsHide: true });
          await fs.unlink(downloaded);
        }
      } else {
        if (spec.runtime) {
          const archive = join(staging, 'runtime.zip');
          await this.download(spec.runtime.url, archive, spec.runtime.bytes, spec.runtime.sha256, signal, job);
          await promisify(execFile)('tar.exe', ['-xf', archive, '-C', staging], { signal, windowsHide: true });
          await fs.unlink(archive);
        }
        for (const name of names) {
          const remote = spec.folders ? name.replace(/^[^/]+/, folder => spec.folders![folder]) : name;
          const dest = join(staging, name);
          await fs.mkdir(dirname(dest), { recursive: true });
          await this.download(new URL(remote, spec.url).href, dest, spec.files[name], spec.fileHashes[name], signal, job);
        }
      }
      if (!this.installed(id, staging)) throw new Error('Incomplete model package');
      if (this.installed(id)) return;
      const destination = this.directory(id);
      await fs.rm(destination, { recursive: true, force: true });
      signal.throwIfAborted();
      await fs.rename(staging, destination);
    } catch (error) {
      if (job.controller.signal.aborted) throw new Error('speech_download_cancelled');
      throw error;
    } finally { await fs.rm(staging, { recursive: true, force: true, maxRetries: 3 }); }
  }
}
