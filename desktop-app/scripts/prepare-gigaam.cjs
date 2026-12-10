const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream, promises: fs } = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { parseArgs, promisify } = require('node:util');
const { gigaam: model } = require('../src/main/speech-model-manifest.json');

const run = promisify(execFile);
const modelsDirectory = path.resolve(__dirname, '../models');
const modelDirectory = path.join(modelsDirectory, model.directory);
const members = Object.keys(model.files);
const windows = process.platform === 'win32';

async function matches(file, bytes, sha256) {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size !== bytes) return false;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex') === sha256;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function validMembers(directory) {
  const valid = await Promise.all(members.map(name =>
    matches(path.join(directory, name), model.files[name], model.fileHashes[name])
  ));
  return valid.every(Boolean);
}

async function prepare() {
  const { values } = parseArgs({
    options: { force: { type: 'boolean' }, archive: { type: 'string' } },
  });
  if (!values.force && !values.archive && await validMembers(modelDirectory)) return;

  await fs.mkdir(modelsDirectory, { recursive: true });
  const staging = await fs.mkdtemp(path.join(modelsDirectory, '.gigaam-'));
  try {
    const archive = values.archive ? path.resolve(values.archive) : path.join(staging, 'weights.tar');
    if (!values.archive) {
      console.log('Downloading bundled GigaAM model');
      const response = await fetch(model.url, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!response.ok || !response.body) {
        throw new Error(`GigaAM download failed (HTTP ${response.status})`);
      }
      let received = 0;
      await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
          received += chunk.length;
          if (received > model.bytes) throw new Error('GigaAM download exceeded the expected size.');
          yield chunk;
        }
      }, createWriteStream(archive));
    }
    if (!await matches(archive, model.bytes, model.sha256)) {
      throw new Error(`GigaAM archive checksum mismatch: ${archive}`);
    }
    await run(windows ? 'tar.exe' : 'tar', ['-xf', archive, '-C', staging, ...members], { windowsHide: true });
    if (!await validMembers(staging)) {
      throw new Error('The GigaAM archive did not contain the expected model files.');
    }

    await fs.mkdir(modelDirectory, { recursive: true });
    for (const name of members) {
      await fs.rename(path.join(staging, name), path.join(modelDirectory, name));
    }
    console.log(`Bundled GigaAM model is ready in ${modelDirectory}`);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

prepare().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
