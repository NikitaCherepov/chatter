'use strict';
// Build the same isolated Node runtime for Windows installers and local development.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const desktop = path.resolve(__dirname, '..');
const backend = path.resolve(desktop, '../backend-api');
const dev = process.argv[2] === '--dev';
const app = dev ? null : path.resolve(desktop, process.argv[2] || 'release/local-pilot/win-unpacked');
const dest = dev ? path.join(desktop, 'release/local-runtime/local-backend') : path.join(app, 'resources/local-backend');
const qdrant = 'v1.19.0';
const archiveHash = '980cb2e1ae771155cf211da8c0a8a9206b6482bd4effdc4db994d3adb707b087';

async function download(url, file, hash) {
  const response = await fetch(url, { signal: AbortSignal.timeout(240000) });
  if (!response.ok) throw Error('Download failed: ' + response.status + ' ' + url);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (hash && createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('Invalid archive: ' + url);
  fs.writeFileSync(file, bytes);
}

function checkRuntime(cwd) {
  const options = { cwd, stdio: 'inherit', windowsHide: true };
  execFileSync(path.join(cwd, 'node.exe'), ['-e', `
    if (process.version !== '${process.version}') throw Error('Stale local Node runtime');
    require('./node_modules/better-sqlite3')(':memory:').close();
    require('./node_modules/sharp');
    require('./node_modules/@napi-rs/canvas').createCanvas(1, 1);
  `], options);
  const version = execFileSync(path.join(cwd, 'qdrant.exe'), ['--version'], { cwd, windowsHide: true, encoding: 'utf8' });
  if (version.trim() !== 'qdrant ' + qdrant.slice(1)) throw Error('Unexpected Qdrant version: ' + version);
}

function trimDependencies(root) {
  // Keep runtime assets, TypeScript's standard library and licenses.
  for (const file of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (file.isFile() && /\.(?:[mc]?js|d\.[mc]?ts)\.map$/.test(file.name)) {
      fs.unlinkSync(path.join(file.parentPath, file.name));
    }
  }
  fs.rmSync(path.join(root, 'better-sqlite3/deps'), { recursive: true, force: true });
}

async function prepare() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Local backend requires Windows x64');
  if (dev) fs.mkdirSync(path.dirname(dest), { recursive: true });
  else {
    fs.accessSync(path.join(app, 'Chatter.exe'));
    if (fs.existsSync(dest)) throw Error('Use a fresh unpacked build for local packaging');
  }
  const temp = fs.mkdtempSync(path.join(path.dirname(dest), 'backend-build-'));
  const run = (exe, args) => execFileSync(exe, args, { cwd: temp, stdio: 'inherit', windowsHide: true });
  const copy = (src, target) => fs.cpSync(src, path.join(temp, target), { recursive: true });
  try {
    run(process.execPath, [require.resolve('typescript/bin/tsc', { paths: [backend] }), '-p', path.join(backend, 'tsconfig.json'), '--outDir', 'dist']);
    for (const folder of ['i18n/locales', 'services/subagents/prompts']) copy(path.join(backend, 'src', folder), 'dist/' + folder);
    copy(path.join(backend, 'scripts/room-rules-worker.cjs'), 'scripts/room-rules-worker.cjs');
    copy(path.join(__dirname, 'local-start.cjs'), 'start.cjs');
    const manifests = ['package.json', 'package-lock.json'];
    for (const file of manifests) copy(path.join(backend, file), file);
    // Rebuild application code offline while the dev runtime dependencies still match.
    let reuse = dev && ['node.exe', 'qdrant.exe', 'node_modules', ...manifests].every(file => fs.existsSync(path.join(dest, file)))
        && manifests.every(file => fs.readFileSync(path.join(dest, file)).equals(fs.readFileSync(path.join(temp, file))));
    if (reuse) {
      try { checkRuntime(dest); } catch { reuse = false; }
    }
    if (reuse) {
      fs.cpSync(path.join(temp, 'scripts'), path.join(dest, 'scripts'), { recursive: true });
      fs.rmSync(path.join(dest, 'dist'), { recursive: true, force: true });
      for (const file of ['dist', 'start.cjs']) fs.renameSync(path.join(temp, file), path.join(dest, file));
      return;
    }
    const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    run(process.execPath, [npm, 'ci', '--omit=dev', '--include=optional', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline']);
    if (!dev) trimDependencies(path.join(temp, 'node_modules'));
    // Use the same Node ABI as the build host. Only ship the SQLite binding, not its build tree.
    const sqlite = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node';
    copy(path.join(backend, sqlite), sqlite);
    copy(process.execPath, 'node.exe');
    await download('https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE', path.join(temp, 'NODE-LICENSE'));
    await download('https://raw.githubusercontent.com/qdrant/qdrant/' + qdrant + '/LICENSE', path.join(temp, 'QDRANT-LICENSE'));
    await download('https://github.com/qdrant/qdrant/releases/download/' + qdrant + '/qdrant-x86_64-pc-windows-msvc.zip',
      path.join(temp, 'qdrant.zip'), archiveHash);
    run('tar.exe', ['-xf', 'qdrant.zip', 'qdrant.exe']);
    fs.unlinkSync(path.join(temp, 'qdrant.zip'));
    checkRuntime(temp);
    if (dev) fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(temp, dest);
  } finally {
    if (fs.existsSync(temp)) fs.rmSync(temp, { recursive: true, force: true });
  }
}
prepare().catch(error => { console.error(error); process.exitCode = 1; });
