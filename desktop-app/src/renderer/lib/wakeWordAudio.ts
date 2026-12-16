import { createPcmCapture } from './pcmCapture.ts';

const WAKE_WORD_CHUNK_SAMPLES = 1280;

type WakeWordCapture = {
  stream?: MediaStream;
  context?: AudioContext;
  processor?: AudioWorkletNode;
};

let active: WakeWordCapture | undefined;

export async function startWakeWordAudioStream() {
  if (active) return;

  const capture: WakeWordCapture = {};
  active = capture;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: 16_000,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (active !== capture) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    capture.stream = stream;
    const context = new AudioContext({ sampleRate: 16_000 });
    capture.context = context;
    const processor = await createPcmCapture(context, WAKE_WORD_CHUNK_SAMPLES, ({ buffer }) => {
      if (active === capture) window.electronAPI.sendWakeWordAudioChunk(buffer);
    });
    if (active !== capture) {
      processor.port.close();
      return;
    }
    capture.processor = processor;
    context.createMediaStreamSource(stream).connect(processor);
  } catch (error) {
    if (active !== capture) return;
    await stopWakeWordAudioStream();
    throw error;
  }
}

export async function stopWakeWordAudioStream() {
  const capture = active;
  active = undefined;
  if (!capture) return;
  capture.processor?.port.close();
  capture.stream?.getTracks().forEach(track => track.stop());
  if (capture.context && capture.context.state !== 'closed') await capture.context.close();
}
