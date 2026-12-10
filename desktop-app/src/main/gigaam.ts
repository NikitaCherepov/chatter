import * as ort from 'onnxruntime-node';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GIGA_MULTILINGUAL_LANGUAGES } from './speech-model-languages';

const bins = 161, bands = 64, windowSize = 320, hop = 160;
const languageTags: string[] = ['auto', ...GIGA_MULTILINGUAL_LANGUAGES];
const floats = (data: Float32Array, shape: number[]) => new ort.Tensor('float32', data, shape);
const integer = (n: number, shape = [1]) => new ort.Tensor('int64', BigInt64Array.of(BigInt(n)), shape);

// The training frontend uses a periodic Hann window and HTK mel triangles, without centering.
const real = new Float32Array(bins * windowSize);
const imag = new Float32Array(real.length);
const bank = new Float32Array(bands * bins);
for (let k = 0; k < bins; k++) {
  for (let n = 0; n < windowSize; n++) {
    const angle = 2 * Math.PI * n / windowSize;
    const gain = (1 - Math.cos(angle)) / (2 * 32768);
    real[k * windowSize + n] = Math.cos(k * angle) * gain;
    imag[k * windowSize + n] = Math.sin(k * angle) * gain;
  }
}
const edge = (i: number) => 700 * (Math.pow(1 + 8000 / 700, i / (bands + 1)) - 1);
for (let b = 0; b < bands; b++) {
  for (let k = 0; k < bins; k++) {
    const hz = k * 16000 / windowSize;
    bank[b * bins + k] = Math.max(0, Math.min((hz - edge(b)) / (edge(b + 1) - edge(b)),
      (edge(b + 2) - hz) / (edge(b + 2) - edge(b + 1))));
  }
}

function features(audio: Buffer, count: number, packet: number) {
  const pcm = new Int16Array((count - 1) * hop + windowSize);
  for (let i = 0; i < pcm.length; i++) pcm[i] = audio.readInt16LE(i * 2);
  const output = new Float32Array(bands * packet);
  const power = new Float32Array(bins);
  for (let frame = 0; frame < count; frame++) {
    for (let k = 0; k < bins; k++) {
      let x = 0, y = 0;
      const base = k * windowSize;
      for (let n = 0; n < windowSize; n++) {
        const sample = pcm[frame * hop + n];
        x += sample * real[base + n]; y += sample * imag[base + n];
      }
      power[k] = x * x + y * y;
    }
    for (let b = 0; b < bands; b++) {
      let sum = 0;
      for (let k = 0; k < bins; k++) sum += power[k] * bank[b * bins + k];
      output[b * packet + frame] = Math.log(Math.max(1e-9, sum));
    }
  }
  return floats(output, [1, bands, packet]);
}

type Session = ort.InferenceSession;
async function run(session: Session, inputs: ort.Tensor[]) {
  const feeds: Record<string, ort.Tensor> = {};
  session.inputNames.forEach((key, index) => { feeds[key] = inputs[index]; });
  const result = await session.run(feeds);
  return session.outputNames.map(key => result[key]);
}
function caches(session: Session, skip: number) {
  return session.inputMetadata.slice(skip).map(input => {
    if (!input.isTensor || input.shape.some(d => typeof d !== 'number')) throw new Error('Unsupported GigaAM cache shape');
    const shape = input.shape as number[];
    return floats(new Float32Array(shape.reduce((a, b) => a * b, 1)), shape);
  });
}

export async function loadGigaModel(directory: string, multilingual = false) {
  const options: ort.InferenceSession.SessionOptions = { executionProviders: ['cpu'], intraOpNumThreads: 2,
    interOpNumThreads: 1, extra: { session: { intra_op: { allow_spinning: '0' } } } };
  const load = (name: string) => ort.InferenceSession.create(join(directory, name + '.onnx'), options);
  const pieces = (await readFile(join(directory, 'pieces.txt'), 'utf8')).trimEnd().split(/\r?\n/);
  const blank = multilingual ? 4026 : 1024;
  if (pieces.length !== blank) throw new Error('Unsupported GigaAM vocabulary');
  const front = await load('frontend');
  const step = await load('step');
  const decoder = await load('decoder');
  const joint = await load('joint');
  const language = step.inputMetadata[5];
  if (multilingual && (!language?.isTensor || language.name !== 'language_vector' || language.shape[1] !== 32)) {
    throw new Error('Unsupported GigaAM language input');
  }
  return { front, step, decoder, joint, pieces, blank, multilingual };
}

type Model = Awaited<ReturnType<typeof loadGigaModel>>;
export class GigaRecognizer {
  private pcm: Buffer = Buffer.alloc(0);
  private front: ort.Tensor[];
  private state: ort.Tensor[];
  private position: ort.Tensor = integer(0);
  private valid: ort.Tensor = integer(0);
  private hidden: ort.Tensor = floats(new Float32Array(320), [1, 1, 320]);
  private cell: ort.Tensor = floats(new Float32Array(320), [1, 1, 320]);
  private prediction?: ort.Tensor;
  private language?: ort.Tensor;
  private contextFrames: number;
  text = '';
  constructor(private model: Model, language = 'auto') {
    this.front = caches(model.front, 2);
    this.state = caches(model.step, model.multilingual ? 6 : 5);
    // Use the upstream 640 ms streaming context for automatic language selection.
    this.contextFrames = model.multilingual && language === 'auto' ? 16 : 8;
    if (model.multilingual) {
      const slot = languageTags.indexOf(language);
      if (slot < 0) throw new Error('Unsupported GigaAM language');
      const oneHot = new Float32Array(32);
      oneHot[slot] = 1;
      this.language = floats(oneHot, [1, oneHot.length]);
    }
  }
  private async predict(token: number) {
    const [pred, hidden, cell] = await run(this.model.decoder, [integer(token, [1, 1]), this.hidden, this.cell]);
    this.hidden = hidden; this.cell = cell;
    this.prediction = floats(pred.data as Float32Array, [1, 320, 1]);
  }
  async push(bytes: Buffer, final = false) {
    this.pcm = Buffer.concat([this.pcm, bytes]);
    const packet = this.contextFrames * 4;
    while (this.pcm.length >= windowSize * 2) {
      const count = Math.min(packet, 1 + Math.floor((this.pcm.length / 2 - windowSize) / hop));
      if (count < packet && !final) break;
      const mel = features(this.pcm, count, packet);
      this.pcm = this.pcm.subarray(count * hop * 2);
      const [input, size, ...front] = await run(this.model.front, [mel, integer(count), ...this.front]);
      this.front = front;
      const inputs = [input, size, integer(this.contextFrames), this.position, this.valid];
      if (this.language) inputs.push(this.language);
      const [encoded, length, pos, valid, ...state] = await run(this.model.step, [...inputs, ...this.state]);
      this.position = pos; this.valid = valid; this.state = state;
      if (!this.prediction) await this.predict(this.model.blank);
      const values = encoded.data as Float32Array;
      const [, channels, frames] = encoded.dims;
      const maxSymbols = this.model.multilingual ? 3 : 10;
      for (let t = 0; t < Number(length.data[0]); t++) {
        const frame = floats(Float32Array.from({ length: channels }, (_, i) => values[i * frames + t]), [1, channels, 1]);
        for (let n = 0; n < maxSymbols; n++) {
          const [scores] = await run(this.model.joint, [frame, this.prediction!]);
          const logits = scores.data as Float32Array;
          let best = 0;
          for (let i = 1; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
          if (best === this.model.blank) break;
          this.text += this.model.pieces[best].replace(/▁/g, ' ');
          await this.predict(best);
        }
      }
    }
    return this.text.trim();
  }
}
