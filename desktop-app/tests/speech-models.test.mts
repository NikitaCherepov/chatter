import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { OptionalSpeechModel, SpeechModels as SpeechModelsType } from '../src/main/speech-models';

const { SpeechModels } = createRequire(import.meta.url)('../src/main/speech-models.ts') as {
  SpeechModels: typeof SpeechModelsType;
};
const raw = 'Whisper model';
const bundledFile = 'bundled model';
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
type Download = ConstructorParameters<typeof SpeechModels>[2];

function kittenSpec(id: string) {
  return {
    directory: id, url: `https://example.test/${id}/`, bytes: 8,
    files: { 'model.onnx': 5, 'g2p/dictionary': 3 },
    fileHashes: { 'model.onnx': sha256('model'), 'g2p/dictionary': sha256('abc') },
  };
}

async function fixture(t: TestContext, download: Download, archive = Buffer.alloc(0)) {
  const tmp = await fs.mkdtemp(join(tmpdir(), 'chatter-speech-models-test-'));
  const root = join(tmp, 'optional');
  const bundled = join(tmp, 'bundled');
  const models = new SpeechModels(root, bundled, download, {
    kitten: kittenSpec('kitten'),
    piper: kittenSpec('piper'),
    'kitten-nano': kittenSpec('kitten-nano'),
    'kitten-pico': kittenSpec('kitten-pico'),
    gigaam: {
      directory: 'gigaam', url: 'https://example.test/bundled',
      bytes: bundledFile.length, sha256: sha256(bundledFile), files: { 'step.onnx': bundledFile.length },
    },
    local: {
      directory: 'whisper', url: 'https://example.test/whisper',
      bytes: raw.length, sha256: sha256(raw), files: { 'model.bin': raw.length },
    },
    'gigaam-multi': {
      directory: 'multilingual', url: 'https://example.test/multilingual',
      bytes: archive.length, sha256: sha256(archive), archive: 'tar', files: { 'pieces.txt': 6, 'step.onnx': 5 },
    },
  });
  t.after(async () => {
    await models.close();
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  });
  return { models, root };
}

test('shutdown waits for download cleanup and preserves installed packages', { timeout: 5000 }, async t => {
  let started!: () => void;
  const downloading = new Promise<void>(resolve => { started = resolve; });
  const { models, root } = await fixture(t, async (url, { signal }) => {
    if (url.endsWith('whisper')) return new Response(raw);
    started();
    return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  await models.change('local', 'install');
  const cancelled = assert.rejects(models.change('kitten', 'install'), /speech_download_cancelled/);
  await downloading;
  await models.close();
  assert.equal(models.packageStatus('kitten').downloading, false);
  assert.deepEqual(await fs.readdir(root), ['whisper']);
  assert.equal(await fs.readFile(join(root, 'whisper', 'model.bin'), 'utf8'), raw);
  await cancelled;
});

test('cancellation reports progress, clears staging and allows retry', { timeout: 5000 }, async t => {
  const bytes = new TextEncoder().encode(raw);
  let downloads = 0;
  let downloadSignal: AbortSignal | undefined;
  const { models, root } = await fixture(t, async (_url, { signal }) => {
    downloadSignal = signal;
    downloads++;
    if (downloads > 1) return new Response(raw);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 3));
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    }));
  });
  const installing = models.change('local', 'install');
  const cancelled = assert.rejects(installing, /speech_download_cancelled/);
  try {
    for (let i = 0; i < 100 && models.status().local.received === 0; i++) await delay(10);
    assert.deepEqual(models.status().local, {
      installed: false, bundled: false, downloading: true, received: 3, total: raw.length,
    });
    assert.match((await fs.readdir(root))[0], /^\.install-local-/);
    await assert.rejects(models.change('local', 'remove'), /speech_model_busy/);
    const duplicate = assert.rejects(models.change('local', 'install'), /speech_download_cancelled/);
    await models.change('local', 'cancel');
    await duplicate;
  } finally {
    await models.change('local', 'cancel');
    await cancelled;
  }
  assert.equal(downloads, 1);
  assert.equal(downloadSignal?.aborted, true);
  assert.equal(models.status().local.downloading, false);
  assert.equal(models.status().local.received, 0);
  assert.deepEqual(await fs.readdir(root), []);

  await models.change('local', 'install');
  assert.equal(downloads, 2);
  assert.equal(await fs.readFile(join(models.directory('local'), 'model.bin'), 'utf8'), raw);
  assert.equal(models.available('local'), true);
});

test('a multi-file voice package only becomes selectable when every file verifies', async t => {
  let dictionary = 'bad';
  const { root, models } = await fixture(t, async url => {
    if (url === 'https://example.test/kitten/model.onnx') return new Response('model');
    assert.equal(url, 'https://example.test/kitten/g2p/dictionary');
    assert.equal(models.packageStatus('kitten').received, 5);
    assert.equal(models.available('kitten'), false);
    return new Response(dictionary);
  });
  await assert.rejects(models.change('kitten', 'install'), /checksum/);
  assert.deepEqual(await fs.readdir(root), []);
  dictionary = 'abc';
  await models.change('kitten', 'install');
  assert.equal(await fs.readFile(join(models.directory('kitten'), 'g2p/dictionary'), 'utf8'), dictionary);
  assert.equal(models.packageStatus('kitten').installed, true);
  assert.equal('kitten' in models.status(), false);
  const release = models.retain('kitten');
  await assert.rejects(models.change('kitten', 'remove'), /speech_model_in_use/);
  release();
  await models.change('kitten', 'remove');
  assert.equal(models.available('kitten'), false);
});

test('a same-size corrupt download errors without persisting any files', async t => {
  const { models, root } = await fixture(t, async () => new Response('!'.repeat(raw.length)));
  await assert.rejects(models.change('local', 'install'), /Model checksum mismatch/);
  assert.equal(models.status().local.installed, false);
  assert.equal(models.status().local.downloading, false);
  assert.deepEqual(await fs.readdir(root), []);
});

test('archives extract only manifest members and active leases block removal', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'chatter-speech-models-archive-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const archivePath = join(directory, 'fixture.tar');
  await fs.writeFile(join(directory, 'pieces.txt'), 'pieces');
  await fs.writeFile(join(directory, 'step.onnx'), 'model');
  await fs.writeFile(join(directory, 'extra.txt'), 'extra');
  await promisify(execFile)(process.platform === 'win32' ? 'tar.exe' : 'tar',
    ['-cf', archivePath, '-C', directory, 'pieces.txt', 'step.onnx', 'extra.txt']);
  const archive = await fs.readFile(archivePath);
  const { models } = await fixture(t, async url => {
    assert.equal(url, 'https://example.test/multilingual');
    return new Response(new Uint8Array(archive));
  }, archive);
  const id = 'gigaam-multi';
  await models.change(id, 'install');
  assert.deepEqual((await fs.readdir(models.directory(id))).sort(), ['pieces.txt', 'step.onnx']);
  const releaseFirst = models.retain(id);
  const releaseLast = models.retain(id);
  assert.equal(models.available(id), true);
  await assert.rejects(models.change(id, 'remove'), /speech_model_in_use/);
  releaseFirst();
  releaseFirst();
  await assert.rejects(models.change(id, 'remove'), /speech_model_in_use/);
  releaseLast();
  let unloaded = 0;
  const removing = models.change(id, 'remove', () => { unloaded++; });
  assert.equal(models.available(id), false);
  await assert.rejects(models.change(id, 'install'), /speech_model_busy/);
  await removing;
  assert.equal(unloaded, 1);
  assert.equal(models.status()[id].installed, false);
  await assert.rejects(fs.stat(models.directory(id)), { code: 'ENOENT' });
  await models.change(id, 'install');
  assert.equal(await fs.readFile(join(models.directory(id), 'step.onnx'), 'utf8'), 'model');
});

test('bundled model is available from resources and rejects lifecycle changes', async t => {
  const { models } = await fixture(t, async () => assert.fail('Unexpected bundled-model download'));
  const directory = models.directory('gigaam');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(join(directory, 'step.onnx'), bundledFile);
  assert.equal(models.available('gigaam'), true);
  assert.equal(models.status().gigaam.bundled, true);
  const invalidOptionalId = 'gigaam' as OptionalSpeechModel;
  for (const action of ['install', 'remove', 'cancel'] as const) {
    await assert.rejects(models.change(invalidOptionalId, action), /invalid_speech_model/);
  }
  assert.equal(await fs.readFile(join(directory, 'step.onnx'), 'utf8'), bundledFile);
});

test('Optional voice models verify and install independent packages with nested files', async t => {
  const requested: string[] = [];
  const { models } = await fixture(t, async url => {
    requested.push(new URL(url).pathname);
    return new Response(url.endsWith('/model.onnx') ? 'model' : 'abc');
  });
  await assert.rejects(models.change('kitten-nano' as never, 'remove'), /invalid_speech_model/);
  const ids = ['kitten', 'piper', 'kitten-pico'] as const;
  for (const id of ids) {
    await models.change(id, 'install');
    assert.equal(models.packageStatus(id).total, 8);
    assert.equal(await fs.readFile(join(models.directory(id), 'g2p', 'dictionary'), 'utf8'), 'abc');
  }
  assert.deepEqual(requested, ids.flatMap(id => [`/${id}/model.onnx`, `/${id}/g2p/dictionary`]));
  await models.change('piper', 'remove');
  assert.equal(models.available('piper'), false);
  assert.equal(models.available('kitten'), true);
  assert.equal(models.available('kitten-pico'), true);
  assert.deepEqual(Object.keys(models.status()), ['gigaam', 'local', 'gigaam-multi']);
});
