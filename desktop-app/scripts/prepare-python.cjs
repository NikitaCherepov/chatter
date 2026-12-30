const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream, promises: fs } = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const { Arch } = require('builder-util');

// Pin the same standalone CPython distribution used by uv. This archive includes
// pip, ensurepip's offline wheel, venv and the upstream licenses.
const release = '20261215';
const version = '3.14.11';
const targets = {
  x64: { cpu: 'x86_64', bytes: 23771439, sha256: '2f672c11688b2da2978d8cdad544ae6b8260e015a913f0890b57855da0d7a69d' },
  arm64: { cpu: 'aarch64', bytes: 22747385, sha256: '4293429d2be4d04c44dfa43310d4e58a96a4c15e57209285837b92fdf5bc04a6' },
};

async function verified(file, target) {
  const stat = await fs.stat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (stat?.size !== target.bytes) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex') === target.sha256;
}

async function preparePython({ appOutDir, arch }) {
  const target = targets[Arch[arch]];
  if (!target) throw new Error(`Unsupported Windows Python architecture: ${Arch[arch] ?? arch}`);
  const name = `cpython-${version}+${release}-${target.cpu}-pc-windows-msvc-install_only_stripped.tar.gz`;
  const cache = path.resolve(__dirname, '../node_modules/.cache/chatter-python');
  const archive = path.join(cache, name);
  if (!await verified(archive, target)) {
    await fs.mkdir(cache, { recursive: true });
    const temp = `${archive}.${process.pid}.part`;
    try {
      const url = `https://github.com/astral-sh/python-build-standalone/releases/download/${release}/${encodeURIComponent(name)}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
      if (!response.ok || !response.body) throw new Error(`Python download failed (HTTP ${response.status})`);
      await pipeline(response.body, createWriteStream(temp));
      if (!await verified(temp, target)) throw new Error(`Python archive checksum mismatch: ${name}`);
      await fs.rename(temp, archive);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }

  const resources = path.join(appOutDir, 'resources');
  await promisify(execFile)(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xf', archive, '-C', resources], { windowsHide: true });
  for (const file of ['python.exe', 'Lib/site-packages/pip/__init__.py', 'Lib/ensurepip/__init__.py', 'LICENSE.txt']) {
    await fs.access(path.join(resources, 'python', file));
  }
  console.log(`Bundled CPython ${version} for Windows ${Arch[arch]}`);
}

module.exports = { preparePython };
