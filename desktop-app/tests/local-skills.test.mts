import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { zipSync } from 'fflate';

const require = createRequire(import.meta.url);
const { LocalSkills } = require('../src/main/local-skills.ts');
const { importSkill } = require('../src/main/skill-package.ts');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'chatter-skill-'));
try {
  const bundle = path.join(root, 'test.skill');
  const main = Buffer.from('---\r\ndescription: >-\r\n  Review\r\n  code\r\n---\r\nRead references/test.txt');
  const text = 'x'.repeat(15999) + '🐝 done';
  await fs.writeFile(bundle, zipSync({
    'review/SKILL.md': main, 'review/references/test.txt': Buffer.from(text),
    'review/.env': Buffer.from('hidden'), 'review/bin': Buffer.from([0, 1]), 'outside.md': main,
  }));
  const { name, description, files } = await importSkill(bundle);
  assert.equal(name, 'review');
  assert.equal(description, 'Review code');
  assert.deepEqual(files.map((file: any) => file.path), ['SKILL.md', 'references/test.txt']);

  const store = new LocalSkills(root);
  const save = { action: 'save', name, files };
  const [{ id }] = await store.change('a', save);
  assert.equal((await store.read('a', { name })).error, 'skill_unavailable');
  await store.change('a', { action: 'toggle', id, enabled: true });
  assert.equal((await new LocalSkills(root).read('a', { name })).path, 'SKILL.md');
  assert.equal((await store.read('b', { name })).error, 'skill_unavailable');
  assert.equal((await store.read('a', { name, path: '../index.json' })).error, 'skill_file_not_found');
  const query = { name, path: 'references/test.txt' };
  const part = await store.read('a', query);
  assert.equal(part.next_offset, 15999);
  assert.equal(part.text + (await store.read('a', { ...query, offset: part.next_offset })).text, text);
  await assert.rejects(store.change('a', save), /skill_changed/);
  const [replacement] = await store.change('a', { ...save, replaceId: id });
  assert.equal(replacement.enabled, false);
  await store.change('a', { action: 'delete', id: replacement.id });
  assert.deepEqual(await store.list('a'), []);

  await fs.writeFile(bundle, zipSync({ 'SKILL.md': main, '../outside': main }));
  await assert.rejects(importSkill(bundle), /skill_invalid/);
  await fs.writeFile(bundle, zipSync({ 'a/SKILL.md': main, 'b/SKILL.md': main }));
  await assert.rejects(importSkill(bundle), /skill_multiple/);
  console.log('PASS local skill imports, scope, opt-in, pagination, replacement and archive boundaries');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
