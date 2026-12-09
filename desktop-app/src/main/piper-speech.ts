/// <reference lib="es2022.intl" />
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, type Socket } from 'node:net';
import { dirname } from 'node:path';
import { LocalSpeech, type PcmBlock, type SpeechRequest } from './local-speech';

function* phrases(text: string) {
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

// Piper writes one canonical mono PCM16 WAV per JSON request. A private pipe
// gives each phrase an explicit end and preserves binary data on Windows.
function unpack(wav: Buffer): PcmBlock {
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' ||
      wav.toString('ascii', 8, 16) !== 'WAVEfmt ' || wav.readUInt32LE(16) !== 16 ||
      wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16 ||
      wav.toString('ascii', 36, 40) !== 'data' || wav.readUInt32LE(40) !== wav.length - 44 ||
      wav.length % 2 !== 0) throw Error('piper_invalid_audio');
  const sampleRate = wav.readUInt32LE(24);
  if (sampleRate < 8000 || sampleRate > 96000) throw Error('piper_invalid_sample_rate');
  return { bytes: wav.subarray(44), sampleRate };
}

export class PiperSpeech extends LocalSpeech {
  private worker?: { child: ChildProcessWithoutNullStreams; model: string };
  private cancelPhrase?: (error: Error) => void;

  constructor(private readonly executable: string, private readonly resolveModel: (voice: string) => string | null) { super(); }

  protected shutdown() {
    this.cancelPhrase?.(new Error('piper_interrupted'));
    const worker = this.worker;
    this.worker = undefined;
    worker?.child.kill();
  }

  private process(model: string) {
    if (this.worker?.model === model) return this.worker.child;
    this.shutdown();
    const child = spawn(this.executable, ['-m', model, '--json-input'], {
      cwd: dirname(this.executable), windowsHide: true, stdio: 'pipe',
    });
    this.worker = { model, child };
    child.stdout.resume(); // The CLI prints the output path after each phrase.
    let detail = '';
    child.stderr.setEncoding('utf8').on('data', data => { detail = (detail + data).slice(-600); });
    const fail = (error: Error) => {
      if (this.worker?.child !== child) return;
      this.cancelPhrase?.(error);
      this.close();
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.on('close', () => fail(new Error(detail.trim() || 'piper_closed')));
    return child;
  }

  private render(child: ChildProcessWithoutNullStreams, text: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const pipe = '\\\\.\\pipe\\chatter-piper-' + randomUUID();
      let socket: Socket | undefined;
      const server = createServer(connection => {
        if (socket) { connection.destroy(); return; }
        socket = connection;
        const chunks: Buffer[] = [];
        let length = 0;
        connection.on('data', (data: Buffer) => {
          length += data.length;
          if (length > 8 * 1024 * 1024) { fail(new Error('piper_phrase_too_large')); return; }
          chunks.push(data);
        });
        connection.on('error', fail);
        connection.on('end', () => {
          if (this.cancelPhrase !== fail) return;
          cleanup();
          resolve(Buffer.concat(chunks, length));
        });
      });
      const cleanup = () => {
        clearTimeout(timeout);
        this.cancelPhrase = undefined;
        server.close();
        socket?.destroy();
      };
      const fail = (error: Error) => { if (this.cancelPhrase === fail) { cleanup(); reject(error); } };
      const timeout = setTimeout(() => fail(new Error('piper_phrase_timeout')), 60_000);
      this.cancelPhrase = fail;
      server.once('error', fail);
      server.listen(pipe, () => {
        if (this.cancelPhrase === fail) child.stdin.write(JSON.stringify({ text, output_file: pipe }) + '\n');
      });
    });
  }

  protected async *generate({ voice, text }: SpeechRequest) {
    const model = this.resolveModel(voice);
    if (!model) throw Error('piper_voice_unavailable');
    const child = this.process(model);
    for (const phrase of phrases(text)) {
      const block = unpack(await this.render(child, phrase));
      if (block.bytes.length) yield block;
    }
  }
}
