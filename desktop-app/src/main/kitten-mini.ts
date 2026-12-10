import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { speechPhrases, type PcmBlock, type SpeechRequest } from './local-speech';
import { KITTEN_MODEL_VOICES, type KittenModelId } from './kitten-voices';

type KittenVoice = (typeof KITTEN_MODEL_VOICES)[KittenModelId][number];
type Language = KittenVoice['lang'];
type Phonemizer = 'v1' | 'v2';
type Vocabulary = Record<string, number>;
type Lexicon = Record<string, string>;
const sampleRate = 24_000;
const maxPhones = 350;
const styleSize = 256;
const modelFamilies = { kitten: 'mini', 'kitten-nano': 'nano', 'kitten-pico': 'pico' } as const;

// KittenML uses eSpeak with stress and punctuation for Russian.
// IPA multi-character phones are merged before removing eSpeak's phone separator.
const tiedPhones: Record<string, string> = {
  'aɪ': 'I', 'aʊ': 'W', 'dz': 'ʣ', 'dʒ': 'ʤ', 'eɪ': 'A', 'oʊ': 'O', 'əʊ': 'Q',
  'ss': 'S', 'ts': 'ʦ', 'tʃ': 'ʧ', 'ɔɪ': 'Y',
};
const englishPhones: Record<string, string> = {
  ...tiedPhones, e: 'A', r: 'ɹ', ɚ: 'əɹ', x: 'k', ç: 'k', ɐ: 'ə', ɬ: 'l', o: 'ɔ', ɾ: 'T', ʔ: 't',
  'ɜː': 'ɜɹ', 'ɪə': 'iə', 'ː': '',
};

async function espeak(text: string, language: Language) {
  const { phonemize } = await import('@pipedog/espeak-ng');
  return phonemize(text, language === 'en' ? 'en-us' : 'ru', {
    preservePunctuation: true, withStress: true, strip: true, languageSwitch: 'remove-flags',
    separator: { phone: '^' },
  });
}

export async function kittenPhonemes(text: string, language: Language, vocab: Vocabulary, lexicon?: Lexicon, version: Phonemizer = 'v2') {
  text = text.replace(/\s+/gu, ' ').trim();
  let phones: string;
  if (language === 'ru') {
    const escaped = text.replace(/[«»()]/g, mark => ({ '«': '“', '»': '”', '(': '«', ')': '»' })[mark]!);
    phones = (await espeak(escaped, language)).replace(/aɪ|aʊ|dz|dʒ|eɪ|oʊ|əʊ|ss|ts|tʃ|ɔɪ/g, phone => tiedPhones[phone])
      .replace(/[\^-]/g, '').replace(/«/g, '(').replace(/»/g, ')');
  } else {
    // Use the official CMU/Misaki phones. eSpeak handles words missing from this English lexicon.
    const fallback = new Map<string, string>();
    const words = text.match(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*|[\p{N}.,]+|[^\s]|\s+/gu) ?? [];
    const result = [];
    for (const word of words) {
      if (!/[\p{L}\p{N}]/u.test(word)) { result.push(word); continue; }
      const lower = word.toLowerCase().replace(/’/g, "'");
      const known = lexicon && Object.prototype.hasOwnProperty.call(lexicon, lower) ? lexicon[lower] : undefined;
      if (known) { result.push(known); continue; }
      let converted = fallback.get(lower);
      if (converted === undefined) {
        converted = (await espeak(word, language)).replace(/aɪ|aʊ|dz|dʒ|eɪ|oʊ|əʊ|ss|ts|tʃ|ɔɪ|ɜː|ɪə|[erɚxçɐɬoɾʔː]/g, phone => englishPhones[phone])
          .replace(/[\^\u0303]/g, '');
        fallback.set(lower, converted);
      }
      result.push(converted);
    }
    phones = result.join('');
  }
  phones = phones.replace(/[\u032a\u0329\u030d\u032f\u0005-\u0008{}\[\]¿¡]/g, '')
    .replace(/[ɭɫ]/g, 'l').replace(/ɵ/g, 'ø').replace(/ε/g, 'ɛ').replace(/\u202f/g, ' ');
  if (version === 'v2') {
    phones = phones.replace(/[«»‘’'~·#]/g, '').replace(/g/g, 'ɡ').replace(/[\u2009\t]/g, ' ');
  }
  return phones.split('').filter(phone => Object.prototype.hasOwnProperty.call(vocab, phone)).join('').trim();
}

function* wrap(phones: string) {
  while (phones.length > maxPhones) {
    const space = phones.lastIndexOf(' ', maxPhones - 1);
    const end = space > 0 ? space : maxPhones;
    yield phones.slice(0, end);
    phones = phones.slice(end).trimStart();
  }
  if (phones) yield phones;
}

async function* phonemeChunks(text: string, language: Language, vocab: Vocabulary, lexicon: Lexicon | undefined, version: Phonemizer) {
  for (const phrase of speechPhrases(text)) yield* wrap(await kittenPhonemes(phrase, language, vocab, lexicon, version));
}

function unpackVoice(data: Buffer, key: string) {
  const filename = key + '.npy';
  const entry = unzipSync(data, { filter: file => file.name === filename })[filename];
  if (!entry || Buffer.from(entry.subarray(0, 8)).toString('hex') !== '934e554d50590100') {
    throw Error('kitten_invalid_voice');
  }
  const view = Buffer.from(entry.buffer, entry.byteOffset, entry.byteLength);
  const offset = 10 + view.readUInt16LE(8);
  const header = view.toString('ascii', 10, offset);
  if (!header.includes("'descr': '<f4'") || !header.includes("'fortran_order': False") ||
      !header.includes("'shape': (510, 256)") || view.length !== offset + 510 * styleSize * 4) {
    throw Error('kitten_invalid_voice');
  }
  return new Float32Array(view.buffer.slice(view.byteOffset + offset, view.byteOffset + view.byteLength));
}

export class KittenModel {
  private sessions = new Map<string, Promise<InferenceSession>>();
  private vocab?: Promise<Vocabulary>;
  private lexicon?: Promise<Lexicon>;
  private voices = new Map<string, Float32Array>();

  constructor(private readonly directory: string, private readonly model: KittenModelId = 'kitten') {}

  async *synthesize({ text, voice }: SpeechRequest): AsyncGenerator<PcmBlock> {
    const selected = KITTEN_MODEL_VOICES[this.model].find(item => item.id === voice);
    if (!selected) throw Error('kitten_invalid_voice');
    const language = selected.lang;
    const vocab = await (this.vocab ??= this.json('vocab.json'));
    const lexicon = language === 'en' ? await (this.lexicon ??= this.json('g2p/cmu_misaki_us.json')) : undefined;
    let first = true;
    const version = this.model === 'kitten' ? 'v2' : 'v1';
    for await (const phones of phonemeChunks(text, language, vocab, lexicon, version)) {
      if (!/[\p{L}]/u.test(phones)) continue;
      const bytes = await this.generateChunk(phones, selected, vocab, first);
      yield { bytes, sampleRate };
      first = false;
    }
  }

  private async json<T>(name: string): Promise<T> {
    return JSON.parse(await readFile(join(this.directory, name), 'utf8')) as T;
  }

  private loadSession(language: Language) {
    const family = modelFamilies[this.model];
    const suffix = family === 'mini' ? '' : '_' + language;
    const file = 'kitten_tts_2_' + family + suffix + '.onnx';
    let session = this.sessions.get(file);
    if (!session) {
      session = InferenceSession.create(join(this.directory, file), {
        executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1,
        extra: { session: { intra_op: { allow_spinning: '0' } } },
      });
      this.sessions.set(file, session);
    }
    return session;
  }

  private async generateChunk(phones: string, voice: KittenVoice, vocab: Vocabulary, first: boolean) {
    const session = await this.loadSession(voice.lang);
    let pack = this.voices.get(voice.id);
    if (!pack) {
      pack = unpackVoice(await readFile(join(this.directory, 'voices_' + voice.lang + '.npz')), voice.id.slice(3));
      this.voices.set(voice.id, pack);
    }
    const tokens = [0, ...Array.from(phones, phone => vocab[phone]), 10, 0];
    const offset = styleSize * (tokens.length - 1);
    const result = await session.run({
      input_ids: new Tensor('int64', BigInt64Array.from(tokens, token => BigInt(token)), [1, tokens.length]),
      style: new Tensor('float32', pack.subarray(offset, offset + styleSize), [1, styleSize]),
      speed: new Tensor('float32', Float32Array.of(1), [1]),
    });
    const [waveform, durations] = session.outputNames.map(name => result[name].data);
    if (!(waveform instanceof Float32Array) || !(durations instanceof BigInt64Array) || !durations.length) {
      throw Error('kitten_invalid_audio');
    }
    const frames = Array.from(durations, Number).reduce((sum, duration) => sum + duration, 0);
    const samplesPerFrame = Math.max(1, Math.round(waveform.length / Math.max(frames, 1)));
    let lead = first ? 0 : Math.max(0, Number(durations[0]) - 1) * samplesPerFrame;
    let trail = Math.max(0, Number(durations[durations.length - 1]) - 1) * samplesPerFrame;
    if (lead + trail + samplesPerFrame >= waveform.length) { lead = 0; trail = 0; }
    const count = waveform.length - lead - trail;
    const gap = first ? 0 : Math.round(sampleRate * 0.15);
    const buffer = Buffer.alloc((gap + count) * 2);
    const fade = Math.min(120, Math.floor(count / 8));
    for (let i = 0; i < count; i++) {
      const gain = fade < 2 ? 1 : Math.min(1, i / (fade - 1), (count - 1 - i) / (fade - 1));
      const value = Math.max(-1, Math.min(1, waveform[lead + i])) * gain;
      buffer.writeInt16LE(Math.round(value * (value < 0 ? 32768 : 32767)), (gap + i) * 2);
    }
    return buffer;
  }
}
