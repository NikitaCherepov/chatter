import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import express from 'express';
import sharp from 'sharp';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-themes-'));
process.env.API_DB_PATH = path.join(dir, 'test.sqlite');
process.env.UPLOADS_DIR = path.join(dir, 'uploads');
process.env.API_JWT_SECRET = randomUUID();
// Load the CommonJS services after setting the isolated database path.
const require = createRequire(import.meta.url);
const { db } = require('../src/db.js');
const { runMigrations } = require('../src/services/migrations.js');
const { newAppearance } = require('../src/services/appearance-schema.js');
const { registerThemeLibraryRoutes } = require('../src/services/theme-library-routes.js');
const { themeLimits } = require('../src/services/theme-library.js');
const { authMiddleware, issueAuthTokens } = require('../src/auth.js');
runMigrations();
db.exec("INSERT INTO users (id, name) VALUES (10, 'A'), (11, 'B')");
const app = express();
app.use(express.json(), authMiddleware);
registerThemeLibraryRoutes(app, req => req.authUserId);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const url = 'http://127.0.0.1:' + (server.address() as any).port + '/api/v1/themes';
  const client = (user: number) => {
    const token = issueAuthTokens(user).access_token;
    return async (path = '', method = 'GET', body?: Uint8Array | boolean, status = 200) => {
      const json = typeof body === 'boolean';
      const response = await fetch(url + path, { method, headers: {
        Authorization: 'Bearer ' + token, 'Content-Type': json ? 'application/json' : 'application/zip',
      }, body: json ? JSON.stringify({ publish: body }) : body });
      assert.equal(response.status, status, method + ' ' + path + ' → ' + response.status);
      if (response.headers.get('content-type')?.includes('zip')) return new Uint8Array(await response.arrayBuffer());
      return response.json();
    };
  };
  const a = client(10), b = client(11);
  const zip = (name: string, extra = {}) => zipSync({
    'theme.json': strToU8(JSON.stringify({ ...newAppearance('test'), name })), ...extra,
  });
  const cover = await sharp({ create: { width: 360, height: 216, channels: 3, background: '#123456' } }).webp().toBuffer();
  const dependencies = { clsx: '2.1.1' };
  const fontPath = 'assets/fonts/pixel.woff2';
  const fontBytes = strToU8('wOF2');
  const first = zip('First', {
    'theme.json': strToU8(JSON.stringify({ ...newAppearance('test'), name: 'First',
      shell: { version: 1, language: 'tsx', entry: 'App.tsx', scope: 'workspace' } })),
    'App.tsx': strToU8("import clsx from 'clsx'; export default () => <main className={clsx('test')} />;"),
    'package.json': strToU8(JSON.stringify({ dependencies, description: 'private details' })),
    'README.md': strToU8('private details'), 'preview.webp': cover,
    [fontPath]: fontBytes,
  });
  assert.equal((await fetch(url)).status, 401);
  const { setThemeStorageMiB } = require('../src/services/theme-quota.js');
  setThemeStorageMiB(1);
  assert.equal((await a()).limits.bytes, 1024 ** 2);
  assert.equal((await a('', 'POST', new Uint8Array(1024 ** 2 + 1), 409)).error, 'theme_quota');
  setThemeStorageMiB(100);
  await a('/widgets', 'POST', zip('No widget code'), 400);
  const widget = await a('/widgets', 'POST', first);
  const widgetPath = '/' + widget.version;
  assert.equal((await a('?kind=widget')).usage.bytes, first.length);
  assert.deepEqual((await a('?kind=shell')).items, []);
  assert.deepEqual((await a()).items, []);
  await b(widgetPath, 'GET', undefined, 404);
  db.exec("UPDATE users SET name = NULL WHERE id = 10");
  assert.equal((await a(widgetPath, 'PATCH', true, 400)).error, 'theme_author_required');
  db.exec("UPDATE users SET name = 'A' WHERE id = 10");
  await a(widgetPath, 'PATCH', true);
  const [publishedWidget] = (await b('?scope=catalog&kind=widget')).items;
  assert.equal(publishedWidget.author, 'A');
  assert.match(publishedWidget.preview.cover, /^data:image\/webp/);
  assert.deepEqual(await b(widgetPath), first);
  await a(widgetPath, 'PUT', first, 409);
  const newer = await a('/widgets' + widgetPath, 'PUT', first);
  assert.equal((await b('?scope=catalog&kind=widget')).items[0].version, widget.version);
  await a('/' + newer.version, 'DELETE');
  await b(widgetPath, 'GET', undefined, 404);
  const wallpaper = { id: 'shore', name: 'Shore', wallpaper: true };
  const picture = { ...wallpaper, background: { type: 'image', image: 'assets/shore.webp' } };
  const still = zipSync({ 'theme.json': strToU8(JSON.stringify(picture)), 'assets/shore.webp': cover, 'preview.webp': cover });
  const live = zipSync({ 'theme.json': strToU8(JSON.stringify(wallpaper)), 'README.md': strToU8('private details'),
    'effects.tsx': strToU8("export { DesktopWallpaper } from './scene'"),
    'scene.tsx': strToU8('export function DesktopWallpaper() { return <div/> }') });
  const moving = zipSync({ 'theme.json': strToU8(JSON.stringify({
    ...wallpaper, background: { type: 'video', image: 'assets/surf.webm' },
  })), 'assets/surf.webm': [new Uint8Array(1024), { level: 0 }] });
  await a('/wallpapers', 'POST', first, 400);
  await a('/wallpapers', 'POST', zip('No flag'), 400);
  await a('/wallpapers', 'POST', zipSync({ 'theme.json': strToU8(JSON.stringify(wallpaper)) }), 400);
  await a('/wallpapers', 'POST', zipSync({ 'theme.json': strToU8(JSON.stringify(picture)) }), 400);
  await a('', 'POST', live, 400);
  await a('/widgets', 'POST', still, 400);
  const normal = await a('', 'POST', first);
  await a('/wallpapers/' + normal.version, 'PUT', still, 409);
  await a('/' + normal.version, 'DELETE');
  const art = await a('/wallpapers', 'POST', still);
  const artPath = '/' + art.version;
  const artVersions = '/versions?ids=' + art.id;
  assert.deepEqual((await a('?kind=appearance')).items, []);
  assert.deepEqual((await a('?kind=widget')).items, []);
  assert.deepEqual((await a()).items, []);
  assert.equal((await a('?kind=wallpaper')).usage.bytes, still.length);
  assert.deepEqual(await b(artVersions), []);
  await b(artPath, 'GET', undefined, 404);
  await b(artPath, 'PATCH', true, 409);
  await b('/wallpapers' + artPath, 'PUT', live, 409);
  await a(artPath, 'PUT', zip('Overwrite'), 409);
  await a('/widgets' + artPath, 'PUT', first, 409);
  await a(artPath, 'PATCH', true);
  const catalog = '?scope=catalog&kind=wallpaper';
  const [published] = (await b(catalog)).items;
  assert.equal(published.preview.wallpaper, true);
  assert.match(published.preview.cover, /^data:image\/webp/);
  assert.equal(published.preview.background.image, '');
  assert.deepEqual((await b('?scope=catalog')).items, []);
  assert.deepEqual(await b(artPath), still);
  const edited = await a('/wallpapers' + artPath, 'PUT', live);
  assert.equal((await a(artVersions))[0].hasEffectCode, 1);
  assert.equal((await b(artVersions))[0].wallpaper, 1);
  assert.equal((await b(artVersions))[0].hasEffectCode, null);
  assert.equal((await b(catalog)).items[0].version, art.version);
  assert.equal((await a('?kind=wallpaper')).usage.bytes, still.length + live.length);
  await b('/' + edited.version, 'GET', undefined, 404);
  const publishArt = '/wallpapers/' + edited.version + '/publication/' + art.version;
  await b(publishArt, 'PUT', moving, 409);
  const filmArt = await a(publishArt, 'PUT', moving);
  await a(publishArt, 'PUT', moving, 409);
  await b(artPath, 'GET', undefined, 404);
  assert.equal((await b(catalog)).items[0].preview.video, true);
  assert.deepEqual(await b('/' + filmArt.version), moving);
  await a('/' + filmArt.version, 'PATCH', false);
  await b('/' + filmArt.version, 'GET', undefined, 404);
  await a('/' + filmArt.version, 'DELETE');
  assert.equal((await a('?kind=wallpaper')).usage.bytes, 0);
  const archive = themeLimits.archive;
  themeLimits.archive = 20 * 1024 ** 2;
  assert.equal((await a('', 'POST', new Uint8Array(themeLimits.archive + 1), 413)).error, 'theme_oversize');
  themeLimits.archive = archive;
  const movie = newAppearance('city');
  movie.fonts = { Pixel: fontPath };
  movie.typography.uiFont = 'Pixel';
  movie.background = { ...movie.background, type: 'video', image: 'assets/city.mp4' };
  const film = zipSync({ 'theme.json': strToU8(JSON.stringify(movie)),
    [fontPath]: fontBytes,
    'assets/city.mp4': [new Uint8Array(1024), { level: 0 }] });
  const uploaded = await a('', 'POST', film);
  const filmPath = '/' + uploaded.version;
  await a(filmPath, 'PATCH', true);
  assert.deepEqual(await b(filmPath), film);
  const videoPreview = (await b('?scope=catalog')).items[0].preview;
  assert.equal(videoPreview.video, true);
  assert.equal(videoPreview.fonts, undefined);
  assert.equal(videoPreview.background.image, '');
  await a(filmPath, 'DELETE');
  const seasonal = {
    'theme.json': strToU8(JSON.stringify({ ...movie, backgroundDark: { ...movie.background, image: 'assets/night.webm' },
      effects: [{ type: 'particles', image: 'assets/leaf.webp' }], animations: { userMessage: { effect: 'pixels' } } })),
    'styles.css': strToU8('.message-user::before { background-image: url("assets/leaf.webp"); width: 28px; }'),
    [fontPath]: fontBytes, 'assets/leaf.webp': cover,
    'assets/city.mp4': [new Uint8Array(1024), { level: 0 }] as [Uint8Array, { level: 0 }],
    'assets/night.webm': [new Uint8Array(2048), { level: 0 }] as [Uint8Array, { level: 0 }],
  };
  const dayNight = zipSync(seasonal);
  const dayPath = '/' + (await a('', 'POST', dayNight)).version;
  await a(dayPath, 'PATCH', true);
  assert.deepEqual(await b(dayPath), dayNight);
  await a(dayPath, 'DELETE');
  await a('', 'POST', zipSync({ ...seasonal, 'assets/other.mp4': [new Uint8Array(512), { level: 0 }] }), 400);
  const { 'assets/leaf.webp': removed, ...missingLeaf } = seasonal;
  await a('', 'POST', zipSync(missingLeaf), 400);
  const imageTheme = { ...movie, background: { ...movie.background, type: 'image', image: 'assets/city.webp' } };
  const withImage = {
    'theme.json': strToU8(JSON.stringify(imageTheme)), 'assets/city.webp': cover,
  };
  const imageBundle = zipSync({ ...withImage, [fontPath]: fontBytes });
  const imagePath = '/' + (await a('', 'POST', imageBundle)).version;
  assert.deepEqual(await a(imagePath), imageBundle);
  await a(imagePath, 'DELETE');
  await a('', 'POST', zipSync(withImage), 400);
  await a('', 'POST', zipSync({ ...withImage, [fontPath]: fontBytes, 'assets/extra.ttf': fontBytes }), 400);
  await a('', 'POST', zip('Unreferenced', { 'assets/private.mp4': new Uint8Array(8) }), 400);
  await a('', 'POST', zip('Invalid', { '../x.js': strToU8('bad') }), 400);
  await a('', 'POST', zip('Invalid CSS', { 'styles.css': strToU8('.composer { background: url(https://example.org); }') }), 400);
  await a('', 'POST', zip('Invalid selector', { 'styles.css': strToU8('body { color: #fff; }') }), 400);
  const { id, version } = await a('', 'POST', first);
  const versions = '/versions?ids=' + id + ',' + randomUUID();
  await b('/versions?ids=' + Array(65).fill(id).join(','), 'GET', undefined, 400);
  assert.deepEqual(await b(versions), []);
  assert.deepEqual(await a(versions), [{ id, version, published: null, language: 'tsx', hasEffectCode: null }]);
  assert.deepEqual((await a()).items[0].preview.dependencies, dependencies);
  assert.equal((await a('?kind=shell')).items[0].version, version);
  assert.deepEqual((await a('?kind=appearance')).items, []);
  await a('?kind=other', 'GET', undefined, 400);
  const path = '/' + version;
  await b(path, 'GET', undefined, 404);
  await b(path, 'DELETE', undefined, 409);
  await b(path, 'PATCH', true, 409);
  await b(path, 'PUT', zip('Overwrite'), 409);
  assert.deepEqual((await b()).items, []);
  assert.deepEqual((await b('?scope=catalog')).items, []);
  db.exec("UPDATE users SET name = '  ' WHERE id = 10");
  assert.equal((await a(path, 'PATCH', true, 400)).error, 'theme_author_required');
  db.exec("UPDATE users SET name = 'A' WHERE id = 10");
  await a(path, 'PATCH', true);
  assert.match((await b('?scope=catalog')).items[0].preview.cover, /^data:image\/webp;base64,/);
  assert.equal((await a()).usage.bytes, first.length);
  assert(!JSON.stringify(await b('?scope=catalog')).includes('private details'));
  const next = zip('Second', {
    'styles.css': strToU8('.chat-item.active { border-left: 3px solid #ffc9ee; }'),
    'effects.tsx': strToU8("export { default } from './layers/Snow'"),
    'layers/Snow.tsx': strToU8('export default function Snow(){return null}'),
  });
  const nextPath = '/' + (await a(path, 'PUT', next)).version;
  assert.deepEqual(await a(versions), [{ id, version: nextPath.slice(1), published: version, language: null, hasEffectCode: 1 }]);
  assert.deepEqual(await b(versions), [{ id, version, published: version, language: 'tsx', hasEffectCode: null }]);
  assert.equal((await a()).items[0].preview.hasEffectCode, true);
  await a(path, 'PUT', first, 409);
  assert.equal((await a()).usage.bytes, first.length + next.length);
  assert.equal((await b('?scope=catalog')).items[0].name, 'First');
  assert.equal((await b('?scope=catalog&kind=shell')).items[0].name, 'First');
  assert.deepEqual((await b('?scope=catalog&kind=appearance')).items, []);
  assert.equal((await a('?kind=appearance')).items.length, 1);
  assert.deepEqual((await a('?kind=shell')).items, []);
  assert.deepEqual((await b('?scope=catalog')).items[0].preview.dependencies, dependencies);
  assert.deepEqual((await a()).items[0].preview.dependencies, {});
  assert.deepEqual(await b(path), first);
  await b(nextPath, 'GET', undefined, 404);
  await a(nextPath, 'PATCH', true);
  assert.deepEqual(await b(versions), await a(versions));
  assert.equal((await b('?scope=catalog')).items[0].preview.hasEffectCode, true);
  assert.deepEqual((await b('?scope=catalog')).items[0].preview.dependencies, {});
  await b(path, 'GET', undefined, 404);
  assert.equal((await a()).usage.bytes, next.length);
  assert.deepEqual(await b(nextPath), next);
  await a(nextPath, 'PATCH', false);
  await b(nextPath, 'GET', undefined, 404);
  const limit = themeLimits.bytes;
  Object.defineProperty(themeLimits, 'bytes', { value: limit, writable: true });
  themeLimits.bytes = next.length;
  await a(nextPath, 'PUT', first, 409);
  assert.deepEqual(await a(nextPath), next);
  themeLimits.bytes = limit;
  await a(nextPath, 'DELETE');
  assert.deepEqual(await b(versions), []);
  assert.equal((await a()).usage.bytes, 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM theme_versions').pluck().get(), 0);
  const shared = await a('', 'POST', first);
  const sharedPath = '/' + shared.version;
  const quick = sharedPath + '/publication/' + shared.version;
  await a(quick, 'PUT', first, 409);
  await a(sharedPath, 'PATCH', true);
  await b(quick, 'PUT', first, 409);
  themeLimits.bytes = first.length - 1;
  await a(quick, 'PUT', first, 409);
  assert.deepEqual(await b(sharedPath), first);
  themeLimits.bytes = first.length;
  const updated = await a(quick, 'PUT', first);
  assert.equal(updated.id, shared.id);
  assert.equal((await a()).items[0].version, updated.version);
  assert.equal((await b('?scope=catalog')).items[0].version, updated.version);
  await a(quick, 'PUT', first, 409);
  await a('/' + updated.version, 'PATCH', false);
  await a('/' + updated.version + '/publication/' + updated.version, 'PUT', first, 409);
  assert.deepEqual((await b('?scope=catalog')).items, []);
  await a('/' + updated.version, 'DELETE');
  themeLimits.bytes = limit;
  for (let i = 0; i < 10; i++) {
    const item = await a('', 'POST', zip('Theme ' + i));
    await a('/' + item.version, 'PATCH', true);
  }
  const extra = await a('', 'POST', next);
  await a('/' + extra.version, 'PATCH', true);
  assert.equal((await b('?scope=catalog')).items.length, 11);
  db.prepare('DELETE FROM users WHERE id = ?').run(10);
  assert.equal(db.prepare('SELECT COUNT(*) FROM theme_versions').pluck().get(), 0);
  console.log('Theme library: themes, shells, widgets and wallpapers, private access, publish, replace, revoke, quotas and cleanup passed');
} finally {
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
