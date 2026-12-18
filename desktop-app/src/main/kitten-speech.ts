import { join } from 'node:path';
import { utilityProcess } from 'electron';
import type { KittenModelId } from './kitten-voices';
import { LocalSpeech, type PcmBlock, type SpeechRequest } from './local-speech';

class KittenWorker {
  private child;
  private pending?: { resolve: (block: PcmBlock | null) => void; reject: (error: Error) => void };
  private timeout?: ReturnType<typeof setTimeout>;
  dead = false;

  constructor(directory: string, model: KittenModelId, changed: () => void) {
    this.child = utilityProcess.fork(join(__dirname, 'kitten-worker.js'), [directory, model], { serviceName: 'Chatter KittenTTS' });
    this.child.on('message', ({ block, error }: { block: PcmBlock | null; error?: string }) => {
      clearTimeout(this.timeout);
      const request = this.pending;
      this.pending = undefined;
      if (error) request?.reject(Error(error));
      else request?.resolve(block);
    });
    this.child.once('spawn', changed);
    this.child.once('exit', () => { this.disconnect(); changed(); });
  }

  get processId() { return this.dead ? undefined : this.child.pid; }

  private disconnect(error = Error('kitten_process_stopped')) {
    this.dead = true;
    clearTimeout(this.timeout);
    this.pending?.reject(error);
    this.pending = undefined;
  }

  request(start?: SpeechRequest) {
    return new Promise<PcmBlock | null>((resolve, reject) => {
      if (this.dead || this.pending) throw Error('kitten_process_unavailable');
      this.pending = { resolve, reject };
      this.timeout = setTimeout(() => this.stop(Error('kitten_phrase_timeout')), 60_000);
      try { this.child.postMessage({ start }); }
      catch (error) { this.stop(error instanceof Error ? error : Error(String(error))); }
    });
  }

  stop(error?: Error) { this.disconnect(error); this.child.kill(); }
}

export class KittenSpeech extends LocalSpeech {
  private worker?: KittenWorker;

  constructor(private readonly directory: string, private readonly retain: () => () => void,
    private readonly model: KittenModelId = 'kitten') { super(); }

  get processId() { return this.worker?.processId; }

  protected async prepare(voice: string) {
    const text = voice.startsWith('ru:') ? 'Да.' : 'Hi.';
    for await (const _block of this.generate({ voice, text })) { /* Warm inference without publishing audio. */ }
  }

  protected async *generate(start: SpeechRequest): AsyncGenerator<PcmBlock> {
    const release = this.retain();
    try {
      if (!this.worker || this.worker.dead) {
        this.worker = new KittenWorker(this.directory, this.model, () => this.processChanged());
        this.processChanged();
      }
      const worker = this.worker;
      let block = await worker.request(start);
      while (block) {
        yield block;
        block = await worker.request();
      }
    } finally { release(); }
  }

  protected shutdown() {
    this.worker?.stop();
    this.worker = undefined;
    this.processChanged();
  }
}
