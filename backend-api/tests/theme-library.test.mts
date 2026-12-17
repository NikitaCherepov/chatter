import assert from 'node:assert/strict';
import { once } from 'node:events';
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
const { db } = await import('../src/db.js');
const { runMigrations } = await import('../src/services/migrations.js');
const { newAppearance } = await import('../src/services/appearance-schema.js');
const { registerThemeLibraryRoutes } = await import('../src/services/theme-library-routes.js');
const { themeLimits } = await import('../src/services/theme-library.js');
const { authMiddleware, issueAuthTokens } = await import('../src/auth.js');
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
  const first = zip('First', {
    'theme.json': strToU8(JSON.stringify({ ...newAppearance('test'), name: 'First',
      shell: { version: 1, language: 'tsx', entry: 'App.tsx', scope: 'workspace' } })),
    'App.tsx': strToU8("import clsx from 'clsx'; export default () => <main className={clsx('test')} />;"),
    'package.json': strToU8(JSON.stringify({ dependencies, description: 'private details' })),
    'README.md': strToU8('private details'), 'preview.webp': cover,
  });
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await a('', 'POST', new Uint8Array(20 * 1024 * 1024 + 1), 413)).error, 'theme_oversize');
  await a('', 'POST', zip('Invalid', { '../x.js': strToU8('bad') }), 400);
  const { id, version } = await a('', 'POST', first);
  const versions = '/versions?ids=' + id + ',' + randomUUID();
  await b('/versions?ids=' + Array(65).fill(id).join(','), 'GET', undefined, 400);
  assert.deepEqual(await b(versions), []);
  assert.deepEqual(await a(versions), [{ id, version, published: null, language: 'tsx' }]);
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
  await a(path, 'PATCH', true);
  assert.match((await b('?scope=catalog')).items[0].preview.cover, /^data:image\/webp;base64,/);
  assert.equal((await a()).usage.bytes, first.length);
  assert(!JSON.stringify(await b('?scope=catalog')).includes('private details'));
  const next = zip('Second');
  const nextPath = '/' + (await a(path, 'PUT', next)).version;
  assert.deepEqual(await a(versions), [{ id, version: nextPath.slice(1), published: version, language: null }]);
  assert.deepEqual(await b(versions), [{ id, version, published: version, language: 'tsx' }]);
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
  assert.deepEqual((await b('?scope=catalog')).items[0].preview.dependencies, {});
  await b(path, 'GET', undefined, 404);
  assert.equal((await a()).usage.bytes, next.length);
  assert.deepEqual(await b(nextPath), next);
  await a(nextPath, 'PATCH', false);
  await b(nextPath, 'GET', undefined, 404);
  const limit = themeLimits.bytes;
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
  assert.equal((await a('/' + extra.version, 'PATCH', true, 409)).error, 'theme_public_limit');
  assert.equal((await b('?scope=catalog')).items.length, 10);
  db.prepare('DELETE FROM users WHERE id = ?').run(10);
  assert.equal(db.prepare('SELECT COUNT(*) FROM theme_versions').pluck().get(), 0);
  console.log('Theme library: private access, publish, replace, revoke, quotas and cleanup passed');
} finally {
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
