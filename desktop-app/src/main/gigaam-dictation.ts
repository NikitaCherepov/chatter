import { utilityProcess } from 'electron';
import { join } from 'node:path';
import { decodeDictation } from './streaming-dictation';

class GigaWorker {
  private child;
  private pending?: { resolve: (text: string) => void; reject: (error: Error) => void };
  dead = false;
  constructor(directory: string, multilingual: boolean) {
    const args = multilingual ? [directory, 'multilingual'] : [directory];
    this.child = utilityProcess.fork(join(__dirname, 'gigaam-worker.js'), args, { serviceName: 'Chatter GigaAM' });
    this.child.on('message', (message: { text: string; error?: string }) => {
      const job = this.pending;
      this.pending = undefined;
      if (message.error) job?.reject(new Error(message.error));
      else job?.resolve(message.text);
    });
    this.child.once('exit', () => this.disconnect());
  }
  private disconnect() {
    this.dead = true;
    this.pending?.reject(new Error('GigaAM process stopped'));
    this.pending = undefined;
  }
  request(op: 'warm' | 'start' | 'push' | 'finish', bytes?: Buffer, language?: string) {
    return new Promise<string>((resolve, reject) => {
      if (this.dead || this.pending) throw new Error('GigaAM worker unavailable');
      this.pending = { resolve, reject };
      this.child.postMessage({ op, bytes, language });
    });
  }
  stop() { this.disconnect(); this.child.kill(); }
}

export class GigaDictationPool {
  private idle?: { worker: GigaWorker; ready: Promise<unknown> };
  private timer?: NodeJS.Timeout;
  private workers = new Set<GigaWorker>();
  private pinned = false;
  private retireAfterRecording = false;

  constructor(private directory: string, private multilingual = false) {}

  private discard(worker: GigaWorker) {
    this.workers.delete(worker);
    worker.stop();
  }

  private clearIdle() {
    clearTimeout(this.timer);
    const idle = this.idle;
    this.idle = undefined;
    if (idle) this.discard(idle.worker);
  }

  private scheduleIdle() {
    clearTimeout(this.timer);
    if (!this.pinned && this.idle) this.timer = setTimeout(() => this.clearIdle(), 90_000);
  }

  async warm(persistent: boolean) {
    this.pinned ||= persistent;
    this.retireAfterRecording = false;
    if (this.idle?.worker.dead) this.clearIdle();
    if (!this.idle && !this.workers.size) {
      const worker = new GigaWorker(this.directory, this.multilingual);
      this.workers.add(worker);
      const ready = worker.request('warm');
      this.idle = { worker, ready };
      void ready.catch(() => { if (this.idle?.worker === worker) this.clearIdle(); });
    }
    await this.idle?.ready;
    this.scheduleIdle();
  }

  releaseWarm() {
    this.pinned = false;
    this.retireAfterRecording = true;
    this.clearIdle();
  }

  close() {
    this.releaseWarm();
    for (const worker of this.workers) this.discard(worker);
  }

  private takeWorker() {
    clearTimeout(this.timer);
    if (this.idle?.worker.dead) this.clearIdle();
    const warmed = this.idle;
    const worker = warmed?.worker ?? new GigaWorker(this.directory, this.multilingual);
    this.idle = undefined;
    this.workers.add(worker);
    return { worker, ready: warmed?.ready };
  }

  private recycle(worker: GigaWorker) {
    if (this.idle || this.retireAfterRecording || worker.dead) this.discard(worker);
    else {
      this.idle = { worker, ready: Promise.resolve() };
      this.scheduleIdle();
    }
  }

  // The file reader already decoded this clip. Send it after model startup,
  // avoiding a second decoder for every sentence.
  async transcribePcm(pcm: Buffer, language: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const { worker, ready } = this.takeWorker();
    const cancel = () => this.discard(worker);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await ready;
      await worker.request('start', undefined, language);
      const text = await worker.request('finish', pcm);
      this.recycle(worker);
      return text;
    } catch (error) {
      if (!worker.dead) this.discard(worker);
      throw error;
    } finally { signal.removeEventListener('abort', cancel); }
  }

  start(ffmpeg: string, language = 'auto', maxPcmBytes = Infinity) {
    const { worker, ready } = this.takeWorker();
    let decoder: ReturnType<typeof decodeDictation>;
    try { decoder = decodeDictation(ffmpeg); }
    catch (error) { this.discard(worker); throw error; }
    const closed = new Promise<boolean>(resolve => {
      decoder.once('error', () => resolve(false));
      decoder.once('close', code => resolve(code === 0));
    });
    decoder.stdin.on('error', () => {}); // write callbacks also receive pipe errors
    let partial = '', released = false;
    const cancel = () => {
      if (released) return;
      released = true;
      decoder.kill(); this.discard(worker);
    };
    const run = (async () => {
      await ready;
      await worker.request('start', undefined, language);
      let pcmBytes = 0;
      for await (const chunk of decoder.stdout) {
        pcmBytes += chunk.length;
        if (pcmBytes > maxPcmBytes) throw Error('voice_desktop_audio_too_long');
        partial = await worker.request('push', chunk as Buffer);
      }
      if (!await closed) throw new Error('Audio decoding failed');
      return worker.request('finish');
    })();
    void run.catch(cancel);
    return {
      async write(data: ArrayBuffer | Buffer) {
        if (released) throw new Error('dictation_closed');
        await new Promise<void>((resolve, reject) => decoder.stdin.write(Buffer.isBuffer(data) ? data : Buffer.from(data), err => err ? reject(err) : resolve()));
        return partial;
      },
      finish: async () => {
        decoder.stdin.end();
        const text = await run;
        if (!released) {
          released = true;
          this.recycle(worker);
        }
        return text;
      },
      cancel,
    };
  }
}
