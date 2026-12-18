/// <reference lib="es2022.intl" />
import type { WebContents } from 'electron';

export type SpeechRequest = { text: string; voice: string };
export type PcmBlock = { bytes: Uint8Array; sampleRate: number };

export function* speechPhrases(text: string) {
  const segments = new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text);
  for (const { segment } of segments) {
    let rest = segment.trim();
    while (rest.length > 240) {
      const prefix = rest.slice(0, 240);
      const boundary = prefix.match(/[\s,;:][^\s,;:]*$/)?.index;
      let end = boundary !== undefined && boundary >= 80 ? boundary + 1 : 240;
      if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
      yield rest.slice(0, end);
      rest = rest.slice(end).trimStart();
    }
    if (rest) yield rest;
  }
}

export abstract class LocalSpeech {
  private stream?: { owner: WebContents; id: string; voice: string; blocks: AsyncGenerator<PcmBlock>; busy: boolean; detach(): void };
  private draining?: Promise<void>;
  private warming?: { voice: string; done: Promise<void> };
  private generation = 0;
  private reportedPid?: number;
  private warmedVoices = new Set<string>();
  onProcessChange?: () => void;

  abstract get processId(): number | undefined;
  protected abstract prepare(voice: string): Promise<void>;
  protected abstract generate(start: SpeechRequest): AsyncGenerator<PcmBlock>;
  protected abstract shutdown(): void;

  protected processChanged() {
    const pid = this.processId;
    if (pid === this.reportedPid) return;
    this.reportedPid = pid;
    this.warmedVoices.clear();
    this.onProcessChange?.();
  }

  warm(voice: string): Promise<void> {
    if (this.stream || this.warmedVoices.has(voice)) return Promise.resolve();
    const pending = this.warming;
    if (pending) {
      if (pending.voice === voice) return pending.done;
      const generation = this.generation;
      return pending.done.catch(() => {}).then(() => {
        if (generation === this.generation) return this.warm(voice);
      });
    }
    const done = Promise.resolve().then(async () => {
      await this.draining;
      if (this.warming?.done !== done) throw Error('speech_interrupted');
      await this.prepare(voice);
      if (this.warming?.done !== done) throw Error('speech_interrupted');
      if (this.processId !== undefined) this.warmedVoices.add(voice);
    }).catch(error => {
      if (this.warming?.done === done) this.shutdown();
      throw error;
    }).finally(() => {
      if (this.warming?.done === done) this.warming = undefined;
    });
    this.warming = { voice, done };
    return done;
  }

  close() {
    this.generation++;
    this.warming = undefined;
    this.draining = undefined;
    const stream = this.stream;
    this.stream = undefined;
    stream?.detach();
    this.shutdown();
    this.processChanged();
    void stream?.blocks.return(undefined).catch(() => {});
  }

  closeIfIdle() {
    if (!this.stream && !this.warming && !this.draining) this.close();
  }

  private interrupt() {
    const stream = this.stream;
    if (!stream) return;
    this.stream = undefined;
    stream.detach();
    // AsyncGenerator.return queues behind any in-flight next(). Its buffered
    // result belongs to the retired stream and cannot reach the replacement.
    const stopped = stream.blocks.return(undefined).catch(() => {});
    const draining = Promise.all([this.draining, stopped]).then(() => {});
    this.draining = draining;
    void draining.then(() => {
      if (this.draining === draining) this.draining = undefined;
    });
  }

  stop(owner: WebContents, id: string, unload = false) {
    if (this.stream?.owner !== owner || this.stream.id !== id) return;
    if (unload) this.close();
    else this.interrupt();
  }

  async pull(owner: WebContents, id: string, start?: SpeechRequest) {
    if (start) {
      if (typeof id !== 'string' || id.length > 64 || typeof start.text !== 'string' ||
          start.text.length > 200000 || typeof start.voice !== 'string') throw Error('speech_invalid_request');
      this.interrupt();
      const close = () => this.stop(owner, id, true);
      const navigate = (_event: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) close(); };
      owner.once('destroyed', close);
      owner.on('did-start-navigation', navigate);
      this.stream = { id, owner, voice: start.voice, blocks: this.generate(start), busy: false, detach() {
        owner.removeListener('destroyed', close);
        owner.removeListener('did-start-navigation', navigate);
      } };
    }
    const stream = this.stream;
    if (!stream || stream.owner !== owner || stream.id !== id || stream.busy) throw Error('speech_inactive');
    stream.busy = true;
    const generation = this.generation;
    try {
      if (this.draining || this.warming) {
        await Promise.all([this.draining, this.warming?.done.catch(() => {})]);
        if (stream !== this.stream) throw Error('speech_interrupted');
      }
      const result = await stream.blocks.next().catch(error => {
        const interrupted = stream !== this.stream;
        if (generation === this.generation) {
          if (interrupted) this.shutdown();
          else this.close();
        }
        if (interrupted) throw Error('speech_interrupted');
        throw error;
      });
      if (stream !== this.stream) throw Error('speech_interrupted');
      if (!result.done) {
        if (this.processId !== undefined) this.warmedVoices.add(stream.voice);
        return result.value;
      }
      stream.detach();
      this.stream = undefined;
      return null;
    } finally { stream.busy = false; }
  }
}
