import { app, dialog, safeStorage } from 'electron';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Explicit opt-in with a separate Chromium profile, including cookies and server trust.
export const localPilot = process.platform === 'win32' && process.argv.includes('--chatter-local');
if (localPilot) {
  const profile = path.join(app.getPath('userData'), 'local-pilot');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}

type Ready = { port: number; key: string; tokens: { access_token: string; refresh_token: string } };

export async function startLocalBackend() {
  const runtime = app.isPackaged ? path.join(process.resourcesPath, 'local-backend')
    : path.join(app.getAppPath(), 'release', 'local-runtime', 'local-backend');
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
  let active = false;
  let closing = false;
  const exited = new Promise<void>(resolve => {
    worker.once('exit', () => resolve());
    worker.once('error', () => { if (!worker.pid) resolve(); });
  });
  async function stop() {
    if (closing) return exited;
    closing = true;
    if (worker.connected) worker.send('shutdown');
    const timer = setTimeout(() => worker.kill(), 5000);
    await exited;
    clearTimeout(timer);
  }
  // Keep Electron alive until the backend has flushed SQLite and stopped Qdrant.
  function onQuit(event: Electron.Event) {
    event.preventDefault();
    void stop().then(() => app.quit());
  }
  app.on('will-quit', onQuit);
  void exited.then(() => app.off('will-quit', onQuit));
  try {
    const ready = await new Promise<Ready>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Local backend startup timed out')), 45000);
      worker.once('error', error => { clearTimeout(timeout); reject(error); });
      worker.once('exit', code => {
        clearTimeout(timeout);
        if (!active) reject(Error('Local backend stopped during startup (' + code + ')'));
        else if (!closing) {
          dialog.showErrorBox('Chatter Local', 'Local backend stopped. Restart Chatter to reconnect.');
          app.quit();
        }
      });
      worker.once('message', (message: Ready & { error?: string }) => {
        clearTimeout(timeout);
        if (message.error || !message.port || !message.key || !message.tokens?.access_token) {
          reject(Error(message.error || 'Invalid local session'));
        } else resolve(message);
      });
    });
    if (closing) throw Error('Local backend stopped during startup');
    active = true;
    return { apiBase: 'http://127.0.0.1:' + ready.port, key: ready.key, tokens: ready.tokens };
  } catch (error) {
    await stop();
    throw error;
  }
}
