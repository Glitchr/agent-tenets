import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lawLines, normalizeLaw, removedLaws, removedLawsMerge } from '../../../skills/agent-docs/kit/lib/laws.mjs';
import { DEFAULT_CONFIG } from '../../../skills/agent-docs/kit/lib/config.mjs';
import { sections, frontmatter, matchGlob } from '../../../skills/agent-docs/kit/lib/text.mjs';

const config = { ...structuredClone(DEFAULT_CONFIG), lawSections: ['Critical rules'] };
const hubText = [
  '# Hub', '',
  '## 2. Coding standards', '- not law', '',
  '## 3. Critical rules — apply to ALL code', '- law one', '  - nested not law', '- law  two', '',
  '## 4. Other', '- also not law', '',
].join('\n');

test('hub law lines come only from lawSections headings, top-level bullets', () => {
  assert.deepEqual([...lawLines({ hubText, dirFiles: {}, config })].sort(), ['law one', 'law two']);
});

test('whitespace is normalized', () => {
  const a = lawLines({ hubText: '## Critical rules\n- a  b\n', dirFiles: {}, config });
  const b = lawLines({ hubText: '## Critical rules\n- a b\n', dirFiles: {}, config });
  assert.deepEqual([...a], [...b]);
  assert.equal(normalizeLaw('-   a \t b  '), 'a b');
});

test('directory files contribute every top-level bullet', () => {
  const s = lawLines({ hubText: '', dirFiles: { 'supabase/AGENTS.md': '# x\n- trap one\n  - nested\n- trap two\n' }, config });
  assert.deepEqual([...s].sort(), ['trap one', 'trap two']);
});

test('removedLaws catches a swap and ignores a move to a directory file', () => {
  assert.deepEqual(removedLaws(new Set(['a', 'b']), new Set(['b', 'c'])), ['a']);
  const before = lawLines({ hubText, dirFiles: {}, config });
  const after = lawLines({
    hubText: hubText.replace('- law one\n', ''),
    dirFiles: { 'supabase/AGENTS.md': '- law one\n' },
    config,
  });
  assert.deepEqual(removedLaws(before, after), []);
});

test('removedLawsMerge: a line every parent had and the result lacks', () => {
  const s = (...l) => new Set(l);
  assert.deepEqual(removedLawsMerge([s('a', 'b'), s('a', 'b'), s('a', 'b')], s('a')), ['b']);
  assert.deepEqual(removedLawsMerge([s('a', 'b'), s('a')], s('a')), []);
  assert.deepEqual(removedLawsMerge([new Set(['a']), new Set(['b'])], new Set()), []);
  assert.deepEqual(removedLawsMerge([new Set(['a']), new Set(['a'])], new Set()), ['a']);
});

test('sections splits by heading with level and body', () => {
  const s = sections('pre\n# A\nx\n## B\ny\n');
  assert.deepEqual(s.map((x) => [x.heading, x.level]), [['A', 1], ['B', 2]]);
  assert.equal(s[0].body, 'x\n');
});

test('frontmatter parses scalars, flow lists and block lists', () => {
  const md = '---\ntitle: T\npaths: [a/**, "b.md"]\ncovers:\n  - x/*.ts\n  - y\nn: 3\n---\nbody\n';
  const { data, body } = frontmatter(md);
  assert.equal(body, 'body\n');
  assert.deepEqual(data, { title: 'T', paths: ['a/**', 'b.md'], covers: ['x/*.ts', 'y'], n: 3 });
  assert.deepEqual(frontmatter('no fm\n'), { data: null, body: 'no fm\n' });
});

test('matchGlob handles **, *, ?', () => {
  assert.ok(matchGlob('a/node_modules/b/c.js', '**/node_modules/**'));
  assert.ok(matchGlob('node_modules/c.js', '**/node_modules/**'));
  assert.ok(matchGlob('supabase/migrations/x.sql', 'supabase/**'));
  assert.ok(matchGlob('README.md', '*.md'));
  assert.ok(!matchGlob('docs/README.md', '*.md'));
  assert.ok(matchGlob('a1', 'a?'));
  assert.ok(!matchGlob('a/b', 'a?'));
});

test('frontmatter closes only on a line that is exactly ---', () => {
  const r = frontmatter('---\nk: v\n---x\nmore\n---\nb');
  assert.deepEqual(r.data, { k: 'v' });
  assert.equal(r.body, 'b');
  assert.deepEqual(frontmatter('---\r\nk: v\r\n---\r\nb\r\n'), { data: { k: 'v' }, body: 'b\n' });
  assert.deepEqual(frontmatter('---\nk: v\n---').data, { k: 'v' });
});

test('a wrapped law bullet is one law line, and tail edits are seen', () => {
  const h = (tail) => `## Critical rules\n- first part\n  ${tail}\n- other\n`;
  const a = lawLines({ hubText: h('tail one'), dirFiles: {}, config });
  assert.deepEqual([...a].sort(), ['first part tail one', 'other']);
  const b = lawLines({ hubText: h('tail two'), dirFiles: {}, config });
  assert.deepEqual(removedLaws(a, b), ['first part tail one']);
});

test('nested bullets and blank-separated text are not appended to a law bullet', () => {
  const t = '## Critical rules\n- law\n  - nested\n  continuation?\n\n  after blank\n- next\n';
  assert.deepEqual([...lawLines({ hubText: t, dirFiles: {}, config })].sort(), ['law', 'next']);
});

test('sub-headings under a law heading are law; the next sibling heading ends it', () => {
  const t = '## 3. Critical rules — x\n- a\n### Group\n- b\n## 4. Other\n- c\n';
  assert.deepEqual([...lawLines({ hubText: t, dirFiles: {}, config })].sort(), ['a', 'b']);
});
