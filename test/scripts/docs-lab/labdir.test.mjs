import '../../kit/testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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
