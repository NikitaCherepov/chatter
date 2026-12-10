import { KittenModel } from './kitten-mini';
import { isKittenModelId } from './kitten-voices';
import type { PcmBlock, SpeechRequest } from './local-speech';

const port = process.parentPort;
const [, , directory, modelId] = process.argv;
if (!isKittenModelId(modelId)) throw Error('kitten_invalid_model');
const model = new KittenModel(directory, modelId);
let stream: AsyncGenerator<PcmBlock> | undefined;
port.on('message', async ({ data }: { data: { start?: SpeechRequest } }) => {
  try {
    if (data.start) stream = model.synthesize(data.start);
    if (!stream) throw Error('speech_inactive');
    const result = await stream.next();
    if (result.done) stream = undefined;
    port.postMessage({ block: result.done ? null : result.value });
  } catch (error) {
    stream = undefined;
    port.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
