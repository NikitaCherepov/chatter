import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ThemeThumbnailCache, thumbnailIdentity } = require('../src/main/theme-thumbnail-cache.ts');
const { thumbnailPreviewInput } = require('../src/main/theme-thumbnail-input.ts');
const { InteractivePreviews } = require('../src/main/interactive-preview.ts');
const { newAppearance } = require('../src/main/appearance-schema.ts');
const profile = newAppearance('before');
const project = { entry: 'index.html', files: { 'index.html': '<main>test</main>' } };
const { key } = thumbnailIdentity(profile, 'dark');
const styled = { ...profile, styles: '.dark .composer { border: 2px solid #ffc690; }' };
assert.notEqual(thumbnailIdentity(styled, 'dark').key, key);
assert.match(thumbnailPreviewInput(styled, 'dark').project.files['index.html'], /border:2px solid #ffc690/);
assert.doesNotMatch(thumbnailPreviewInput(styled, 'light').project.files['index.html'], /#ffc690/);
assert.equal(thumbnailIdentity({ ...profile, name: 'New name', id: 'after', revision: 3, readme: 'changed' }, 'dark').key, key);
assert.notEqual(thumbnailIdentity(profile, 'light').key, key);
assert.notEqual(thumbnailIdentity({ ...profile, geometry: { ...profile.geometry, radius: 5 } }, 'dark').key, key);
assert.throws(() => thumbnailIdentity(profile, '../mode'));

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-gallery-cache-'));
try {
  const cache = new ThemeThumbnailCache(directory);
  const webp = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAiJaQAA3AA/v050AA=', 'base64');
  assert.equal(await cache.read(key), null);
  assert.equal(cache.write(key, Buffer.from([255, 216, 255, 217])), null);
  assert.equal(cache.write(key, Buffer.alloc(300_000)), null);
  const url = 'data:image/webp;base64,' + webp.toString('base64');
  assert.equal(cache.write(key, webp), url);
  assert.equal(await new ThemeThumbnailCache(directory).read(key), url);
  assert.deepEqual(fs.readFileSync(path.join(directory, key + '.webp')), webp);
  await assert.rejects(() => cache.read('../outside'));
  for (let i = 0; i < 130; ++i) cache.write(i.toString(16).padStart(64, '0'), webp);
  assert.equal(fs.readdirSync(directory).length, 128);

  const owner = { isDestroyed: () => false };
  let captures = 0;
  const image = { isEmpty: () => false, getSize: () => ({ width: 800, height: 480 }), resize: () => image, toDataURL: () => 'data:image/png;base64,fixture' };
  const contents = { isDestroyed: () => false, executeJavaScriptInIsolatedWorld: async (_id: number, scripts: {code: string}[]) => scripts[0].code.includes('canvas.toDataURL') ? url : true, capturePage: async () => { captures++; return image; } };
  const previews = new InteractivePreviews();
  const entry = { owner, sample: true, ready: true, thumbnail: { key, mode: 'dark', project }, view: { webContents: contents } };
  previews.entries.set('sample', entry);
  const capture = () => previews.snapshotThumbnail(owner, 'sample', key, 'dark', project);
  assert.equal(await previews.snapshotThumbnail({}, 'sample', key, 'dark', project), null);
  assert.equal(await previews.snapshotThumbnail(owner, 'sample', key, 'light', project), null);
  assert.equal(await previews.snapshotThumbnail(owner, 'sample', key, 'dark', { ...project, entry: 'other.html' }), null);
  assert.equal(await previews.snapshotThumbnail(owner, 'sample', 'other', 'dark', project), null);
  previews.entries.set('sample', { ...entry, thumbnail: undefined });
  assert.equal(await capture(), null);
  previews.entries.set('sample', { ...entry, sample: false });
  assert.equal(await capture(), null);
  assert.equal(captures, 0);
  previews.entries.set('sample', entry);
  assert.deepEqual(await capture(), webp);
  contents.capturePage = async () => { previews.entries.delete('sample'); return image; };
  assert.equal(await capture(), null, 'discard capture if preview stopped during read');
  console.log('PASS theme thumbnail content identity, bounded local cache and sender/sample checks around capture');
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
