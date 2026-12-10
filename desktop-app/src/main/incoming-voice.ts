import { decodeDictation, encodeDictationWav } from './streaming-dictation';
import type { SpeechModelId } from './speech-models';
import { GIGA_MULTILINGUAL_LANGUAGES } from './speech-model-languages';
import { MAX_INCOMING_VOICE_BASE64, MAX_INCOMING_VOICE_BYTES } from './voice-transcription-contract';
export const MAX_INCOMING_VOICE_PCM = MAX_INCOMING_VOICE_BYTES;
const MAX_INCOMING_VOICE_TEXT = 100_000;

export type IncomingVoicePreference = { engine: SpeechModelId; language: string };

type VoiceOptions = {
  busy: () => boolean;
  available: (engine: SpeechModelId) => boolean;
  transcribe: (audio: Buffer, preference: IncomingVoicePreference, signal: AbortSignal) => Promise<string | null>;
};

function decodeBase64(value: unknown): Buffer {
  if (typeof value !== 'string' || !value.length || value.length > MAX_INCOMING_VOICE_BASE64 || value.length % 4) {
    throw Error('voice_desktop_invalid_audio');
  }
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  if (/[^A-Za-z0-9+/]/u.test(value.slice(0, value.length - padding))) throw Error('voice_desktop_invalid_audio');
  const decoded = Buffer.from(value, 'base64');
  if (!decoded.length || decoded.length > MAX_INCOMING_VOICE_BYTES) throw Error('voice_desktop_invalid_audio');
  return decoded;
}

function readPreferences(value: unknown): IncomingVoicePreference[] {
  if (!Array.isArray(value) || !value.length || value.length > 3) throw Error('voice_desktop_invalid_preference');
  return value.map(entry => {
    if (!entry || typeof entry !== 'object') throw Error('voice_desktop_invalid_preference');
    const { engine, language } = entry;
    if (engine !== 'local' && engine !== 'gigaam' && engine !== 'gigaam-multi') throw Error('voice_desktop_invalid_preference');
    if (typeof language !== 'string' || !/^(?:auto|[a-z]{2,3})$/u.test(language)) throw Error('voice_desktop_invalid_preference');
    if (engine === 'gigaam-multi' && language !== 'auto' && !(GIGA_MULTILINGUAL_LANGUAGES as readonly string[]).includes(language))
      throw Error('voice_desktop_invalid_preference');
    return { engine, language: engine === 'gigaam' ? 'auto' : language };
  });
}

/** At most one background request may borrow the local speech engines. */
export class IncomingVoice {
  private active?: { owner: number; id: string; abort: AbortController };

  constructor(private readonly options: VoiceOptions) {}

  cancel(owner?: number, id?: string) {
    const task = this.active;
    if (task && (owner === undefined || task.owner === owner) && (id === undefined || task.id === id)) task.abort.abort();
  }

  async run(owner: number, id: unknown, audio: unknown, preferences: unknown) {
    if (typeof id !== 'string' || !id.length || id.length > 64) throw Error('voice_desktop_invalid_request');
    if (this.active || this.options.busy()) throw Error('voice_desktop_busy');
    const selected = readPreferences(preferences).find(option => this.options.available(option.engine));
    if (!selected) throw Error('voice_desktop_unavailable');
    const input = decodeBase64(audio);
    const abort = new AbortController();
    this.active = { owner, id, abort };
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)]);
    try {
      const text = await this.options.transcribe(input, selected, signal);
      signal.throwIfAborted();
      if (text === null) throw Error('voice_desktop_decode_failed');
      if (text.length > MAX_INCOMING_VOICE_TEXT) throw Error('voice_desktop_text_too_large');
      return { text: text.trim() };
    } catch (error) {
      if (abort.signal.aborted) throw Error('voice_desktop_cancelled');
      if (signal.aborted) throw Error('voice_desktop_timeout');
      if (error instanceof Error && /^voice_desktop_[a-z_]+$/u.test(error.message)) throw error;
      throw Error('voice_desktop_recognition_failed');
    } finally { this.active = undefined; }
  }
}

export async function decodeIncomingVoiceWav(ffmpeg: string, audio: Buffer, signal: AbortSignal) {
  signal.throwIfAborted();
  const decoder = decodeDictation(ffmpeg);
  const cancel = () => decoder.kill();
  signal.addEventListener('abort', cancel, { once: true });
  const closed = new Promise<boolean>(resolve => {
    decoder.once('error', () => resolve(false));
    decoder.once('close', code => resolve(code === 0));
  });
  decoder.stdin.on('error', () => {});
  decoder.stdin.end(audio);
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of decoder.stdout) {
      size += chunk.length;
      if (size > MAX_INCOMING_VOICE_PCM) throw Error('voice_desktop_audio_too_long');
      chunks.push(chunk);
    }
    signal.throwIfAborted();
    if (!(await closed) || !size || size % 2) throw Error('voice_desktop_decode_failed');
    return encodeDictationWav(Buffer.concat(chunks, size));
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}
