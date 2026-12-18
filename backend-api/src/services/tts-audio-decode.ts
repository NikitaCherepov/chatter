import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const ttsPcmSampleRate = 24000;

export async function* decodeTtsAudio(input: Readable, inputArgs: string[], signal: AbortSignal, provider: string) {
  const decoder = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror', '-protocol_whitelist', 'pipe',
    ...inputArgs, '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', String(ttsPcmSampleRate), 'pipe:1',
  ], { signal, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const exited = new Promise<void>((resolve, reject) => {
    decoder.once('error', reject);
    decoder.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`${provider} audio decoding failed (FFmpeg exit code ${code})`));
    });
  });
  const transfer = pipeline(input, decoder.stdin, { signal });
  // Observe both outcomes immediately, even while the consumer is reading stdout.
  void exited.catch(() => {});
  void transfer.catch(() => {});
  try {
    yield* decoder.stdout as AsyncIterable<Buffer>;
    await exited;
    await transfer;
  } finally {
    decoder.kill();
    input.destroy();
    await Promise.allSettled([exited, transfer]);
  }
}
