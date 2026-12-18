import { createPcmCapture } from './pcmCapture.ts';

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
  let processor: AudioWorkletNode | undefined;
  let unsubscribe: (() => void) | undefined;
  let destination: MediaStreamAudioDestinationNode | undefined;
  const close = () => {
    processor?.port.close();
    unsubscribe?.();
    api.stopConversationTurnAudio(id);
    destination?.stream.getTracks().forEach(track => track.stop());
    if (context && context.state !== 'closed') void context.close();
  };

  try {
    await api.startConversationTurnAudio(id);
    context = new AudioContext({ sampleRate: 16_000 });
    let muted = false;
    let generation = 0;
    let resumeAt = 0;
    processor = await createPcmCapture(context, 1024, chunk => {
      if (muted || chunk.generation !== generation || performance.now() < resumeAt) return;
      api.sendConversationTurnAudio(id, generation, chunk.buffer);
      onVolume(chunk.decibels);
    });
    const source = context.createMediaStreamSource(microphone);
    destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    const delay = context.createDelay();
    delay.delayTime.value = PRE_ROLL_MS / 1000;
    source.connect(delay).connect(destination);
    source.connect(processor);

    unsubscribe = api.onConversationTurnAudio(event => {
      if (event.id !== id || event.generation !== generation || muted) return;
      if (event.phase === 'speech') onSpeech();
      else onEndpoint(Math.max(0, PRE_ROLL_MS - event.silenceMs));
    });
    void context.resume().catch(() => {});

    return {
      stream: destination.stream,
      close,
      setMuted: value => {
        if (value === muted) return;
        muted = value;
        resumeAt = performance.now() + PRE_ROLL_MS;
        api.resetConversationTurnAudio(id, ++generation);
        processor?.port.postMessage({ muted, generation });
      },
    };
  } catch (error) {
    close();
    console.warn('[conversation-turn] Could not start PCM capture:', error);
    return null;
  }
}
