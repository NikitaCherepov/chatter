import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { utilityProcess } from 'electron';
import type { LocalModelPackageId, LocalModelPackages } from './local-model-packages';

type Engine = {
  run(payload: unknown, signal: AbortSignal): Promise<unknown>;
  stop(): Promise<void>;
  lifetime: AbortController;
};

function startEngine(id: LocalModelPackageId, directory: string): Engine {
  const lifetime = new AbortController();
  const stopped = () => lifetime.abort(new Error('local_model_stopped'));
  if (id === 'e5-small') {
    const child = utilityProcess.fork(join(__dirname, 'local-e5-worker.js'), [directory], { serviceName: 'Chatter E5' });
    // Electron cannot stop a utility process before its asynchronous spawn.
    let stopping = false;
    child.once('spawn', () => { if (stopping) child.kill(); });
    child.on('error', stopped);
    const exited = new Promise<void>(resolve => child.once('exit', () => { stopped(); resolve(); }));
    return {
      lifetime,
      stop() {
        if (!stopping && child.pid !== undefined) child.kill();
        stopping = true;
        return exited;
      },
      async run(payload, signal) {
        child.postMessage(payload);
        const response = once(child, 'message', { signal });
        const [message] = await response;
        if (message.error) throw new Error(message.error);
        return message.vectors;
      },
    };
  }

  const key = randomBytes(32).toString('hex');
  const child = spawn(join(directory, 'llama-server.exe'), [
    '--host', '127.0.0.1', '--port', '0', '--offline', '--no-ui',
    '-m', join(directory, 'vllm-d3-edge-Q8_0.gguf'), '-ngl', '0', '-np', '1',
    '-c', '2048', '-b', '2048', '-ub', '2048', '-t', '8',
  ], {
    cwd: directory, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, LLAMA_API_KEY: key },
  });
  child.once('error', stopped);
  const kill = () => { if (!child.killed) child.kill(); };
  process.once('exit', kill);
  const exited = new Promise<void>(resolve => child.once('close', () => {
    process.off('exit', kill);
    stopped();
    resolve();
  }));
  // The pinned b13876 server reports its OS-assigned port after loading the model.
  // Never send input to a port selected by probing and subsequently releasing it.
  const lines = createInterface({ input: child.stderr });
  const ready = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('local_model_start_timeout')), 60_000);
    lines.on('line', line => {
      const match = /listening on http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/.exec(line);
      if (match) {
        clearTimeout(timer);
        lines.removeAllListeners('line');
        resolve('http://127.0.0.1:' + match[1] + '/v1/systemone');
      }
    });
    lines.once('close', () => { clearTimeout(timer); reject(new Error('local_model_stopped')); });
  });
  return {
    lifetime,
    stop() { kill(); return exited; },
    async run(payload, signal) {
      const response = await fetch(await ready, {
        method: 'POST', signal, redirect: 'error', body: JSON.stringify(payload),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('local_decision_http_' + response.status);
      }
      return response.json();
    },
  };
}

class ModelSlot {
  private engine?: Engine;
  private tail = Promise.resolve();
  private idle?: NodeJS.Timeout;
  private lifetime = new AbortController();

  // Serialize per model. Cancelling a queued request must not interrupt the active one.
  run(start: () => Engine, payload: unknown, caller: AbortSignal): Promise<unknown> {
    const signal = AbortSignal.any([caller, this.lifetime.signal]);
    return new Promise((resolve, reject) => {
      const cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      this.tail = this.tail.then(async () => {
        try {
          signal.throwIfAborted();
          clearTimeout(this.idle);
          if (this.engine?.lifetime.signal.aborted) this.engine = undefined;
          const engine = this.engine ??= start();
          const stop = () => { void engine.stop(); };
          signal.addEventListener('abort', stop, { once: true });
          try {
            resolve(await engine.run(payload, AbortSignal.any([signal, engine.lifetime.signal])));
          } catch (error) {
            await engine.stop();
            reject(error);
          } finally {
            signal.removeEventListener('abort', stop);
            if (engine.lifetime.signal.aborted) this.engine = undefined;
            else this.idle = setTimeout(() => void this.unload(), 90_000);
          }
        } catch (error) { reject(error); }
        finally { signal.removeEventListener('abort', cancel); }
      });
    });
  }

  async unload() {
    clearTimeout(this.idle);
    this.lifetime.abort();
    this.lifetime = new AbortController();
    const engine = this.engine;
    this.engine = undefined;
    if (engine) this.tail = Promise.all([this.tail, engine.stop()]).then(() => undefined);
    await this.tail;
  }
}

export class LocalModelRuntime {
  private readonly slots = { 'd3-edge': new ModelSlot(), 'e5-small': new ModelSlot() };
  private closed = false;
  constructor(private readonly packages: LocalModelPackages) {}

  async run(id: LocalModelPackageId, payload: unknown, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    if (this.closed) throw new Error('local_model_stopped');
    const release = this.packages.retain(id);
    try { return await this.slots[id].run(() => startEngine(id, this.packages.directory(id)), payload, signal); }
    finally { release(); }
  }

  async unload(id: LocalModelPackageId) { await this.slots[id].unload(); }

  async close() {
    this.closed = true;
    await Promise.all(Object.values(this.slots).map(slot => slot.unload()));
  }
}
