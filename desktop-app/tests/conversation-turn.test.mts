import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { ConversationTurnDetector } = require('../src/main/conversation-turn.ts');
const { SILERO_FRAME_SAMPLES } = require('../src/main/silero-vad.ts');

function detectorWithDecision(decide?: () => Promise<boolean>) {
  const events: Array<{ phase: string; silenceMs?: number }> = [];
  const detector = new ConversationTurnDetector(null, { hasTurnModel: !!decide, isComplete: decide }, event => events.push(event));
  const feed = async (ms: number, voiced: boolean) => {
    detector.process(new Int16Array(ms / 40 * SILERO_FRAME_SAMPLES).fill(voiced ? 2500 : 0));
    await setImmediate();
  };
  return { events, feed };
}

test('a short breath remains inside one turn even when Smart Turn already predicts completion', async () => {
  const { events, feed } = detectorWithDecision(async () => true);
  await feed(80, true); // A click or a brief unvoiced fragment.
  await feed(400, false);
  assert.deepEqual(events, []);
  await feed(600, true);
  await feed(440, false);
  await feed(600, true);
  await feed(600, false);
  assert.deepEqual(events, [{ phase: 'speech' }]);
  await feed(40, false);
  assert.deepEqual(events, [{ phase: 'speech' }, { phase: 'endpoint', silenceMs: 640 }]);
});

test('an unfinished phrase gets more time and a late decision for an old pause is ignored', async () => {
  let release!: (complete: boolean) => void;
  const first = new Promise<boolean>(resolve => { release = resolve; });
  let checks = 0;
  const { events, feed } = detectorWithDecision(() => ++checks === 1 ? first : Promise.resolve(false));
  await feed(600, true);
  await feed(400, false);
  await feed(200, true);
  release(true);
  await feed(1600, false);
  assert.deepEqual(events, [{ phase: 'speech' }]);
  await feed(400, false);
  assert.equal(checks, 2);
  assert.deepEqual(events.at(-1), { phase: 'endpoint', silenceMs: 2000 });
});
