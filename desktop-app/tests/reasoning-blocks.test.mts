import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const { isPlainReasoning, reasoningPages }: typeof import('../src/renderer/lib/reasoning-blocks.ts') =
  createRequire(import.meta.url)('../src/renderer/lib/reasoning-blocks.ts');

const intro = 'Paragraph. '.repeat(130) + '\n\n';

test('reasoning reuses completed pages and keeps the unfinished fence intact', () => {
  const code = '~~~js\n' + 'const value = 42;\n\n'.repeat(100);
  const initial = reasoningPages(intro + code);
  assert.deepEqual(initial.blocks.map(b => b.text), [intro, code]);
  const next = reasoningPages(initial.source + '~~~\n\nDone.', initial);
  assert.equal(next.blocks[0], initial.blocks[0]);
  assert.deepEqual(next.blocks.map(b => b.text), [intro, code + '~~~\n\n', 'Done.']);
  assert.equal(reasoningPages(next.source, next), next);
  assert.equal(reasoningPages('Edited', next).blocks.length, 1);
});

test('loose lists and tables stay together, shared definitions and layouts stay in one document', () => {
  const list = '- first\n\n' + '- item\n\n'.repeat(200) + '- last';
  const table = '| A | B |\n|---|---|\n' + '| 1 | 2 |\n'.repeat(180);
  const text = intro + list + '\n\n' + table + '\nEnd';
  const { blocks } = reasoningPages(text.replaceAll('\n', '\r\n'));
  assert.equal(blocks.map(b => b.text).join(''), text);
  assert.ok(blocks.some(b => b.text.includes(list)));
  assert.ok(blocks.some(b => b.text.includes(table)));
  for (const suffix of ['[ref]: https://example.com', '<box>\n\nbody\n\n</box>', '![Image](/file "layout:side")']) {
    assert.equal(reasoningPages(intro + suffix).blocks.length, 1);
  }
});

test('plain text shortcut excludes autolinks, numbered lists and Markdown', () => {
  const text = 'Большой абзац. '.repeat(400);
  assert.ok(isPlainReasoning(text));
  for (const start of ['1. ', 'www.example.org ', '**Bold** ', '    ']) assert.ok(!isPlainReasoning(start + text));
});
