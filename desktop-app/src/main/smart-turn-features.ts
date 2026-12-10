// Smart Turn uses Whisper Tiny's 80-band log-mel format, with normalized 8-second audio.
const SAMPLE_COUNT = 128_000;
const FFT_SIZE = 400;
const HOP = 160;
const FRAMES = SAMPLE_COUNT / HOP;
const BANDS = 80;
const BINS = FFT_SIZE / 2 + 1;
const windowWeights = Float32Array.from({ length: FFT_SIZE }, (_, i) =>
  0.5 - 0.5 * Math.cos(2 * Math.PI * i / FFT_SIZE));
const cos = Float64Array.from({ length: FFT_SIZE }, (_, i) => Math.cos(2 * Math.PI * i / FFT_SIZE));
const sin = Float64Array.from({ length: FFT_SIZE }, (_, i) => -Math.sin(2 * Math.PI * i / FFT_SIZE));

function melToHz(mel: number) {
  return mel < 15 ? mel * (200 / 3) : 1000 * Math.exp((mel - 15) * Math.log(6.4) / 27);
}

const maxMel = 15 + Math.log(8) * 27 / Math.log(6.4);
const boundaries = Array.from({ length: BANDS + 2 }, (_, i) => melToHz(i * maxMel / (BANDS + 1)));
const filters = Array.from({ length: BANDS }, (_, band) => {
  const [left, center, right] = boundaries.slice(band, band + 3);
  const first = Math.ceil(left / 40);
  const last = Math.min(BINS - 1, Math.floor(right / 40));
  return {
    first,
    weights: Float32Array.from({ length: last - first + 1 }, (_, i) => {
      const hz = (i + first) * 40;
      return Math.max(0, Math.min((hz - left) / (center - left), (right - hz) / (right - center)))
        * 2 / (right - left);
    }),
  };
});

export function smartTurnFeatures(pcm: Int16Array): Float32Array {
  const input = new Float32Array(SAMPLE_COUNT);
  input.set(pcm.subarray(-SAMPLE_COUNT), Math.max(0, SAMPLE_COUNT - pcm.length));
  let sum = 0;
  let squareSum = 0;
  for (const sample of input) {
    sum += sample;
    squareSum += sample * sample;
  }
  const mean = sum / SAMPLE_COUNT;
  // 1e-7 is added in the [-1, 1] amplitude domain used by the reference extractor.
  const scale = 1 / Math.sqrt(Math.max(0, squareSum / SAMPLE_COUNT - mean * mean) + 1e-7 * 32768 ** 2);
  for (let i = 0; i < input.length; i++) input[i] = (input[i] - mean) * scale;

  const frame = new Float64Array(FFT_SIZE);
  const real = new Float64Array(FFT_SIZE);
  const imaginary = new Float64Array(FFT_SIZE);
  const scratchReal = new Float64Array(5);
  const scratchImaginary = new Float64Array(5);
  const power = new Float32Array(BINS);
  const features = new Float32Array(BANDS * FRAMES);

  // Decimation in time for the exact 400-point DFT (400 = 2^4 * 5^2).
  function fft(offset: number, stride: number, out: number, length: number) {
    if (length === 1) {
      real[out] = frame[offset];
      imaginary[out] = 0;
      return;
    }
    const radix = length % 2 === 0 ? 2 : 5;
    const subLength = length / radix;
    for (let branch = 0; branch < radix; branch++) {
      fft(offset + branch * stride, stride * radix, out + branch * subLength, subLength);
    }
    for (let k = 0; k < subLength; k++) {
      for (let branch = 0; branch < radix; branch++) {
        scratchReal[branch] = real[out + branch * subLength + k];
        scratchImaginary[branch] = imaginary[out + branch * subLength + k];
      }
      for (let branch = 0; branch < radix; branch++) {
        const frequency = k + branch * subLength;
        let re = 0;
        let im = 0;
        for (let j = 0; j < radix; j++) {
          const index = (frequency * j * (FFT_SIZE / length)) % FFT_SIZE;
          re += scratchReal[j] * cos[index] - scratchImaginary[j] * sin[index];
          im += scratchReal[j] * sin[index] + scratchImaginary[j] * cos[index];
        }
        real[out + frequency] = re;
        imaginary[out + frequency] = im;
      }
    }
  }

  let max = -Infinity;
  for (let time = 0; time < FRAMES; time++) {
    for (let i = 0; i < FFT_SIZE; i++) {
      const index = time * HOP + i - FFT_SIZE / 2;
      const reflected = index < 0 ? -index : index >= SAMPLE_COUNT ? 2 * SAMPLE_COUNT - 2 - index : index;
      frame[i] = input[reflected] * windowWeights[i];
    }
    fft(0, 1, 0, FFT_SIZE);
    for (let i = 0; i < BINS; i++) power[i] = real[i] ** 2 + imaginary[i] ** 2;
    for (let band = 0; band < BANDS; band++) {
      const { first, weights } = filters[band];
      let energy = 0;
      for (let i = 0; i < weights.length; i++) energy += power[first + i] * weights[i];
      const feature = Math.log10(Math.max(1e-10, energy));
      features[band * FRAMES + time] = feature;
      max = Math.max(max, feature);
    }
  }
  for (let i = 0; i < features.length; i++) features[i] = (Math.max(features[i], max - 8) + 4) / 4;
  return features;
}
