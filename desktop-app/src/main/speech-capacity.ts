import { availableParallelism, cpus, freemem } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

// Each Kitten ONNX session uses two inference threads. Reserve headroom
// for dictation, playback and other applications before adding a session.
export function hasSpeechHeadroom(logical: number, freeBytes: number, idleFraction: number) {
  return logical >= 6 && freeBytes >= 1.5 * 1024 ** 3 && idleFraction * logical >= 3;
}

function cpuTimes() {
  let total = 0, idle = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

export async function measureSpeechHeadroom() {
  try {
    const logical = availableParallelism();
    if (!hasSpeechHeadroom(logical, freemem(), 1)) return false;
    const before = cpuTimes();
    await delay(150);
    const after = cpuTimes();
    const elapsed = after.total - before.total;
    return elapsed > 0 && hasSpeechHeadroom(logical, freemem(), (after.idle - before.idle) / elapsed);
  } catch {
    return false;
  }
}
