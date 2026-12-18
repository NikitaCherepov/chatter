import * as path from 'path';
import * as ort from 'onnxruntime-node';
import { SileroVad, SILERO_FRAME_SAMPLES, VAD_SAMPLE_RATE } from './silero-vad';
import { smartTurnFeatures } from './smart-turn-features';

type TurnPhase = { phase: 'speech' } | { phase: 'endpoint'; silenceMs: number };
export type ConversationAudioEvent = TurnPhase & { id: string; generation: number };

const FRAME_MS = SILERO_FRAME_SAMPLES * 1000 / VAD_SAMPLE_RATE;
const SEMANTIC_PAUSE_MS = 240;
// Start inference early, but allow a breath before committing a user message.
const MIN_END_SILENCE_MS = 640;
const SILERO_FALLBACK_PAUSE_MS = 1120;
const MAX_PAUSE_MS = 2000;
const TURN_MODEL = 'smart-turn-v3.2-cpu.onnx';
const ONNX_OPTIONS: ort.InferenceSession.SessionOptions = {
  executionProviders: ['cpu'],
  interOpNumThreads: 1,
  intraOpNumThreads: 1,
};

export class ConversationTurnModels {
  private vad: Promise<ort.InferenceSession | null> | undefined;
  private turn: ort.InferenceSession | null = null;
  private turnStarted = false;

  constructor(private readonly modelsDir: string) {}

  async createVad(): Promise<SileroVad | null> {
    if (!this.vad) this.vad = this.load('silero_vad.onnx');
    if (!this.turnStarted) {
      this.turnStarted = true;
      void this.load(TURN_MODEL).then(session => { this.turn = session; });
    }
    const session = await this.vad;
    return session ? new SileroVad(session) : null;
  }

  get hasTurnModel() { return this.turn !== null; }

  async isComplete(audio: Int16Array): Promise<boolean> {
    const model = this.turn;
    if (!model) return false;
    try {
      const features = new ort.Tensor('float32', smartTurnFeatures(audio), [1, 80, 800]);
      const result = await model.run({ [model.inputNames[0]]: features });
      return (result[model.outputNames[0]].data as Float32Array)[0] > 0.5;
    } catch (error) {
      this.turn = null;
      console.warn('[conversation-turn] Smart Turn failed:', error);
      return false;
    }
  }

  private async load(file: string) {
    try {
      return await ort.InferenceSession.create(path.join(this.modelsDir, file), ONNX_OPTIONS);
    } catch (error) {
      console.warn('[conversation-turn] Could not load', file, error);
      return null;
    }
  }
}

export class ConversationTurnDetector {
  private chain = Promise.resolve();
  private queued = 0;
  private active = true;
  private remainder = new Int16Array(0);
  private onsetFrames = 0;
  private frames: Int16Array[] = [];
  private speaking = false;
  private silenceMs = 0;
  private pause = 0;
  private analysis: number | undefined;
  private complete = false;

  constructor(
    private vad: SileroVad | null,
    private readonly models: ConversationTurnModels,
    private readonly notify: (event: TurnPhase) => void,
  ) {}

  stop() { this.active = false; }

  process(samples: Int16Array) {
    if (!this.active || this.queued >= 16) return;
    this.queued++;
    this.chain = this.chain.then(async () => {
      if (!this.active) return;
      const audio = new Int16Array(this.remainder.length + samples.length);
      audio.set(this.remainder);
      audio.set(samples, this.remainder.length);
      let offset = 0;
      for (; offset + SILERO_FRAME_SAMPLES <= audio.length && this.active; offset += SILERO_FRAME_SAMPLES) {
        const frame = audio.slice(offset, offset + SILERO_FRAME_SAMPLES);
        await this.processFrame(frame);
      }
      this.remainder = audio.slice(offset);
    }).catch(error => console.warn('[conversation-turn] Audio processing failed:', error))
      .finally(() => { this.queued--; });
  }

  private async processFrame(frame: Int16Array) {
    let score: number | undefined;
    if (this.vad) {
      try {
        score = await this.vad.predict(frame);
      } catch (error) {
        console.warn('[conversation-turn] Silero failed:', error);
        this.vad = null;
      }
    }
    if (!this.active) return;
    const voicing = score === undefined
      ? frame.reduce((power, sample) => power + sample ** 2, 0) > frame.length * 800 ** 2
      : score >= (this.speaking ? 0.35 : 0.55);
    this.frames.push(frame);
    const maxFrames = this.speaking ? 8000 / FRAME_MS : 320 / FRAME_MS;
    if (this.frames.length > maxFrames) this.frames.shift();

    if (voicing) {
      this.onsetFrames++;
      if (this.silenceMs > 0) {
        this.pause++;
        this.silenceMs = 0;
        this.complete = false;
      }
      if (!this.speaking && this.onsetFrames >= 3) {
        this.speaking = true;
        this.notify({ phase: 'speech' });
      }
      return;
    }
    this.onsetFrames = 0;
    if (!this.speaking) return;

    this.silenceMs += FRAME_MS;
    const timeout = this.models.hasTurnModel ? MAX_PAUSE_MS : SILERO_FALLBACK_PAUSE_MS;
    if ((this.complete && this.silenceMs >= MIN_END_SILENCE_MS) || this.silenceMs >= timeout) {
      this.notify({ phase: 'endpoint', silenceMs: this.silenceMs });
      this.speaking = false;
      this.silenceMs = 0;
      this.complete = false;
      this.pause++;
      this.frames = [];
      this.vad?.reset();
      return;
    }

    if (this.models.hasTurnModel && this.silenceMs >= SEMANTIC_PAUSE_MS && this.analysis !== this.pause) {
      const currentPause = this.pause;
      this.analysis = currentPause;
      const audio = new Int16Array(this.frames.length * SILERO_FRAME_SAMPLES);
      this.frames.forEach((frame, i) => audio.set(frame, i * SILERO_FRAME_SAMPLES));
      void this.models.isComplete(audio).then(complete => {
        if (this.active && this.pause === currentPause) this.complete = complete;
      });
    }
  }
}
