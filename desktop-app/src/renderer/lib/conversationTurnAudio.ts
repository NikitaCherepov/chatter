const PRE_ROLL_MS = 320;

export type ConversationTurnAudio = {
  stream: MediaStream;
  close: () => void;
  setMuted: (muted: boolean) => void;
};

export async function createConversationTurnAudio(
  microphone: MediaStream,
  onSpeech: () => void,
  onEndpoint: (delayMs: number) => void,
  onVolume: (decibels: number) => void,
): Promise<ConversationTurnAudio | null> {
  const api = globalThis.window?.electronAPI;
  if (!api?.startConversationTurnAudio) return null;

  const id = crypto.randomUUID();
  let context: AudioContext | undefined;
  let unsubscribe: (() => void) | undefined;
  let destination: MediaStreamAudioDestinationNode | undefined;
  const close = () => {
    unsubscribe?.();
    api.stopConversationTurnAudio(id);
    destination?.stream.getTracks().forEach(track => track.stop());
    if (context && context.state !== 'closed') void context.close();
  };

  try {
    await api.startConversationTurnAudio(id);
    context = new AudioContext({ sampleRate: 16_000 });
    const source = context.createMediaStreamSource(microphone);
    destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    const delay = context.createDelay();
    delay.delayTime.value = PRE_ROLL_MS / 1000;
    source.connect(delay).connect(destination);

    const processor = context.createScriptProcessor(1024, 1, 1);
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(processor).connect(mute).connect(context.destination);

    let muted = false;
    let generation = 0;
    let resumeAt = 0;
    unsubscribe = api.onConversationTurnAudio(event => {
      if (event.id !== id || event.generation !== generation || muted) return;
      if (event.phase === 'speech') onSpeech();
      else onEndpoint(Math.max(0, PRE_ROLL_MS - event.silenceMs));
    });
    processor.onaudioprocess = event => {
      if (muted || performance.now() < resumeAt) return;
      const samples = event.inputBuffer.getChannelData(0);
      const pcm = new Int16Array(samples.length);
      let energy = 0;
      for (let i = 0; i < samples.length; i++) {
        const sample = Math.max(-1, Math.min(1, samples[i]));
        energy += sample * sample;
        pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      }
      api.sendConversationTurnAudio(id, generation, pcm.buffer);
      // RMS in dBFS, with the same silence floor as hark.
      onVolume(10 * Math.log10(Math.max(energy / samples.length, 1e-10)));
    };
    void context.resume().catch(() => {});

    return {
      stream: destination.stream,
      close,
      setMuted: value => {
        if (value === muted) return;
        muted = value;
        resumeAt = performance.now() + PRE_ROLL_MS;
        api.resetConversationTurnAudio(id, ++generation);
      },
    };
  } catch (error) {
    close();
    console.warn('[conversation-turn] Could not start PCM capture:', error);
    return null;
  }
}
