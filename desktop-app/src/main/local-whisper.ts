import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtempSync, writeFileSync, rmSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { availableParallelism, EOL, tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebContents } from 'electron';

async function localPort(): Promise<number> {
  const socket = createServer();
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const { port } = socket.address() as { port: number };
      socket.close(error => error ? reject(error) : resolve(port));
    });
  });
}

type Worker = { controller: AbortController; child?: ChildProcess; ready: Promise<string> };

export class LocalWhisper {
  private worker?: Worker;
  private owners = new Map<WebContents, () => void>();
  private active = 0;
  private idle?: ReturnType<typeof setTimeout>;
  private pinned = false;
  private retireAfterRecording = false;

  constructor(private readonly executable: string, private readonly model: string, private readonly idleMs = 90_000) {}

  setRecording(owner: WebContents, recording: boolean) {
    if (!recording) {
      this.owners.get(owner)?.();
      this.scheduleIdle();
      return;
    }
    if (this.owners.has(owner)) return;
    const release = () => this.setRecording(owner, false);
    const navigate = (_event: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) release(); };
    owner.once('destroyed', release);
    owner.on('did-start-navigation', navigate);
    this.owners.set(owner, () => {
      owner.removeListener('destroyed', release);
      owner.removeListener('did-start-navigation', navigate);
      this.owners.delete(owner);
    });
    void this.ensureReady().catch(error => console.warn('[whisper] prewarm:', error.message));
  }

  async warm(persistent: boolean) {
    this.pinned ||= persistent;
    this.retireAfterRecording = false;
    try { await this.ensureReady(); }
    finally { this.scheduleIdle(); }
  }

  releaseWarm() {
    this.pinned = false;
    this.retireAfterRecording = true;
    this.scheduleIdle();
  }

  private scheduleIdle() {
    clearTimeout(this.idle);
    if (!this.worker || this.active || this.owners.size) return;
    if (this.retireAfterRecording) this.stopWorker();
    else if (!this.pinned) this.idle = setTimeout(() => this.stopWorker(), this.idleMs);
  }

  private stopWorker() {
    clearTimeout(this.idle);
    const worker = this.worker;
    this.worker = undefined;
    worker?.controller.abort();
    worker?.child?.kill();
  }

  close() {
    this.pinned = false;
    this.retireAfterRecording = false;
    for (const detach of this.owners.values()) detach();
    this.stopWorker();
  }

  private ensureReady() {
    clearTimeout(this.idle);
    if (this.worker) return this.worker.ready;
    const controller = new AbortController();
    const worker: Worker = { controller, ready: this.start(controller) };
    this.worker = worker;
    void worker.ready.catch(() => { if (this.worker === worker) this.stopWorker(); });
    return worker.ready;
  }

  private async start(controller: AbortController) {
    const port = await localPort();
    const { signal } = controller;
    signal.throwIfAborted();
    const origin = 'http://127.0.0.1:' + port;
    const route = '/' + randomUUID();
    const directory = mkdtempSync(join(tmpdir(), 'chatter-whisper-'));
    const proof = randomUUID();
    const probe = 'ready-' + randomUUID() + '.txt';
    try {
      // Check the identity of the listener before sending it microphone audio.
      writeFileSync(join(directory, probe), proof);
      const parallelism = availableParallelism();
      const threads = Math.min(parallelism, 8, Math.max(4, Math.floor(parallelism / 2)));
      const child = spawn(this.executable, ['-m', this.model, '-t', String(threads), '--host', '127.0.0.1', '--port', String(port),
        '--request-path', route, '--public', directory, '--beam-size', '5', '--best-of', '5'], {
        cwd: dirname(this.executable), windowsHide: true, stdio: 'ignore',
      });
      this.worker!.child = child;
      const exited = () => { if (this.worker?.controller === controller) this.stopWorker(); };
      child.once('error', exited);
      child.once('exit', exited);
      const until = Date.now() + 60_000;
      while (Date.now() < until) {
        signal.throwIfAborted();
        const response = await fetch(origin + '/' + probe, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]), redirect: 'error',
        }).catch(() => undefined);
        if (response?.ok && await response.text() === proof) return origin + route + '/inference';
        await delay(80, undefined, { signal });
      }
      throw new Error('whisper_start_timeout');
    } finally {
      rmSync(join(directory, probe), { force: true });
      rmdirSync(directory);
    }
  }

  async transcribe(wav: Uint8Array, language: string, signal?: AbortSignal) {
    return (await this.request(wav, language, signal)).text;
  }

  segment(wav: Uint8Array, language: string, signal: AbortSignal, settled: boolean) {
    return this.request(wav, language, signal, settled);
  }

  private async request(wav: Uint8Array, language: string, previewSignal?: AbortSignal, settled = true) {
    this.active++;
    try {
      const ready = this.ensureReady();
      const lifetime = this.worker!.controller.signal;
      const signal = previewSignal ? AbortSignal.any([lifetime, previewSignal]) : lifetime;
      const url = await ready;
      signal.throwIfAborted();
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(wav)]), 'recording.wav');
      form.append('language', language);
      const timed = Boolean(previewSignal && !settled && wav.byteLength >= 44 + 8 * 32_000);
      form.append('token_timestamps', timed ? 'true' : 'false');
      form.append('split_on_word', timed ? 'true' : 'false');
      form.append('max_len', timed ? '48' : '0');
      form.append('no_language_probabilities', 'true');
      form.append('response_format', timed ? 'verbose_json' : 'json');
      // Whisper encodes 50 frames per second. Leave two seconds of padding for a live excerpt.
      const previewFrames = Math.ceil((wav.byteLength - 44) / 640) + 100;
      form.append('temperature_inc', previewSignal ? '0' : '0.2');
      const provisional = !settled && !timed;
      const frames = Math.max(384, Math.ceil(previewFrames / 64) * 64);
      form.append('audio_ctx', provisional ? String(frames) : '0');
      form.append('beam_size', provisional ? '1' : '5');
      form.append('best_of', provisional ? '1' : '5');
      const response = await fetch(url, { method: 'POST', body: form, signal, redirect: 'error' });
      if (!response.ok) throw new Error('whisper_http_' + response.status);
      const result = await response.json() as { text?: string; segments?: Array<{ end: number; text: string }> };
      if (typeof result.text !== 'string') throw new Error('whisper_invalid_result');
      return { text: result.text.trim().replace(/\r?\n/g, EOL),
        segments: (result.segments ?? []).filter(s => Number.isFinite(s.end) && typeof s.text === 'string') };
    } finally {
      this.active--;
      this.scheduleIdle();
    }
  }
}
