import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { KittenModel } = createRequire(import.meta.url)('../src/main/kitten-mini.ts');
const cases = [
  { id: 'kitten', family: 'mini', directory: process.env.KITTEN_TEST_MODEL_DIR, voice: 'ru:anastasia' },
  { id: 'kitten-nano', family: 'nano', directory: process.env.KITTEN_NANO_TEST_MODEL_DIR, voice: 'ru:olga' },
  { id: 'kitten-pico', family: 'pico', directory: process.env.KITTEN_PICO_TEST_MODEL_DIR, voice: 'ru:olga' },
];

for (const { id, family, directory, voice } of cases) {
  const modelPath = directory ?? fileURLToPath(new URL('../models/kitten-tts-2-' + family + '/', import.meta.url));
  const graphs = family === 'mini' ? ['kitten_tts_2_mini.onnx'] : ['en', 'ru'].map(lang => `kitten_tts_2_${family}_${lang}.onnx`);
  const files = [...graphs, 'vocab.json', 'voices_ru.npz', 'voices_en.npz', 'g2p/cmu_misaki_us.json'];
  const hasModel = files.every(name => existsSync(join(modelPath, name)));
  test(`${family} streams two Russian phrases followed by English in 24 kHz PCM`, { skip: !hasModel, timeout: 60_000 }, async () => {
    const model = new KittenModel(modelPath, id);
    for (const [voiceId, text, count] of [
      [voice, 'Ты уже открыл замок? Я оставил ключ на столе.', 2],
      ['en:eleanor', 'Hello, world!', 1],
    ] as const) {
      const stream = model.synthesize({ voice: voiceId, text });
      for (let phrase = 0; phrase < count; phrase++) {
        const result = await stream.next();
        assert.equal(result.done, false);
        assert.equal(result.value.sampleRate, 24_000);
        assert.ok(result.value.bytes.length > 20_000 && result.value.bytes.length % 2 === 0);
        assert.ok(result.value.bytes.some((byte: number) => byte !== 0));
      }
      assert.equal((await stream.next()).done, true);
    }
  });
}
