type PcmChunk = { buffer: ArrayBuffer; decibels: number; generation: number };

export async function createPcmCapture(
  context: AudioContext,
  chunkSize: number,
  onChunk: (chunk: PcmChunk) => void,
) {
  // Keep the module local even in a packaged build with script-src 'self'.
  await context.audioWorklet.addModule(new URL('./pcmCapture.worklet.js?no-inline', import.meta.url));
  const node = new AudioWorkletNode(context, 'chatter-pcm-capture', {
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: { chunkSize },
  });
  node.port.onmessage = event => onChunk(event.data);
  return node;
}
