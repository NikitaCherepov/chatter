import type { WebContents } from 'electron';

export type SpeechRequest = { text: string; voice: string };
export type PcmBlock = { bytes: Uint8Array; sampleRate: number };

export abstract class LocalSpeech {
  private stream?: { owner: WebContents; id: string; blocks: AsyncGenerator<PcmBlock>; busy: boolean; detach(): void };
  private idle?: ReturnType<typeof setTimeout>;
  protected abstract generate(start: SpeechRequest): AsyncGenerator<PcmBlock>;
  protected abstract shutdown(): void;

  close() {
    clearTimeout(this.idle);
    const stream = this.stream;
    this.stream = undefined;
    stream?.detach();
    this.shutdown();
    void stream?.blocks.return(undefined).catch(() => {});
  }

  stop(owner: WebContents, id: string) {
    if (this.stream?.owner === owner && this.stream.id === id) this.close();
  }

  async pull(owner: WebContents, id: string, start?: SpeechRequest) {
    if (start) {
      if (typeof id !== 'string' || id.length > 64 || typeof start.text !== 'string' ||
          start.text.length > 200000 || typeof start.voice !== 'string') throw Error('speech_invalid_request');
      if (this.stream) this.close();
      clearTimeout(this.idle);
      const close = () => this.stop(owner, id);
      const navigate = (_event: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) close(); };
      owner.once('destroyed', close);
      owner.on('did-start-navigation', navigate);
      this.stream = { id, owner, blocks: this.generate(start), busy: false, detach() {
        owner.removeListener('destroyed', close);
        owner.removeListener('did-start-navigation', navigate);
      } };
    }
    const stream = this.stream;
    if (!stream || stream.owner !== owner || stream.id !== id || stream.busy) throw Error('speech_inactive');
    stream.busy = true;
    try {
      const result = await stream.blocks.next();
      if (stream !== this.stream) throw Error('speech_interrupted');
      if (!result.done) return result.value;
      stream.detach();
      this.stream = undefined;
      this.idle = setTimeout(() => this.close(), 90_000);
      return null;
    } catch (error) {
      if (this.stream === stream) this.close();
      throw error;
    } finally { stream.busy = false; }
  }
}
