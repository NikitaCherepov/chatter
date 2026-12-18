import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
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
  const botStore = new LocalSkills(path.join(root, 'bot'));
  const install = { action: 'install', source: bundle };
  await assert.rejects(botStore.manage('fresh', { ...install, id: randomUUID() }), /skill_changed/);
  await assert.rejects(botStore.manage('fresh', { ...install, id: 'another-skill' }), /skill_changed/);
  const fresh = await botStore.manage('fresh', { ...install, id: name });
  assert.equal(fresh.result.status, 'proposed');
  assert.equal(fresh.proposal.replaceId, undefined);
  assert.equal((await botStore.drafts('fresh')).length, 1);
  assert.deepEqual(await botStore.list('fresh'), []);
  const { proposal } = await botStore.manage('bot', install);
  assert.deepEqual(await botStore.list('bot'), []);
  const [accepted] = await botStore.change('bot', proposal);
  assert.equal(accepted.enabled, true);
  await assert.rejects(botStore.manage('bot', { ...install, id: name }), /skill_changed/);
  await assert.rejects(botStore.manage('bot', install), /skill_changed/);
  assert.equal((await botStore.manage('bot', { ...install, id: accepted.id })).result.status, 'unchanged');
  assert.equal((await botStore.read('bot', { name })).path, 'SKILL.md');
  const [{ id }] = await store.change('a', save);
  assert.equal((await store.read('a', { name })).path, 'SKILL.md');
  await store.change('a', { action: 'toggle', id, enabled: false });
  assert.equal((await store.read('a', { name })).error, 'skill_unavailable');
  await store.change('a', { action: 'toggle', id, enabled: true });
  assert.equal((await new LocalSkills(root).read('a', { name })).path, 'SKILL.md');
  assert.equal((await store.read('b', { name })).error, 'skill_unavailable');
  const active = await store.directory('a', id);
  const draft = (await store.manage('a', { action: 'edit', id })).result;
  assert.notEqual(active, draft.directory);
  const editedFile = path.join(draft.directory, 'references/test.txt');
  await fs.writeFile(editedFile, 'first edit');
  const propose = { action: 'install', draft_id: draft.draft_id };
  const first = (await store.manage('a', propose)).proposal;
  const restarted = new LocalSkills(root);
  assert.equal((await restarted.manage('a', { action: 'edit', id })).result.directory, draft.directory);
  assert.equal((await restarted.drafts('b')).length, 0);
  assert.equal(await fs.readFile(path.join(active, 'references/test.txt'), 'utf8'), text);
  await fs.writeFile(editedFile, 'second edit');
  await assert.rejects(restarted.change('a', first), /skill_changed/);
  const latest = (await restarted.manage('a', propose)).proposal;
  await fs.writeFile(path.join(active, 'references/test.txt'), 'manual change');
  await assert.rejects(restarted.change('a', latest), /skill_changed/);
  await fs.writeFile(path.join(active, 'references/test.txt'), text);
  const [applied] = await restarted.change('a', latest);
  assert.equal(applied.enabled, true);
  assert.equal(applied.id, id);
  assert.equal((await restarted.drafts('a')).length, 0);
  assert.equal((await store.read('a', { name, path: 'references/test.txt' })).text, 'second edit');
  const copy = (await store.manage('a', { action: 'edit', id })).result;
  await store.change('a', { action: 'discard', id: copy.draft_id });
  assert.equal((await store.drafts('a')).length, 0);
  await fs.writeFile(path.join(await store.directory('a', id), 'references/test.txt'), text);
  assert.equal((await store.read('a', { name, path: '../index.json' })).error, 'skill_file_not_found');
  const query = { name, path: 'references/test.txt' };
  const part = await store.read('a', query);
  assert.equal(part.next_offset, 15999);
  assert.equal(part.text + (await store.read('a', { ...query, offset: part.next_offset })).text, text);
  await assert.rejects(store.change('a', save), /skill_changed/);
  await store.change('a', { action: 'toggle', id, enabled: false });
  const [replacement] = await store.change('a', { ...save, replaceId: id });
  assert.equal(replacement.enabled, false);
  await store.change('a', { action: 'delete', id: replacement.id });
  assert.deepEqual(await store.list('a'), []);

  const legacy = path.join(root, createHash('sha256').update('legacy').digest('hex'));
  const oldId = randomUUID();
  await fs.mkdir(legacy);
  await fs.writeFile(path.join(legacy, 'index.json'), JSON.stringify([{ name, description, id: oldId, enabled: true }]));
  await fs.writeFile(path.join(legacy, oldId + '.json'), JSON.stringify(files));
  assert.equal((await store.read('legacy', { name })).text, main.toString());
  assert.equal((await store.list('legacy'))[0].id, oldId);
  assert.equal(await fs.readFile(path.join(await store.directory('legacy', oldId), 'SKILL.md'), 'utf8'), main.toString());

  await fs.writeFile(bundle, zipSync({ 'SKILL.md': main, '../outside': main }));
  await assert.rejects(importSkill(bundle), /skill_invalid/);
  await fs.writeFile(bundle, zipSync({ 'a/SKILL.md': main, 'b/SKILL.md': main }));
  await assert.rejects(importSkill(bundle), /skill_multiple/);
  console.log('PASS skills: migration, import, isolation, resume, stale edits, apply, discard, pagination and archive boundaries');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
