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
  request(op: 'start' | 'push' | 'finish', bytes?: Buffer, language?: string) {
    return new Promise<string>((resolve, reject) => {
      if (this.dead || this.pending) throw new Error('GigaAM worker unavailable');
      this.pending = { resolve, reject };
      this.child.postMessage({ op, bytes, language });
    });
  }
  stop() { this.disconnect(); this.child.kill(); }
}

export class GigaDictationPool {
  private idle?: GigaWorker;
  private timer?: NodeJS.Timeout;
  private workers = new Set<GigaWorker>();
  constructor(private directory: string, private multilingual = false) {}
  close() {
    clearTimeout(this.timer);
    for (const worker of this.workers) worker.stop();
    this.workers.clear(); this.idle = undefined;
  }
  start(ffmpeg: string, language = 'auto') {
    clearTimeout(this.timer);
    const worker = this.idle && !this.idle.dead ? this.idle : new GigaWorker(this.directory, this.multilingual);
    if (this.idle?.dead) this.workers.delete(this.idle);
    this.idle = undefined;
    this.workers.add(worker);
    const decoder = decodeDictation(ffmpeg);
    const closed = new Promise<boolean>(resolve => {
      decoder.once('error', () => resolve(false));
      decoder.once('close', code => resolve(code === 0));
    });
    decoder.stdin.on('error', () => {}); // write callbacks also receive pipe errors
    let partial = '', released = false;
    const discard = () => { this.workers.delete(worker); worker.stop(); };
    const cancel = () => {
      if (released) return;
      released = true;
      decoder.kill(); discard();
    };
    const run = (async () => {
      await worker.request('start', undefined, language);
      for await (const chunk of decoder.stdout) partial = await worker.request('push', chunk as Buffer);
      if (!await closed) throw new Error('Audio decoding failed');
      return worker.request('finish');
    })();
    void run.catch(cancel);
    return {
      async write(data: ArrayBuffer) {
        if (released) throw new Error('dictation_closed');
        await new Promise<void>((resolve, reject) => decoder.stdin.write(Buffer.from(data), err => err ? reject(err) : resolve()));
        return partial;
      },
      finish: async () => {
        decoder.stdin.end();
        const text = await run;
        if (!released) {
          released = true;
          if (this.idle) discard();
          else {
            this.idle = worker;
            this.timer = setTimeout(() => { this.idle = undefined; discard(); }, 90_000);
          }
        }
        return text;
      },
      cancel,
    };
  }
}
