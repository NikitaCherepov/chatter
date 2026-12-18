import { spawn } from 'node:child_process';
import type { LocalWhisper } from './local-whisper';

export function decodeDictation(ffmpeg: string, file?: { path: string; offsetMs: number }) {
  // Use seekable input for files, including the first pass, so MP3 padding is trimmed consistently.
  // Decode a short lead-in before the cut to recover compressed audio across frame boundaries.
  const seconds = (file?.offsetMs ?? 0) / 1000;
  const input = file
    ? ['-nostdin', '-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,flac,ogg',
       '-ss', String(Math.max(0, seconds - 2)), '-i', file.path, '-ss', String(Math.min(seconds, 2))]
    : ['-protocol_whitelist', 'pipe', '-i', 'pipe:0'];
  return spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-probesize', '4096',
    '-analyzeduration', '0', ...input, '-vn', '-ac', '1', '-ar', '16000',
    '-f', 's16le', '-flush_packets', '1', 'pipe:1'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] as const });
}

// Byte offsets in mono, 16-bit, 16 kHz PCM. Every cut and the last sample use this same clock.
export const bytesPerSecond = 32_000;
export const frameBytes = bytesPerSecond / 50;
const pauseFrames = 20; // 400 ms at 20 ms per frame
const speechRms = 75;
const maxWindow = 16 * bytesPerSecond;

export function encodeDictationWav(pcm: Buffer) {
  const b = Buffer.allocUnsafe(44 + pcm.length);
  b.write('RIFF'); b.writeUInt32LE(36 + pcm.length, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16_000, 24); b.writeUInt32LE(bytesPerSecond, 28); b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(pcm.length, 40);
  pcm.copy(b, 44);
  return b;
}

// Scan each complete frame as it arrives, even while Whisper is working on an earlier snapshot.
export class SpeechActivity {
  private scanned = 0;
  private quietFrames = 0;
  private voicedFrames = 0;
  private quietPeak = 0;
  pausePeak = 0;
  firstSound = -1;
  lastSound = 0;
  cut = 0;
  peak = 0;

  scan(pcm: Buffer, end: number) {
    for (let i = this.scanned; i < end; i += frameBytes) {
      const frameEnd = Math.min(i + frameBytes, end);
      let sum = 0, framePeak = 0;
      for (let j = i; j < frameEnd; j += 2) {
        const sample = pcm.readInt16LE(j);
        sum += sample * sample;
        framePeak = Math.max(framePeak, Math.abs(sample));
      }
      this.peak = Math.max(this.peak, framePeak);
      if (sum / ((frameEnd - i) / 2) > speechRms * speechRms) {
        if (this.firstSound < 0) this.firstSound = i;
        this.lastSound = frameEnd;
        this.voicedFrames++;
        this.quietFrames = 0;
        this.quietPeak = 0;
      } else {
        this.quietPeak = Math.max(this.quietPeak, framePeak);
        if (++this.quietFrames === pauseFrames && this.voicedFrames >= 5) {
          this.cut = i - Math.floor(pauseFrames / 2) * frameBytes;
          this.pausePeak = this.quietPeak;
        }
      }
    }
    this.scanned = end;
  }
}

export class StreamingDictation {
  private pcm: Buffer = Buffer.alloc(0);
  private activity = new SpeechActivity();
  private pauseNoiseLimit = 0;
  private committed = '';
  private partial = '';
  private lastAttemptBytes = 0;
  private running?: Promise<void>;
  private speculative?: AbortController;
  private ending = false;
  private failed = false;
  private readonly abort = new AbortController();
  private readonly decoder;
  private readonly decoded: Promise<boolean>;

  constructor(ffmpeg: string, private readonly whisper: Pick<LocalWhisper, 'segment'>, private readonly language: string) {
    this.decoder = decodeDictation(ffmpeg);
    this.decoded = new Promise(resolve => {
      this.decoder.once('error', () => { this.failed = true; resolve(false); });
      this.decoder.once('close', code => { if (code !== 0) this.failed = true; resolve(code === 0); });
    });
    this.decoder.stdin.on('error', () => { this.failed = true; });
    this.decoder.stdout.on('data', (part: Buffer) => {
      if (this.failed) return;
      this.pcm = Buffer.concat([this.pcm, part]);
      // A stalled backend should fall back to the intact recording, never drop queued speech.
      if (this.pcm.length > 60 * bytesPerSecond) { this.cancel(); return; }
      this.schedule();
    });
  }

  async write(data: ArrayBuffer) {
    if (this.failed || this.ending) throw new Error('dictation_closed');
    await new Promise<void>((resolve, reject) => this.decoder.stdin.write(Buffer.from(data),
      error => error ? reject(error) : resolve()));
    return this.partial;
  }

  private schedule() {
    if (this.ending || this.failed) return;
    const complete = Math.min(this.pcm.length - this.pcm.length % frameBytes, maxWindow);
    this.activity.scan(this.pcm, complete);
    if (this.running) {
      if (this.activity.cut) this.speculative?.abort();
      return;
    }
    if (!this.activity.cut && complete - this.lastAttemptBytes < 1.5 * bytesPerSecond) return;
    this.running = this.recognize(false).catch(() => { this.cancel(); }).finally(() => {
      this.running = undefined;
      this.schedule();
    });
  }

  private async recognize(final: boolean) {
    const alignment = final ? 2 : frameBytes;
    const clip = this.pcm.subarray(0, Math.min(this.pcm.length - this.pcm.length % alignment, maxWindow));
    this.activity.scan(this.pcm, clip.length);
    const { cut, lastSound, peak, pausePeak } = this.activity;
    const whole = final && clip.length === this.pcm.length;
    this.lastAttemptBytes = clip.length;
    if ((peak <= 16 || (!lastSound && peak <= this.pauseNoiseLimit)) && (whole || clip.length >= 2 * bytesPerSecond)) {
      // Retain a little pre-roll if the speaker resumes quietly after a settled phrase.
      const retain = !whole && this.pauseNoiseLimit ? pauseFrames * frameBytes : 0;
      this.pcm = this.pcm.subarray(clip.length - retain);
      this.activity = new SpeechActivity();
      this.lastAttemptBytes = 0;
      return;
    }
    if (!final && !cut && !lastSound && clip.length < maxWindow) return;
    const bytes = cut ? clip.subarray(0, cut + 4 * frameBytes) : clip;
    const preview = !cut && !whole && clip.length < 8 * bytesPerSecond ? new AbortController() : undefined;
    this.speculative = preview;
    let result;
    try {
      const signal = preview ? AbortSignal.any([preview.signal, this.abort.signal]) : this.abort.signal;
      result = await this.whisper.segment(encodeDictationWav(bytes), this.language, signal, Boolean(cut || whole));
    } catch (error) {
      if (preview?.signal.aborted) return;
      throw error;
    } finally {
      this.speculative = undefined;
    }
    this.abort.signal.throwIfAborted();
    if (preview?.signal.aborted) return;
    let consumed = 0, text = '';
    if (cut || whole) {
      if (lastSound && !result.text.trim()) throw new Error('dictation_empty_segment');
      consumed = cut || clip.length;
      text = result.text;
    } else if (clip.length >= 8 * bytesPerSecond) {
      // Preserve the last phrase as lookahead. Both sides of the splice refer to Whisper's audio time.
      for (const part of result.segments) {
        const end = Math.round(part.end * 16000) * 2;
        if (!part.text.trim() || end <= consumed || end > clip.length - bytesPerSecond) break;
        text += part.text;
        consumed = end;
      }
    }
    if (!consumed && clip.length === maxWindow) throw new Error('dictation_no_boundary');
    this.partial = result.text.trim();
    if (consumed) {
      this.committed = [this.committed, text.trim()].filter(Boolean).join(' ');
      this.pcm = this.pcm.subarray(consumed);
      this.activity = new SpeechActivity();
      this.pauseNoiseLimit = cut ? Math.min(speechRms, Math.max(16, Math.ceil(pausePeak * 1.25))) : 0;
      this.lastAttemptBytes = cut ? 0 : Math.max(0, clip.length - consumed);
    }
  }

  async finish() {
    this.ending = true;
    this.speculative?.abort();
    this.decoder.stdin.end();
    if (!await this.decoded || this.failed) return null;
    await this.running;
    if (this.failed) return null;
    if (this.pcm.length % 2) return null;
    while (this.pcm.length) await this.recognize(true);
    return this.committed;
  }

  cancel() {
    this.failed = true;
    this.abort.abort();
    this.decoder.kill();
    this.pcm = Buffer.alloc(0);
  }
}
