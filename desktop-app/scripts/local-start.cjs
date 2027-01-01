'use strict';
// Executed by the packaged Node binary in the isolated desktop data directory.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

async function availablePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function start() {
  if (!process.send || process.env.CHATTER_LOCAL_DESKTOP !== '1') throw Error('Desktop IPC required');
  process.on('message', message => {
    if (message === 'shutdown' && process.connected) process.disconnect();
  });
  const port = await availablePort();
  if (!process.connected) return;
  const url = 'http://127.0.0.1:' + port;
  const key = randomBytes(32).toString('hex');
  const cwd = path.resolve('vectors');
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'local.yaml'), [
    'telemetry_disabled: true', 'service:', '  host: 127.0.0.1', '  http_port: ' + port,
    '  grpc_port: null', '  enable_static_content: false',
  ].join('\n'));
  const child = spawn(path.join(__dirname, 'qdrant.exe'), ['--config-path', 'local.yaml'], {
    cwd, stdio: 'ignore', windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
      // Gridstore's nested segment paths can exceed MAX_PATH even in a short profile.
      QDRANT__STORAGE__STORAGE_PATH: path.toNamespacedPath(path.join(cwd, 'storage')),
      QDRANT__SERVICE__API_KEY: key },
  });
  const stop = () => { if (!child.killed) child.kill(); };
  process.on('exit', stop);
  process.on('disconnect', stop);
  const onFailure = () => {
    if (process.connected && !child.killed) {
      process.send({ error: 'Qdrant stopped unexpectedly' }, () => process.exit(1));
    }
  };
  child.once('error', onFailure);
  child.once('exit', onFailure);
  process.env.QDRANT_URL = url;
  process.env.QDRANT_API_KEY = key;
  for (let i = 0; i < 120 && process.connected; i++) {
    const response = await fetch(url + '/collections', {
      headers: { 'api-key': key }, signal: AbortSignal.timeout(600), redirect: 'error',
    }).catch(() => null);
    if (response?.ok && Array.isArray((await response.json()).result?.collections)) {
      if (process.connected) require('./dist/server.js');
      return;
    }
    await response?.body?.cancel();
    await delay(150);
  }
  if (process.connected) throw Error('Qdrant unavailable');
}

start().catch(error => {
  console.error(error);
  if (process.connected) process.send({ error: 'Local startup failed: ' + (error.code || error.name) });
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 150).unref();
});
