import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { bytesPerSecond, decodeDictation, encodeDictationWav, frameBytes, SpeechActivity } from './streaming-dictation';
import type { IncomingVoicePreference } from './incoming-voice';
import type { AudioFileOptions, AudioFilePart, ExtractedAudio } from './voice-transcription-contract';
import type { TranscriptArchive } from './transcript-archive';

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
type Start = AudioFileOptions & { path: string; offsetMs?: number };

export async function* audioFileParts(ffmpeg: string, start: Start, recognize: Recognize, signal: AbortSignal): AsyncGenerator<AudioFilePart> {
  if (!/\.(mp3|wav|ogg|flac)$/i.test(start.path) || !(await stat(start.path)).isFile()) throw Error('audio_file_invalid');
  signal.throwIfAborted();
  const { offsetMs = 0, path } = start;
  if (!Number.isSafeInteger(offsetMs) || offsetMs < 0) throw Error('audio_file_invalid');
  const decoder = decodeDictation(ffmpeg, { path, offsetMs });
  const stop = () => decoder.kill();
  signal.addEventListener('abort', stop, { once: true });
  const done = new Promise<boolean>(resolve => {
    decoder.once('error', () => resolve(false));
    decoder.once('close', code => resolve(code === 0));
  });
  let pcm: Buffer = Buffer.alloc(0), cursor = offsetMs * (bytesPerSecond / 1000);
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
    if (!await done || (!cursor && !pcm.length) || pcm.length % 2) throw Error('audio_file_invalid');
    while (pcm.length) yield await next(true);
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}

export async function extractMp3(ffmpeg: string, source: string, output: string, signal: AbortSignal) {
  if (!/\.mp4$/i.test(source) || !(await stat(source)).isFile()) throw Error('audio_file_invalid');
  signal.throwIfAborted();
  // MP4 may have its index at the end. Use seekable files, and preserve leading silence for subtitles.
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n',
      '-protocol_whitelist', 'file', '-f', 'mov', '-i', source, '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-map_metadata', '-1', '-af', 'aresample=async=1:first_pts=0', '-ac', '2',
      '-c:a', 'libmp3lame', '-q:a', '2', output], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    const stop = () => child.kill();
    signal.addEventListener('abort', stop, { once: true });
    let errors = '';
    child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-2000); });
    child.once('error', reject);
    child.once('close', code => {
      signal.removeEventListener('abort', stop);
      if (code === 0) resolve();
      else reject(Error(/matches no streams|does not contain any stream/i.test(errors) ? 'video_no_audio' : 'video_conversion_failed'));
    });
  });
}

type Video = { video: string; scope: string };
type Input = Start | (AudioFileOptions & { audioUrl: string; offsetMs?: number });

export function audioFileHandler(trust: (event: Electron.IpcMainInvokeEvent) => void, ffmpeg: () => string, recognize: Recognize, archive: TranscriptArchive) {
  async function* processFile(start: Video | Input, signal: AbortSignal) {
    if ('video' in start) {
      yield await archive.prepareMp3(start.scope, start.video, output => extractMp3(ffmpeg(), start.video, output, signal), signal);
    } else {
      const path = 'audioUrl' in start ? await archive.audioPath(start.audioUrl) : start.path;
      yield* audioFileParts(ffmpeg(), { ...start, path }, recognize, signal);
    }
  }
  type Job = { id: string; parts: AsyncGenerator<AudioFilePart | ExtractedAudio>; close: () => void };
  const recognition = new Map<number, Job>();
  const videos = new Map<number, Job>();
  return async (event: Electron.IpcMainInvokeEvent, id: string, start?: Input | Video | 'cancel' | 'release') => {
    trust(event);
    const owner = event.sender;
    // Keep the extracted file alive across recognition retries, until the recording is closed.
    const jobs = start === 'release' || (start && typeof start === 'object' && 'video' in start) ? videos : recognition;
    let job = jobs.get(owner.id);
    if (start === 'cancel' || start === 'release') {
      if (job?.id === id) job.close();
      return null;
    }
    if (start) {
      job?.close();
      const controller = new AbortController();
      const parts = processFile(start, controller.signal);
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
      if (jobs.get(owner.id) !== job) return null; // Already stopped or replaced by the owner.
      job.close();
      throw error;
    }
  };
}
