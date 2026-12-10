import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { LocalSpeech, type SpeechRequest } from './local-speech';

type Language = 'en' | 'ru';
type Passage = [Language, string, string];

function* passages(text: string, language: Language, body: string): Generator<Passage> {
  const digits = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
  let buffer = '';
  for (const [token] of text.matchAll(/[А-Яа-яЁё\p{M}]+|[a-zA-Z]+(?:['’][a-zA-Z]+)*|\d+|[^А-Яа-яЁё\p{M}a-zA-Z\d]+/gu)) {
    const next = /[а-яё]/i.test(token) ? 'ru' : /[a-z]/i.test(token) ? 'en' : language;
    let word = next === 'ru' && /^\d+$/.test(token) ? Array.from(token, d => digits[Number(d)]).join(' ') : token;
    if (buffer && (next !== language || buffer.length + word.length > 420)) {
      yield [language, body, buffer];
      buffer = '';
    }
    language = next;
    while (word.length > 420) {
      yield [language, body, word.slice(0, 420)];
      word = word.slice(420);
    }
    buffer += word;
  }
  if (buffer.trim()) yield [language, body, buffer];
}

function voiceParts(voice: string): [Language, string] {
  if (!/^(ru|en)-(male|female)$/.test(voice)) throw Error('chimera_invalid_request');
  return voice.split('-') as [Language, string];
}

// One pull permits one PCM block. A paused or slow player cannot accumulate native output.
export class ChimeraSpeech extends LocalSpeech {
  private child?: ChildProcessWithoutNullStreams;
  private pending?: { resolve: (bytes: Buffer) => void; reject: (error: Error) => void };
  private incoming = Buffer.alloc(0);
  private timeout?: ReturnType<typeof setTimeout>;
  constructor(private readonly executable: string) { super(); }

  get processId() { return this.child?.pid; }

  protected async prepare(voice: string) {
    const [language, body] = voiceParts(voice);
    // Empty text acknowledges the native stream and preloads its English dictionary when selected.
    await this.read(this.process(), [language, body, '']);
  }

  protected shutdown() {
    const child = this.child;
    this.child = undefined;
    child?.kill();
    clearTimeout(this.timeout);
    this.incoming = Buffer.alloc(0);
    this.pending?.reject(new Error('chimera_interrupted'));
    this.pending = undefined;
    this.processChanged();
  }

  private process() {
    if (this.child) return this.child;
    const child = spawn(this.executable, ['stream'], { windowsHide: true, stdio: 'pipe' });
    this.child = child;
    this.processChanged();
    let detail = '';
    child.stderr.setEncoding('utf8').on('data', data => { detail = (detail + data).slice(-600); });
    const fail = (error: Error) => {
      if (this.child !== child) return;
      this.pending?.reject(error);
      this.pending = undefined;
      this.shutdown();
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.once('exit', () => fail(new Error(detail.trim() || 'chimera_closed')));
    child.once('spawn', () => { if (this.child === child) this.processChanged(); });
    child.stdout.on('data', (data: Buffer) => {
      if (this.child !== child) return;
      this.incoming = Buffer.concat([this.incoming, data]);
      if (this.incoming.length < 4) return;
      const length = this.incoming.readUInt32LE(0);
      if (!this.pending || length > 8192 || length % 2 || this.incoming.length > length + 4)
        return fail(new Error('chimera_invalid_frame'));
      if (this.incoming.length !== length + 4) return;
      clearTimeout(this.timeout);
      this.pending.resolve(this.incoming.subarray(4));
      this.pending = undefined;
      this.incoming = Buffer.alloc(0);
    });
    return child;
  }

  private read(child: ChildProcessWithoutNullStreams, part?: Passage): Promise<Buffer> {
    if (this.child !== child) return Promise.reject(Error('chimera_closed'));
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      this.timeout = setTimeout(() => {
        reject(Error('chimera_frame_timeout'));
        this.shutdown();
      }, 60_000);
      child.stdin.write((part ? JSON.stringify(part) : '') + '\n');
    });
  }

  protected async *generate({ voice, text }: SpeechRequest) {
    const [language, body] = voiceParts(voice);
    let child: ChildProcessWithoutNullStreams | undefined;
    for (const part of passages(text, language, body)) {
      child ??= this.process();
      let bytes = await this.read(child, part);
      while (bytes.length) {
        yield { bytes, sampleRate: 48000 };
        bytes = await this.read(child);
      }
    }
  }
}
