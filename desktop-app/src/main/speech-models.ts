import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createWriteStream, promises as fs, statSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { promisify } from 'node:util';
import manifest from './speech-model-manifest.json';

export type SpeechModelId = keyof typeof manifest;
export type OptionalSpeechModel = Exclude<SpeechModelId, 'gigaam'>;
export type SpeechModelAction = 'install' | 'remove' | 'cancel';
export type SpeechModelStatus = { installed: boolean; bundled: boolean; downloading: boolean; received: number; total: number; runtimeAvailable?: boolean };
export type SpeechModelStatuses = Record<SpeechModelId, SpeechModelStatus>;
type Download = (url: string, init: { signal: AbortSignal }) => Promise<Response>;
type FilePackage = { directory: string; url: string; bytes: number; sha256: string; archive?: string; files: Record<string, number> };
type Job = { action: 'install' | 'remove'; controller: AbortController; received: number; done: Promise<void> };

export class SpeechModels {
  private readonly jobs = new Map<OptionalSpeechModel, Job>();
  private readonly users = new Map<SpeechModelId, number>();
  constructor(private readonly root: string, private readonly bundledModels: string, private readonly fetchFile: Download,
    private readonly specs: Record<SpeechModelId, FilePackage> = manifest) {}

  directory(id: SpeechModelId) {
    return join(id === 'gigaam' ? this.bundledModels : this.root, this.specs[id].directory);
  }

  private installed(id: SpeechModelId) {
    const dir = this.directory(id);
    return Object.entries(this.specs[id].files).every(([name, size]) =>
      statSync(join(dir, name), { throwIfNoEntry: false })?.size === size);
  }

  status(): SpeechModelStatuses {
    const status = (id: SpeechModelId) => {
      const job = id === 'gigaam' ? undefined : this.jobs.get(id);
      return { installed: this.installed(id), bundled: id === 'gigaam', downloading: job?.action === 'install',
        received: job?.received ?? 0, total: this.specs[id].bytes };
    };
    return { gigaam: status('gigaam'), local: status('local'), 'gigaam-multi': status('gigaam-multi') };
  }

  available(id: SpeechModelId) {
    return (id === 'gigaam' || this.jobs.get(id)?.action !== 'remove') && this.installed(id);
  }

  // Hold model files through streaming, full-recording retries and CLI fallback.
  retain(id: SpeechModelId) {
    if (!this.available(id)) throw new Error('speech_model_not_installed');
    this.users.set(id, (this.users.get(id) ?? 0) + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.users.set(id, this.users.get(id)! - 1);
    };
  }

  async change(id: OptionalSpeechModel, action: SpeechModelAction, unload?: () => void) {
    if (id !== 'local' && id !== 'gigaam-multi') throw new Error('invalid_speech_model');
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

  private async install(id: OptionalSpeechModel, job: Job) {
    if (this.installed(id)) return;
    const spec = this.specs[id];
    const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(60 * 60_000)]);
    await fs.mkdir(this.root, { recursive: true });
    const staging = await fs.mkdtemp(join(this.root, '.install-' + id + '-'));
    try {
      const response = await this.fetchFile(spec.url, { signal });
      if (!response.ok || !response.body) throw new Error('Model download failed (HTTP ' + response.status + ')');
      const hash = createHash('sha256');
      const counter = new Transform({ transform(chunk: Buffer, _encoding, done) {
        job.received += chunk.length;
        if (job.received > spec.bytes) return done(new Error('Invalid model size'));
        hash.update(chunk);
        done(null, chunk);
      } });
      const names = Object.keys(spec.files);
      const downloaded = join(staging, spec.archive ? 'weights.tar' : names[0]);
      await pipeline(response.body as unknown as AsyncIterable<Uint8Array>, counter, createWriteStream(downloaded), { signal });
      if (job.received !== spec.bytes || hash.digest('hex') !== spec.sha256) throw new Error('Model checksum mismatch');
      if (spec.archive) {
        await promisify(execFile)(process.platform === 'win32' ? 'tar.exe' : 'tar',
          ['-xf', downloaded, '-C', staging, ...names], { signal, windowsHide: true });
        await fs.unlink(downloaded);
      }
      for (const name of names) {
        if ((await fs.stat(join(staging, name))).size !== spec.files[name]) throw new Error('Incomplete model package');
      }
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
