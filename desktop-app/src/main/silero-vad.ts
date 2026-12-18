import * as ort from 'onnxruntime-node';

export const SILERO_FRAME_SAMPLES = 640;
export const VAD_SAMPLE_RATE = 16_000;

export class SileroVad {
  private h = new Float32Array(2 * 64);
  private c = new Float32Array(2 * 64);

  constructor(private readonly session: ort.InferenceSession, private readonly pcmScale = 32768) {}

  reset() {
    this.h.fill(0);
    this.c.fill(0);
  }

  async predict(frame: Int16Array): Promise<number> {
    const input = Float32Array.from(frame, sample => sample / this.pcmScale);
    const result = await this.session.run({
      input: new ort.Tensor('float32', input, [1, SILERO_FRAME_SAMPLES]),
      sr: new ort.Tensor('int64', BigInt64Array.from([BigInt(VAD_SAMPLE_RATE)]), []),
      h: new ort.Tensor('float32', this.h, [2, 1, 64]),
      c: new ort.Tensor('float32', this.c, [2, 1, 64]),
    });
    this.h = Float32Array.from(result.hn.data as Float32Array);
    this.c = Float32Array.from(result.cn.data as Float32Array);
    return (result.output.data as Float32Array)[0] ?? 0;
  }
}
