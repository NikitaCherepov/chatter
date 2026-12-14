import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { bytesPerSecond, decodeDictation, encodeDictationWav, frameBytes, SpeechActivity } from './streaming-dictation';
import type { IncomingVoicePreference } from './incoming-voice';
import type { AudioFileOptions, AudioFilePart } from './voice-transcription-contract';

const windowBytes = 12 * bytesPerSecond;
const ms = (bytes: number) => Math.round(bytes * 1000 / bytesPerSecond);

// Prefer the first settled pause. For continuous speech use the quietest frame
// near the end of the window, without dropping or repeating samples at the join.
function clipBounds(pcm: Buffer, final: boolean) {
  const activity = new SpeechActivity();
  let quiet = Infinity, split = pcm.length;
  for (let offset = 0; offset < pcm.length; offset += frameBytes) {
    activity.scan(pcm, Math.min(offset + frameBytes, pcm.length));
    if (activity.cut > activity.lastSound && (activity.lastSound - activity.firstSound >= bytesPerSecond
      || offset - activity.lastSound >= bytesPerSecond)) {
      return { activity, consumed: activity.cut };
    }
    if (!final && offset >= windowBytes * 0.75) {
      let energy = 0;
      for (let i = offset; i < offset + frameBytes; i += 2) energy += Math.abs(pcm.readInt16LE(i));
      if (energy <= quiet) { quiet = energy; split = offset; }
    }
  }
  return { activity, consumed: split };
}

type Recognize = (pcm: Buffer, preference: IncomingVoicePreference, signal: AbortSignal) => Promise<string>;
type Start = AudioFileOptions & { path: string };

export async function* audioFileParts(ffmpeg: string, start: Start, recognize: Recognize, signal: AbortSignal): AsyncGenerator<AudioFilePart> {
  if (!/\.(mp3|wav|ogg|flac)$/i.test(start.path) || !(await stat(start.path)).isFile()) throw Error('audio_file_invalid');
  signal.throwIfAborted();
  const decoder = decodeDictation(ffmpeg);
  const stop = () => decoder.kill();
  signal.addEventListener('abort', stop, { once: true });
  const done = new Promise<boolean>(resolve => {
    decoder.once('error', () => resolve(false));
    decoder.once('close', code => resolve(code === 0));
  });
  const input = pipeline(createReadStream(start.path), decoder.stdin, { signal }).then(() => true, () => false);
  let pcm: Buffer = Buffer.alloc(0), cursor = 0;
  const next = async (final: boolean) => {
    signal.throwIfAborted();
    const { activity, consumed } = clipBounds(pcm.subarray(0, windowBytes), final);
    const from = Math.max(0, activity.firstSound - 6 * frameBytes);
    const to = Math.min(consumed, activity.lastSound + 6 * frameBytes);
    const part: AudioFilePart = { start: ms(cursor + from), end: ms(cursor + to), processed: ms(cursor + consumed) };
    if (activity.firstSound >= 0 && activity.firstSound < consumed) {
      const clip = pcm.subarray(from, to);
      if (start.engine === 'server') part.wav = encodeDictationWav(clip);
      else part.text = await recognize(clip, { engine: start.engine, language: start.language }, signal);
    }
    cursor += consumed;
    pcm = pcm.subarray(consumed);
    return part;
  };
  try {
    // Pull just one result at a time. Backpressure keeps even multi-hour files off the JS heap.
    for await (const chunk of decoder.stdout) {
      pcm = Buffer.concat([pcm, chunk]);
      while (pcm.length >= windowBytes) yield await next(false);
    }
    if (!await done || !await input || (!cursor && !pcm.length) || pcm.length % 2) throw Error('audio_file_invalid');
    while (pcm.length) yield await next(true);
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}

export function audioFileHandler(trust: (event: Electron.IpcMainInvokeEvent) => void, ffmpeg: () => string, recognize: Recognize) {
  const jobs = new Map<number, { id: string; parts: AsyncGenerator<AudioFilePart>; close: () => void }>();
  return async (event: Electron.IpcMainInvokeEvent, id: string, start?: Start | 'cancel') => {
    trust(event);
    const owner = event.sender;
    let job = jobs.get(owner.id);
    if (start === 'cancel') {
      if (job?.id === id) job.close();
      return null;
    }
    if (start) {
      job?.close();
      const controller = new AbortController();
      const parts = audioFileParts(ffmpeg(), start, recognize, controller.signal);
      const close = () => {
        if (jobs.get(owner.id)?.parts !== parts) return;
        jobs.delete(owner.id);
        owner.removeListener('destroyed', close);
        owner.removeListener('did-start-navigation', navigate);
        controller.abort();
        void parts.return(undefined);
      };
      const navigate = (_: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) close(); };
      owner.once('destroyed', close);
      owner.on('did-start-navigation', navigate);
      job = { id, parts, close };
      jobs.set(owner.id, job);
    }
    if (!job || job.id !== id) throw Error('audio_file_closed');
    try {
      const part = await job.parts.next();
      if (!part.done) return part.value;
      job.close();
      return null;
    } catch (error) {
      job.close();
      throw error;
    }
  };
}
