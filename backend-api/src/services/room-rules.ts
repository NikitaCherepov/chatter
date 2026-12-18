import { Worker } from 'node:worker_threads';
import path from 'node:path';
import { db } from '../db.js';

const settingKey = 'theme_server_logic_enabled';
const readSetting = db.prepare('SELECT value_json FROM system_settings WHERE key = ?').pluck();
let generation = 0;

export function getThemeSettings() {
  const saved = readSetting.get(settingKey);
  return { serverLogicEnabled: saved === undefined || saved === 'true' };
}

export function setThemeServerLogic(enabled: boolean) {
  db.prepare(`INSERT INTO system_settings(key, value_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
    .run(settingKey, JSON.stringify(enabled), Date.now());
  if (!enabled) generation++;
  return getThemeSettings();
}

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
  if (!getThemeSettings().serverLogicEnabled) throw Error('session_rules_disabled');
  const started = generation;
  if (queued >= 8) throw Error('session_busy');
  const input = JSON.stringify(data);
  if (Buffer.byteLength(input) > 512 * 1024) throw Error('session_size');
  queued++;
  // Turning rules off invalidates queued turns and in-flight results, even after a quick re-enable.
  const job = tail.then(async () => {
    if (started !== generation) throw Error('session_rules_disabled');
    const result = await run(code, input);
    if (started !== generation) throw Error('session_rules_disabled');
    return result;
  });
  tail = job.catch(() => {});
  try { return await job; }
  finally { queued--; }
}
