import { GigaRecognizer, loadGigaModel } from './gigaam';

// One utility process serves one recording at a time. Only its immutable model is reused.
const port = process.parentPort;
let model: Awaited<ReturnType<typeof loadGigaModel>>;
let recognizer: GigaRecognizer | undefined;
port.on('message', async ({ data }) => {
  try {
    let text = '';
    if (data.op === 'start' || data.op === 'warm') {
      model ??= await loadGigaModel(process.argv[2], process.argv[3] === 'multilingual');
      if (data.op === 'start') recognizer = new GigaRecognizer(model, data.language);
    } else {
      if (!recognizer) throw new Error('dictation_closed');
      text = await recognizer.push(Buffer.from(data.bytes ?? []), data.op === 'finish');
      if (data.op === 'finish') recognizer = undefined;
    }
    port.postMessage({ text });
  } catch (e) { port.postMessage({ error: e instanceof Error ? e.message : String(e) }); }
});
