/**
 * ChatterAudioManager — Web Audio API playback with smooth fades.
 *
 * Instead of raw `<audio>` elements, we:
 *   1. Decode ArrayBuffer (from Piper IPC) into AudioBuffer
 *   2. Route through GainNode for volume control + fade-in/fade-out
 *   3. Schedule precisely on the audio card timeline
 *
 * This eliminates clicks/pops and gives smooth interruptions.
 */

class ChatterAudioManager {
  private ctx: AudioContext | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private readonly samples = new Float32Array(512);
  private nextStartTime = 0;
  private paused = false;
  private playbackTicket = 0;

  init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (this.ctx.state === 'suspended' && !this.paused) {
      this.ctx.resume();
    }
  }

  /** Smooth fade-out and stop. */
  async stopWithFade(fadeTimeMs = 150) {
    this.playbackTicket++;
    if (this.paused || this.ctx?.state === 'suspended') {
      this.abort();
      await this.ctx?.resume();
      return;
    }
    if (!this.ctx || !this.gainNode || !this.currentSource) return;

    const ctx = this.ctx;
    const gain = this.gainNode;
    const source = this.currentSource;
    const fadeTimeSec = fadeTimeMs / 1000;

    try {
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + fadeTimeSec);
      source.stop(ctx.currentTime + fadeTimeSec);
    } catch {
      // source may have already stopped
    }

    this.currentSource = null;
    this.gainNode = null;
    this.analyser = null;
    this.nextStartTime = 0;

    await new Promise<void>((resolve) => setTimeout(resolve, fadeTimeMs));
  }

  /**
   * Play an audio buffer with fade-in / fade-out.
   * Does NOT stop previous playback — call stopWithFade() first if needed.
   *
   * @param buffer  Raw WAV ArrayBuffer from Piper IPC
   * @param volume  Master volume 0..1
   * @param isChain If true, queue after previous phrase (gapless playback)
   */
  async playBuffer(buffer: ArrayBuffer, volume: number, isChain = false, onStart?: () => void, shouldPause?: () => boolean, measureLevel = false) {
    const ticket = ++this.playbackTicket;
    this.init();
    const ctx = this.ctx!;

    // decodeAudioData "consumes" the buffer — slice to keep a copy
    const audioBuffer = await ctx.decodeAudioData(buffer.slice(0));
    if (ticket !== this.playbackTicket) return;
    if (shouldPause?.() || this.paused) await this.pause();
    if (ticket !== this.playbackTicket) return;

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;

    const gain = ctx.createGain();

    const startTime = isChain ? Math.max(this.nextStartTime, ctx.currentTime) : ctx.currentTime;

    // Fade-in: 40ms ramp from silence
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.04);

    // Fade-out: ramp to 0 strictly 15ms before buffer end (no click)
    const duration = audioBuffer.duration;
    const endTime = startTime + duration;
    gain.gain.setValueAtTime(volume, endTime - 0.06);
    gain.gain.linearRampToValueAtTime(0, endTime - 0.015);

    source.connect(gain);
    gain.connect(ctx.destination);
    this.analyser = null;
    if (measureLevel && typeof ctx.createAnalyser === 'function') {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = this.samples.length;
      gain.connect(analyser);
      this.analyser = analyser;
    }

    this.currentSource = source;
    this.gainNode = gain;
    this.nextStartTime = endTime;

    // Return a Promise that resolves only when audio physically finishes
    return new Promise<void>((resolve) => {
      source.onended = () => {
        if (this.currentSource === source) {
          this.currentSource = null;
          this.gainNode = null;
          this.analyser = null;
        }
        resolve();
      };
      source.start(startTime);
      onStart?.();
    });
  }

  /** RMS of the current post-volume audio. No signal is available while stopped or paused. */
  readPlaybackLevel() {
    if (!this.analyser || this.paused || this.ctx?.state !== 'running') return null;
    this.analyser.getFloatTimeDomainData(this.samples);
    let energy = 0;
    for (const sample of this.samples) energy += sample * sample;
    return Math.min(1, Math.sqrt(energy / this.samples.length));
  }

  /** Hard stop (no fade). */
  abort() {
    this.playbackTicket++;
    try { this.currentSource?.stop(); } catch { /* ignore */ }
    this.currentSource = null;
    this.gainNode = null;
    this.analyser = null;
    this.nextStartTime = 0;
    this.paused = false;
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
  }
  async pause() { this.paused = true; await this.ctx?.suspend(); }
  async resume() { this.paused = false; await this.ctx?.resume(); }
}

export const audioManager = new ChatterAudioManager();
