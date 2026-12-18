import type { MessageAudio } from '../types.js';
import type { TtsAudioSource } from './audio-storage.js';
import { withoutVoiceCues } from './voice-cues.js';
import { pcmWaveHeader, TtsPcmSpool } from './tts-pcm-spool.js';

type SpeechRequest = { provider: string; voiceId: string; language: string; text: string; speechText?: string; instructions?: string; parallelPhrases?: boolean };
export type TtsMessageSnapshot = { version: string; content?: string; audio?: MessageAudio };
type LiveTtsProvider = {
  phrase: (text: string, signal: AbortSignal) => AsyncIterable<Uint8Array>;
  close: () => void;
};
export type TtsProvider = {
  available: () => boolean;
  /** All chunks are raw mono, signed 16-bit little-endian PCM at this rate. */
  sampleRate: number;
  stream: (request: SpeechRequest, signal: AbortSignal) => AsyncIterable<Uint8Array>;
  streamParallelMessage?: (request: SpeechRequest, signal: AbortSignal) => AsyncIterable<Uint8Array>;
  /** Optional synthesis context shared between phrases in a live reply. */
  createLive?: (request: Omit<SpeechRequest, 'text'>) => LiveTtsProvider;
};
type StreamFrame =
  | { type: 'audio'; data: string; sample_rate: number }
  | { type: 'done'; audio?: MessageAudio }
  | { type: 'error'; error: string };
type TtsStreamOptions = {
  providers: Pick<ReadonlyMap<string, TtsProvider>, 'get'>;
  readMessage: (userId: number, messageId: number) => TtsMessageSnapshot;
  saveMessage: (userId: number, messageId: number, version: string, audio: Omit<MessageAudio, 'url'>, wave: TtsAudioSource) => Promise<MessageAudio>;
  onError?: (error: unknown) => void;
};

const maxText = 20_000;
const maxParts = 128;
const frameBytes = 32768;
const maxSpoolBytes = 64 * 1024 * 1024;
const maxDiskBytes = 384 * 1024 * 1024;
const maxLiveBytes = 32 * 1024 * 1024;
const maxCachedBytes = 64 * 1024 * 1024;
const lifetimeMs = 15 * 60_000;
const receiptLifetimeMs = 60_000;
const maxReceipts = 256;
const liveIdFormat = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim();

export class TtsStreamError extends Error {
  constructor(readonly status: number, code: string) { super(code); }
}

function validatedText(value: unknown, limit: number, code: string): string {
  if (typeof value !== 'string' || value.length > limit || !value.trim()) throw new TtsStreamError(400, code);
  return value.trim();
}

function validMessageId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new TtsStreamError(400, 'invalid_message_id');
  return value;
}

function validPart(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < maxParts;
}

function validLiveId(value: unknown): string {
  if (typeof value !== 'string' || !liveIdFormat.test(value)) throw new TtsStreamError(400, 'invalid_tts_live_id');
  return value.toLowerCase();
}

export function pcmWave(chunks: readonly Buffer[], sampleRate: number): Buffer {
  const bytes = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const header = pcmWaveHeader(bytes, sampleRate);
  return Buffer.concat([header, ...chunks], bytes + 44);
}

class AudioJob {
  readonly chunks: Buffer[] = [];
  readonly completed: Promise<MessageAudio | undefined>;
  private terminal?: Extract<StreamFrame, { type: 'done' | 'error' }>;
  private updated!: Promise<void>;
  private notify!: () => void;
  private readers = 0;
  private spool?: TtsPcmSpool;
  private releaseSpool?: (reserved: number) => void;
  reserved = 0;
  bytes = 0;

  constructor(readonly sampleRate: number, execute: (job: AudioJob) => Promise<MessageAudio | undefined>) {
    this.waitForUpdate();
    this.completed = Promise.resolve().then(() => execute(this));
    void this.completed.then(audio => {
      this.terminal = { type: 'done', ...(audio ? { audio } : {}) };
      this.notify();
      this.disposeSpool();
    }, error => {
      this.terminal = { type: 'error', error: error instanceof TtsStreamError ? error.message : 'tts_generation_error' };
      this.notify();
      this.disposeSpool();
    });
  }

  private waitForUpdate() {
    this.updated = new Promise(resolve => { this.notify = resolve; });
  }

  async spoolToDisk(release: (reserved: number) => void) {
    this.spool = await TtsPcmSpool.create();
    this.releaseSpool = release;
  }

  async push(chunk: Buffer) {
    if (this.spool) await this.spool.append(chunk, this.bytes);
    else {
      for (let offset = 0; offset < chunk.length; offset += frameBytes) {
        this.chunks.push(chunk.subarray(offset, Math.min(chunk.length, offset + frameBytes)));
      }
    }
    this.bytes += chunk.length;
    this.notify();
    this.waitForUpdate();
  }

  async waveFile() {
    await this.spool!.writeHeader(this.bytes, this.sampleRate);
    return { path: this.spool!.path };
  }

  private disposeSpool() {
    if (!this.terminal || this.readers || !this.spool) return;
    const spool = this.spool;
    this.spool = undefined;
    void spool.close().finally(() => this.releaseSpool?.(this.reserved)).catch(() => {});
  }

  frames(signal?: AbortSignal) {
    this.readers++;
    return this.readFrames(signal);
  }

  private releaseReader() {
    this.readers--;
    this.disposeSpool();
  }

  private async *readFrames(signal?: AbortSignal): AsyncGenerator<StreamFrame> {
    let index = 0;
    let offset = 0;
    let finished = false;
    let abort!: () => void;
    const wake = new Promise<void>(resolve => { abort = resolve; });
    signal?.addEventListener('abort', abort, { once: true });
    try {
      while (!signal?.aborted) {
        while (!signal?.aborted && offset < this.bytes) {
          const bytes = this.spool
            ? await this.spool.read(Math.min(frameBytes, this.bytes - offset), offset)
            : this.chunks[index++];
          offset += bytes.length;
          if (!signal?.aborted) yield { type: 'audio', data: bytes.toString('base64'), sample_rate: this.sampleRate };
        }
        if (this.terminal && !signal?.aborted) {
          finished = true;
          this.releaseReader();
          yield this.terminal;
          return;
        }
        if (!signal?.aborted) await Promise.race([this.updated, wake]);
      }
    } finally {
      signal?.removeEventListener('abort', abort);
      if (!finished) this.releaseReader();
    }
  }
}

type LiveSession = {
  userId: number;
  request: Omit<SpeechRequest, 'text'>;
  parts: Map<number, { text: string; job: AudioJob }>;
  failedParts: Map<number, string>;
  chars: number;
  bytes: number;
  active: number;
  timer?: ReturnType<typeof setTimeout>;
  queue: Array<Promise<unknown> | undefined>;
  providerLive?: LiveTtsProvider;
  sealed?: boolean;
  finish?: { key: string; result: Promise<MessageAudio> };
};
type LiveReceipt = { key: string; audio: MessageAudio; timer: ReturnType<typeof setTimeout> };

export class TtsStreams {
  private readonly fixed = new Map<string, { key: string; job: AudioJob }>();
  private readonly binding = new Set<string>();
  private readonly live = new Map<string, LiveSession>();
  private readonly receipts = new Map<string, LiveReceipt>();
  private readonly userJobs = new Map<number, number>();
  private activeJobs = 0;
  private diskBytes = 0;
  private cachedBytes = 0;

  constructor(private readonly options: TtsStreamOptions) {}

  private startJob(userId: number, provider: TtsProvider, request: SpeechRequest,
    finish?: (job: AudioJob) => Promise<MessageAudio>, session?: LiveSession, listener?: AbortSignal,
    recoverPhrase = false): AudioJob {
    const userCount = this.userJobs.get(userId) ?? 0;
    if (userCount >= 4 || this.activeJobs >= 24) throw new TtsStreamError(429, 'tts_busy');
    this.activeJobs++;
    this.userJobs.set(userId, userCount + 1);
    if (session) session.active++;
    const previous = session?.queue[0];
    return new AudioJob(provider.sampleRate, async job => {
      try {
        await previous?.catch(() => {});
        if (session?.sealed) throw new TtsStreamError(409, 'tts_live_finalized');
        const timeout = AbortSignal.timeout(600_000);
        const signal = listener ? AbortSignal.any([timeout, listener]) : timeout;
        signal.throwIfAborted();
        if (!session) await job.spoolToDisk(reserved => { this.diskBytes -= reserved; });
        if (session && !recoverPhrase) session.providerLive ??= provider.createLive?.(session.request);
        const liveProvider = recoverPhrase ? undefined : session?.providerLive;
        const synthesize = !session && request.parallelPhrases && provider.streamParallelMessage || provider.stream;
        const stream = liveProvider?.phrase(request.text, signal) ?? synthesize(request, signal);
        let carry: Buffer | undefined;
        for await (const received of stream) {
          if (session?.sealed) throw new TtsStreamError(409, 'tts_live_finalized');
          const bytes = carry ? Buffer.concat([carry, received]) : Buffer.from(received);
          const even = bytes.length - (bytes.length % 2);
          carry = even === bytes.length ? undefined : bytes.subarray(even);
          if (!even) continue;
          if (session) {
            if (session.bytes + even > maxLiveBytes || this.cachedBytes + even > maxCachedBytes) {
              throw new TtsStreamError(413, 'tts_audio_too_large');
            }
            session.bytes += even;
            this.cachedBytes += even;
          } else {
            if (job.reserved + even > maxSpoolBytes || this.diskBytes + even > maxDiskBytes) {
              throw new TtsStreamError(413, 'tts_audio_too_large');
            }
            job.reserved += even;
            this.diskBytes += even;
          }
          await job.push(bytes.subarray(0, even));
        }
        if (!job.bytes || carry) throw new TtsStreamError(502, 'tts_invalid_audio');
        return await finish?.(job);
      } catch (error) {
        this.options.onError?.(error);
        if (session) {
          this.closeLiveProvider(session);
          if (!session.sealed) {
            session.bytes -= job.bytes;
            this.cachedBytes -= job.bytes;
          }
        }
        throw error;
      } finally {
        this.activeJobs--;
        const remaining = this.userJobs.get(userId)! - 1;
        if (remaining) this.userJobs.set(userId, remaining);
        else this.userJobs.delete(userId);
        if (session) session.active--;
      }
    });
  }

  private keepLive(key: string, session: LiveSession) {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      if (session.active || session.finish) this.keepLive(key, session);
      else this.releaseLive(key, session);
    }, lifetimeMs);
    session.timer.unref();
  }

  private closeLiveProvider(session: LiveSession) {
    const provider = session.providerLive;
    session.providerLive = undefined;
    provider?.close();
  }

  private releaseLive(key: string, session: LiveSession) {
    session.sealed = true;
    clearTimeout(session.timer);
    this.live.delete(key);
    this.cachedBytes -= session.bytes;
    session.parts.clear();
    this.closeLiveProvider(session);
  }

  private rememberFinish(id: string, key: string, audio: MessageAudio) {
    if (this.receipts.size >= maxReceipts) {
      const oldest = this.receipts.keys().next().value as string;
      clearTimeout(this.receipts.get(oldest)?.timer);
      this.receipts.delete(oldest);
    }
    const timer = setTimeout(() => this.receipts.delete(id), receiptLifetimeMs);
    timer.unref();
    this.receipts.set(id, { key, audio, timer });
  }

  private getLive(userId: number, key: string, request: SpeechRequest, parallel = false): LiveSession {
    const existing = this.live.get(key);
    if (existing) {
      if (existing.request.provider !== request.provider || existing.request.language !== request.language ||
          existing.request.voiceId !== request.voiceId) throw new TtsStreamError(409, 'tts_live_voice_changed');
      return existing;
    }
    if (this.live.size >= 128 || [...this.live.values()].filter(session => session.userId === userId).length >= 4) {
      throw new TtsStreamError(429, 'tts_live_limit');
    }
    const { provider, voiceId, language } = request;
    const session: LiveSession = { userId, request: { provider, voiceId, language }, parts: new Map(), failedParts: new Map(),
      queue: parallel ? [undefined, undefined] : [undefined], chars: 0, bytes: 0, active: 0 };
    this.live.set(key, session);
    this.keepLive(key, session);
    return session;
  }

  private startLive(userId: number, rawId: unknown, index: unknown, provider: TtsProvider, request: SpeechRequest, recoverPhrase: boolean): AudioJob {
    const key = `${userId}:${validLiveId(rawId)}`;
    if (!validPart(index)) throw new TtsStreamError(400, 'invalid_tts_part');
    if (this.receipts.has(key)) throw new TtsStreamError(409, 'tts_live_finalized');
    const session = this.getLive(userId, key, request, request.parallelPhrases);
    const old = session.parts.get(index);
    if (old) {
      if (normalize(old.text) !== normalize(request.text)) throw new TtsStreamError(409, 'tts_part_text_changed');
      this.keepLive(key, session);
      return old.job;
    }
    if (session.finish) throw new TtsStreamError(409, 'tts_live_finalized');
    const failedText = session.failedParts.get(index);
    if (failedText !== undefined && failedText !== request.text) throw new TtsStreamError(409, 'tts_part_text_changed');
    // A following phrase may already be queued when its predecessor needs recovery.
    if (!(recoverPhrase && failedText !== undefined) && [...session.parts.keys()].some(part => part > index)) {
      throw new TtsStreamError(409, 'tts_part_out_of_order');
    }
    if (failedText === undefined && session.chars + request.text.length > maxText) throw new TtsStreamError(413, 'text_too_long');
    let job: AudioJob;
    try { job = this.startJob(userId, provider, request, undefined, session, undefined, recoverPhrase); }
    catch (error) {
      if (!session.parts.size) this.releaseLive(key, session);
      throw error;
    }
    session.queue.shift();
    session.queue.push(job.completed);
    session.parts.set(index, { text: request.text, job });
    session.failedParts.delete(index);
    if (failedText === undefined) session.chars += request.text.length;
    this.keepLive(key, session);
    void job.completed.catch(() => {
      session.parts.delete(index);
      session.failedParts.set(index, request.text);
    });
    return job;
  }

  open(userId: number, input: unknown, signal?: AbortSignal): AsyncIterable<StreamFrame> {
    const params = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const providerId = typeof params.provider === 'string' ? params.provider : '';
    const provider = this.options.providers.get(providerId);
    if (!provider) throw new TtsStreamError(400, 'invalid_tts_provider');
    const request: SpeechRequest = {
      provider: providerId,
      parallelPhrases: params.parallel_phrases === true && !!provider.streamParallelMessage,
      voiceId: validatedText(params.voice_id, 160, 'invalid_voice_id'),
      language: validatedText(params.language ?? 'ru', 35, 'invalid_tts_language'),
      text: validatedText(params.text, maxText, 'invalid_tts_text'),
    };
    if (params.regenerate !== undefined && typeof params.regenerate !== 'boolean') throw new TtsStreamError(400, 'invalid_tts_regenerate');
    if (params.live_id !== undefined) {
      if (params.message_id !== undefined || params.regenerate === true) throw new TtsStreamError(400, 'invalid_tts_live_request');
      if (!provider.available()) throw new TtsStreamError(503, 'tts_not_configured');
      // Preserve clean words for replays, retries, and validation of the saved audio.
      // Ignore a stale annotation if the client edited or normalized the words.
      if (typeof params.speech_text === 'string' && params.speech_text.length <= maxText &&
          withoutVoiceCues(params.speech_text).trim() === request.text) {
        request.speechText = params.speech_text;
      }
      return this.startLive(userId, params.live_id, params.part, provider, request, params.recover_phrase === true).frames(signal);
    }
    if (params.part !== undefined) throw new TtsStreamError(400, 'invalid_tts_part');
    if (params.message_id === undefined) {
      if (!provider.available()) throw new TtsStreamError(503, 'tts_not_configured');
      return this.startJob(userId, provider, request, undefined, undefined, signal).frames(signal);
    }
    const messageId = validMessageId(params.message_id);
    const { version, content, audio } = this.options.readMessage(userId, messageId);
    if (params.message_content !== undefined && params.message_content !== content) throw new TtsStreamError(409, 'tts_message_changed');
    if (!params.regenerate && audio?.tts_type === providerId && audio.voice_id === request.voiceId &&
        (!audio.language || audio.language === request.language) && normalize(audio.source_text ?? '') === normalize(request.text)) {
      return (async function* (): AsyncGenerator<StreamFrame> { yield { type: 'done', audio }; })();
    }
    const entryId = `${userId}:${messageId}`;
    if (this.binding.has(entryId)) throw new TtsStreamError(409, 'tts_message_busy');
    const key = JSON.stringify([version, providerId, request.voiceId, request.language, normalize(request.text)]);
    const old = this.fixed.get(entryId);
    if (old) {
      if (old.key !== key) throw new TtsStreamError(409, 'tts_message_busy');
      return old.job.frames(signal);
    }
    if (!provider.available()) throw new TtsStreamError(503, 'tts_not_configured');
    const job = this.startJob(userId, provider, request, async generated =>
      this.options.saveMessage(userId, messageId, version, this.audioDetails(request), await generated.waveFile()));
    this.fixed.set(entryId, { key, job });
    const clear = () => { this.fixed.delete(entryId); };
    void job.completed.then(clear, clear);
    return job.frames(signal);
  }

  private audioDetails(request: SpeechRequest): Omit<MessageAudio, 'url'> {
    return { tts_type: request.provider, voice_id: request.voiceId, language: request.language, source_text: request.text };
  }

  async finish(userId: number, input: unknown): Promise<MessageAudio> {
    const params = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const id = `${userId}:${validLiveId(params.live_id)}`;
    const messageId = validMessageId(params.message_id);
    const text = validatedText(params.text, maxText, 'invalid_tts_text');
    const indices = params.parts;
    if (!Array.isArray(indices) || !indices.length || indices.length > maxParts ||
      !indices.every((part, index) => validPart(part) && (index === 0 || part > indices[index - 1]))) {
      throw new TtsStreamError(400, 'invalid_tts_parts');
    }
    const session = this.live.get(id);
    const receipt = this.receipts.get(id);
    if (!session && !receipt) throw new TtsStreamError(404, 'tts_live_not_found');
    const { version, content } = this.options.readMessage(userId, messageId);
    if (params.message_content !== undefined && params.message_content !== content) throw new TtsStreamError(409, 'tts_message_changed');
    const key = JSON.stringify([messageId, version, normalize(text), indices]);
    if (receipt) {
      if (receipt.key !== key) throw new TtsStreamError(409, 'tts_live_finalized');
      return receipt.audio;
    }
    const parts = indices.map(index => {
      const part = session.parts.get(index);
      if (!part) throw new TtsStreamError(409, 'tts_part_missing');
      return part;
    });
    const spokenText = (value: string) => normalize(value).replace(/([。！？]["»”’」』）]*)\s+/gu, '$1');
    if (spokenText(parts.map(part => part.text).join(' ')) !== spokenText(text)) {
      throw new TtsStreamError(409, 'tts_live_text_mismatch');
    }
    if (session.finish) {
      if (session.finish.key !== key) throw new TtsStreamError(409, 'tts_live_finalized');
      return session.finish.result;
    }
    const entryId = `${userId}:${messageId}`;
    if (this.fixed.has(entryId) || this.binding.has(entryId)) throw new TtsStreamError(409, 'tts_message_busy');
    this.binding.add(entryId);
    const result = Promise.all(parts.map(part => part.job.completed)).then(() => {
      const wave = pcmWave(parts.flatMap(part => part.job.chunks), parts[0].job.sampleRate);
      return this.options.saveMessage(userId, messageId, version, this.audioDetails({ ...session.request, text }), wave);
    });
    session.finish = { key, result };
    this.keepLive(id, session);
    try {
      const audio = await result;
      this.rememberFinish(id, key, audio);
      this.releaseLive(id, session);
      return audio;
    }
    catch (error) {
      session.finish = undefined;
      this.closeLiveProvider(session);
      throw error;
    } finally {
      this.binding.delete(entryId);
    }
  }
}
