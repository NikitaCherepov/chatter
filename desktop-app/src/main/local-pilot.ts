import { DesktopModelLink } from './model-link';
import { app, safeStorage } from 'electron';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LocalModelPackages, LocalModelPackageId } from './local-model-packages';
import type { LocalModelRuntime } from './local-model-runtime';

// Keep the original test profile and its Windows encryption key isolated.
export const localPilot = process.platform === 'win32' && process.argv.includes('--chatter-local');
if (localPilot) {
  const profile = path.join(app.getPath('userData'), 'local-pilot');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}

type Ready = { port: number; key: string; tokens: { access_token: string; refresh_token: string } };

const runtime = app.isPackaged ? path.join(process.resourcesPath, 'local-backend')
    : path.join(app.getAppPath(), 'release', 'local-runtime', 'local-backend');

export const localAvailable = process.platform === 'win32' && fs.existsSync(path.join(runtime, 'start.cjs'));
const preference = path.join(app.getPath('userData'), 'local.enabled');
export const restoreLocal = localAvailable && (localPilot || fs.existsSync(preference));

export function rememberLocal(enabled: boolean) {
  if (enabled) fs.writeFileSync(preference, '1');
  else fs.rmSync(preference, { force: true });
}

export type LocalServices = { packages: LocalModelPackages; runtime: LocalModelRuntime; stopBackend?: () => Promise<void> };

// Keep Electron alive until SQLite, Qdrant and any loaded models have stopped.
export function registerLocalShutdown(services: LocalServices) {
  let closing = false;
  function onQuit(event: Electron.Event) {
    event.preventDefault();
    if (closing) return;
    closing = true;
    const models = Promise.allSettled([services.packages.close(), services.runtime.close()]);
    // A utility process may fail to report its exit. The backend has its own kill timeout.
    const timeout = new Promise<void>(resolve => setTimeout(resolve, 5000).unref());
    void Promise.allSettled([services.stopBackend?.(), Promise.race([models, timeout])]).then(() => {
      app.off('will-quit', onQuit);
      app.quit();
    });
  }
  app.on('will-quit', onQuit);
}

export async function startLocalBackend(onStopped: () => void, models: LocalServices, renewModelLink: () => void = () => {}) {
  const node = path.join(runtime, 'node.exe');
  const data = path.join(app.getPath('userData'), 'backend');
  fs.mkdirSync(data, { recursive: true });
  const keyFile = path.join(data, 'key.bin');
  for (const file of ['node.exe', 'qdrant.exe', 'start.cjs', 'dist/server.js']) {
    if (!fs.existsSync(path.join(runtime, file))) {
      throw Error('Missing local-backend/' + file + (app.isPackaged ? '. Run the local package build first.' : '. Run npm run prepare:local first.'));
    }
  }
  if (!safeStorage.isEncryptionAvailable()) throw Error('Windows secure storage is unavailable');
  if (!fs.existsSync(keyFile)) {
    if (fs.existsSync(path.join(data, 'chatter.db'))) throw Error('Missing original key.bin for local database');
    fs.writeFileSync(keyFile, safeStorage.encryptString(randomBytes(32).toString('hex')), { flag: 'wx' });
  }
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['SystemRoot', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT']) {
    env[name] = process.env[name];
  }
  const ffmpeg = path.join(app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath(), 'node_modules', 'ffmpeg-static');
  const worker = fork(path.join(runtime, 'start.cjs'), [], {
    execPath: node, cwd: data, execArgv: [], silent: true, windowsHide: true,
    env: { ...env, PATH: [runtime, ffmpeg, process.env.PATH].join(path.delimiter),
      NODE_ENV: 'production', CHATTER_LOCAL_DESKTOP: '1',
      ENCRYPTION_KEY: safeStorage.decryptString(fs.readFileSync(keyFile)),
      API_JWT_SECRET: randomBytes(32).toString('hex'), API_DB_PATH: path.join(data, 'chatter.db'),
      UPLOADS_DIR: path.join(data, 'uploads'), OPENROUTER_MONITOR_DISABLED: '1' },
  });
  worker.stdout?.resume();
  worker.stderr?.resume();
  const link = new DesktopModelLink(message => new Promise<void>((resolve, reject) => {
    if (!worker.connected) return reject(Error('local_backend_unavailable'));
    worker.send({ type: 'model-link', ...message }, error => error ? reject(error) : resolve());
  }), renewModelLink);
  const running = new Map<string, AbortController>();
  worker.once('disconnect', () => { for (const task of running.values()) task.abort(); });
  worker.on('message', async (message: any) => {
    if (message?.type === 'model-link-expired') return link.expired(message.token);
    if (typeof message?.request !== 'string') return;
    const { type, request, id, payload } = message;
    if (type === 'model-cancel') return running.get(request)?.abort();
    if (type !== 'model-run' || (id !== 'd3-edge' && id !== 'e5-small')) return;
    const task = new AbortController();
    running.set(request, task);
    const reply = (data: object) => {
      if (worker.connected && !task.signal.aborted) worker.send({ type: 'model-result', request, ...data }, () => {});
    };
    try {
      reply({ result: payload === null ? models.packages.available(id) : await models.runtime.run(id, payload, task.signal) });
    } catch { reply({ error: 'desktop_model_failed' }); }
    finally { running.delete(request); }
  });
  function modelInUse(id: LocalModelPackageId) {
    const request = randomBytes(16).toString('hex');
    return new Promise<boolean>((resolve, reject) => {
      function finish(inUse?: boolean) {
        clearTimeout(timer);
        worker.off('message', reply);
        if (typeof inUse === 'boolean') resolve(inUse);
        else reject(Error('local_backend_unavailable'));
      }
      function reply(message: any) {
        if (message?.type === 'model-in-use-result' && message.request === request) finish(message.inUse);
      }
      const timer = setTimeout(finish, 5000);
      worker.on('message', reply);
      worker.send({ type: 'model-in-use', request, id }, error => { if (error) finish(); });
    });
  }
  let active = false;
  let closing = false;
  const exited = new Promise<void>(resolve => {
    worker.once('exit', () => resolve());
    worker.once('error', () => { if (!worker.pid) resolve(); });
  });
  async function stop() {
    if (closing) return exited;
    closing = true;
    if (worker.connected) worker.send('shutdown', () => {});
    const timer = setTimeout(() => worker.kill(), 5000);
    await exited;
    clearTimeout(timer);
  }
  models.stopBackend = stop;
  void exited.then(() => { if (models.stopBackend === stop) delete models.stopBackend; });
  try {
    const ready = await new Promise<Ready>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Local backend startup timed out')), 45000);
      worker.once('error', error => { clearTimeout(timeout); reject(error); });
      worker.once('exit', code => {
        clearTimeout(timeout);
        if (!active) reject(Error('Local backend stopped during startup (' + code + ')'));
        else if (!closing) onStopped();
      });
      worker.on('message', function hello(message: Ready & { error?: string; type?: string }) {
        if (message.type) return;
        worker.off('message', hello);
        clearTimeout(timeout);
        if (message.error || !message.port || !message.key || !message.tokens?.access_token) {
          reject(Error(message.error || 'Invalid local session'));
        } else resolve(message);
      });
    });
    if (closing) throw Error('Local backend stopped during startup');
    active = true;
    const apiBase = 'http://127.0.0.1:' + ready.port;
    // A background worker may have been running longer than the login token lifetime.
    async function session() {
      const tokens = await new Promise<Ready['tokens']>((resolve, reject) => {
        function reply(message: { tokens?: Ready['tokens']; type?: string }) {
          if (message.type) return;
          clearTimeout(timer);
          worker.off('message', reply);
          if (message.tokens?.access_token) resolve(message.tokens);
          else reject(Error('local_session_unavailable'));
        }
        const timer = setTimeout(() => reply({}), 5000);
        worker.on('message', reply);
        worker.send('owner-session', error => { if (error) reply({}); });
      });
      return { apiBase, key: ready.key, tokens };
    }
    return { apiBase, session, modelInUse, link };
  } catch (error) {
    await stop();
    throw error;
  }
}
