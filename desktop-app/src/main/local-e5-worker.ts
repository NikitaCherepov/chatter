import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import { InferenceSession, Tensor } from 'onnxruntime-node';

const directory = process.argv[2];
const read = (file: string) => JSON.parse(readFileSync(join(directory, file), 'utf8'));
const tokenizer = new Tokenizer(read('tokenizer.json'), read('tokenizer_config.json'));
const tensor = (values: number[]) => new Tensor('int64', BigInt64Array.from(values, BigInt), [1, values.length]);
let session: InferenceSession;

async function embed(text: string, prefix: number[], eos: number) {
  const ids = tokenizer.encode(text, { add_special_tokens: false }).ids;
  const capacity = 512 - prefix.length - 1;
  const sum = new Float64Array(384);
  // Repeat the E5 task prefix on each window. Pool all unpadded tokens before
  // normalization, so the final partial window contributes in proportion to its size.
  for (let offset = 0; offset < Math.max(ids.length, 1); offset += capacity) {
    const tokens = [...prefix, ...ids.slice(offset, offset + capacity), eos];
    const { last_hidden_state } = await session.run({
      input_ids: tensor(tokens), attention_mask: tensor(tokens.map(() => 1)), token_type_ids: tensor(tokens.map(() => 0)),
    });
    const data = last_hidden_state.data as Float32Array;
    if (data.length !== tokens.length * sum.length) throw new Error('invalid_embedding_dimension');
    for (let i = 0; i < data.length; i++) sum[i % sum.length] += data[i];
  }
  // L2 normalization cancels out division by the total token count.
  const norm = Math.hypot(...sum);
  if (!norm || !Number.isFinite(norm)) throw new Error('invalid_embedding');
  return Array.from(sum, x => x / norm);
}

const port = process.parentPort;
port.on('message', async ({ data }) => {
  try {
    const { texts, kind } = data;
    if ((kind !== 'query' && kind !== 'passage') || !Array.isArray(texts) || texts.some(t => typeof t !== 'string')) {
      throw new Error('invalid_embedding_input');
    }
    session ??= await InferenceSession.create(join(directory, 'onnx', 'model_quantized.onnx'), { intraOpNumThreads: 4 });
    const prefix = tokenizer.encode(kind + ':').ids;
    const eos = prefix.pop()!;
    const vectors: number[][] = [];
    for (const text of texts) vectors.push(await embed(text, prefix, eos));
    port.postMessage({ vectors });
  } catch (error) {
    port.postMessage({ error: error instanceof Error ? error.message : 'embedding_failed' });
  }
});
