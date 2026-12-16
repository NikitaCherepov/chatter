import { Worker } from 'node:worker_threads';
import path from 'node:path';

// One bounded queue across rooms. Reuse the WASM module, never the guest VM.
let worker: Worker | undefined;
let queued = 0;
let tail: Promise<unknown> = Promise.resolve();
function run(code: string, input: string): Promise<unknown> {
  const cold = !worker;
  const current = worker ??= new Worker(path.join(__dirname, '../../scripts/room-rules-worker.cjs'), {
    execArgv: [], env: {}, resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 8 },
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(fail, cold ? 2500 : 500);
    function done() {
      clearTimeout(timer);
      current.off('message', receive);
      current.off('error', fail);
      current.off('exit', fail);
      current.unref();
    }
    function fail() {
      done();
      worker = undefined;
      current.on('error', () => {});
      void current.terminate();
      reject(Error('session_rule_failed'));
    }
    function receive(json: string | null) {
      done();
      if (!json) return reject(Error('session_rule_failed'));
      try { resolve(JSON.parse(json)); }
      catch { reject(Error('session_rule_failed')); }
    }
    current.once('message', receive).once('error', fail).once('exit', fail).ref();
    current.postMessage({ code, input });
  });
}

export async function runRoomRule(code: string, data: object) {
  if (queued >= 8) throw Error('session_busy');
  const input = JSON.stringify(data);
  if (Buffer.byteLength(input) > 512 * 1024) throw Error('session_size');
  queued++;
  const job = tail.then(() => run(code, input));
  tail = job.catch(() => {});
  try { return await job; }
  finally { queued--; }
}
