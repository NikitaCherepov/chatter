import { parentPort, Worker, workerData } from 'node:worker_threads';
import { LocalAppearanceStore } from './local-appearance';

type Request = { seq: number; action: 'draft-status' | 'draft-time'; id: string };
type Reply = { seq: number; value: boolean | number } | { seq: number; error: string };

// Project validation and hashing are synchronous. One reader per open workspace
// keeps that work off Electron's event loop without spinning up a thread per card.
if (parentPort) {
  const port = parentPort;
  const store = new LocalAppearanceStore(workerData.directory, undefined, true);
  port.on('message', ({ seq, action, id }: Request) => {
    try {
      const value = action === 'draft-time' ? store.draftTime(id) : store.libraryState(id).editedDraft;
      port.postMessage({ seq, value });
    } catch (error) {
      port.postMessage({ seq, error: (error as Error).message });
    }
  });
}

export class AppearanceDraftReader {
  private worker?: Worker;
  private idle?: NodeJS.Timeout;
  private seq = 0;
  private pending = new Map<number, { resolve(value: number | boolean): void; reject(error: Error): void }>();

  constructor(private readonly directory: string) {}

  private start() {
    const worker = new Worker(__filename, { workerData: { directory: this.directory } });
    worker.on('message', (reply: Reply) => {
      const request = this.pending.get(reply.seq);
      if (!request) return;
      this.pending.delete(reply.seq);
      if ('error' in reply) request.reject(new Error(reply.error));
      else request.resolve(reply.value);
      if (!this.pending.size) this.idle = setTimeout(() => this.close(), 30_000);
    });
    worker.on('error', error => { if (this.worker === worker) this.close(error instanceof Error ? error : undefined); });
    worker.on('exit', () => { if (this.worker === worker) this.close(); });
    return worker;
  }

  async read(action: Request['action'], id: string) {
    if (typeof id !== 'string') throw Error('appearance_invalid');
    clearTimeout(this.idle);
    const worker = this.worker ??= this.start();
    const seq = ++this.seq;
    return new Promise<number | boolean>((resolve, reject) => {
      this.pending.set(seq, { resolve, reject });
      worker.postMessage({ seq, action, id });
    });
  }

  close(error = new Error('appearance_reader_closed')) {
    clearTimeout(this.idle);
    void this.worker?.terminate();
    this.worker = undefined;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
}
