import { makeTempDir } from '../../kit/testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveLabDir } from '../../../scripts/docs-lab/lib/labdir.mjs';

test('default lab sits beside the repo and the output dir gets an -out suffix', () => {
  const root = resolve(tmpdir(), 'x-repo-root-that-does-not-exist', 'repo');
  const { lab, out } = resolveLabDir(undefined, root);
  assert.equal(lab, resolve(root, '..', '_canary-lab', 'docs'));
  assert.equal(out, `${lab}-out`);
});

test('an explicit lab path is resolved', () => {
  const base = join(tmpdir(), 'docs-lab-explicit-nonexistent');
  assert.equal(resolveLabDir(join(base, 'a'), base).lab, resolve(base, 'a'));
});

test('an existing directory is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'docs-lab-'));
  assert.throws(() => resolveLabDir(dir, dir), /refusing existing/);
});

test('a temp-claude path is refused, whatever the separators and case', () => {
  assert.throws(() => resolveLabDir('C:/Users/x/AppData/Local/Temp/claude/lab', '/r'), /refusing.*temp/);
  assert.throws(() => resolveLabDir('C:\\Users\\x\\AppData\\Local\\TEMP\\Claude\\lab', '/r'), /refusing.*temp/);
  assert.throws(() => resolveLabDir('/tmp/claude/lab', '/r'), /refusing.*temp/);
});

test('an existing <lab>-out directory is refused', () => {
  const base = makeTempDir('docs-lab-out-');
  const lab = join(base, 'lab');
  mkdirSync(`${lab}-out`);
  assert.throws(() => resolveLabDir(lab, base), /refusing existing output/);
});

test('a lab path under a directory holding AGENTS.md, CLAUDE.md, GEMINI.md or .git is refused, naming the file', () => {
  for (const name of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.git']) {
    const base = makeTempDir('docs-lab-anc-');
    const parent = join(base, 'a', 'b');
    mkdirSync(parent, { recursive: true });
    if (name === '.git') mkdirSync(join(base, name)); else writeFileSync(join(base, name), 'x');
    assert.throws(() => resolveLabDir(join(parent, 'lab'), base), (e) => e.message.includes(name) && /refusing/.test(e.message), name);
  }
  const clean = makeTempDir('docs-lab-clean-');
  assert.equal(resolveLabDir(join(clean, 'x', 'lab'), clean).lab, resolve(clean, 'x', 'lab'));
});

test('the default lab location inside a repo checkout is refused', () => {
  const repo = makeTempDir('docs-lab-repo-');
  mkdirSync(join(repo, '.git'));
  const nested = join(repo, '.worktrees', 'wt');
  mkdirSync(nested, { recursive: true });
  assert.throws(() => resolveLabDir(undefined, nested), /refusing.*\.git/);
});
