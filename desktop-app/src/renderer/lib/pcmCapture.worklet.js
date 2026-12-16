class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.pcm = new Int16Array(processorOptions.chunkSize);
    this.offset = 0;
    this.energy = 0;
    this.generation = 0;
    this.muted = false;
    this.port.onmessage = ({ data }) => {
      this.muted = data.muted;
      this.generation = data.generation;
      // Never combine samples from opposite sides of a mute boundary.
      this.offset = 0;
      this.energy = 0;
    };
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples || this.muted) return true;

    for (let i = 0; i < samples.length; i++) {
      const sample = Math.max(-1, Math.min(1, samples[i]));
      this.pcm[this.offset++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      this.energy += sample * sample;
      if (this.offset === this.pcm.length) {
        const { buffer, length } = this.pcm;
        // RMS in dBFS, with the same silence floor as hark.
        const decibels = 10 * Math.log10(Math.max(this.energy / length, 1e-10));
        this.port.postMessage({ buffer, decibels, generation: this.generation }, [buffer]);
        this.pcm = new Int16Array(length);
        this.offset = 0;
        this.energy = 0;
      }
    }
    return true;
  }
}

registerProcessor('chatter-pcm-capture', PcmCaptureProcessor);
