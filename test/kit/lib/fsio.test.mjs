import '../testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeText, remove } from '../../../skills/agent-docs/kit/lib/fsio.mjs';
import { SyncError } from '../../../skills/agent-docs/kit/lib/errors.mjs';

const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'agent-docs-fs-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const symlinkable = (target, path, type) => { try { symlinkSync(target, path, type); return true; } catch { return false; } };

test('writeText and remove refuse a symlinked target and leave the outside file alone', (t) => {
  const root = tmp();
  const outside = join(tmp(), 'secret.txt');
  writeFileSync(outside, 'keep');
  mkdirSync(join(root, '.claude/rules'), { recursive: true });
  if (!symlinkable(outside, join(root, '.claude/rules/x.md'), 'file')) return t.skip('symlink creation not permitted');
  assert.throws(() => writeText(root, '.claude/rules/x.md', 'owned'), (e) => e instanceof SyncError && /symlink/.test(e.message) && /rerun `sync`/.test(e.message));
  assert.throws(() => remove(root, '.claude/rules/x.md'), /symlink/);
  assert.equal(readFileSync(outside, 'utf8'), 'keep');
});

test('writeText refuses a parent directory that escapes the root', (t) => {
  const root = tmp();
  const outside = tmp();
  if (!symlinkable(outside, join(root, 'link'), 'junction')) return t.skip('junction creation not permitted');
  assert.throws(() => writeText(root, 'link/new/file.md', 'x'), (e) => e instanceof SyncError && /symlink/.test(e.message));
  assert.equal(existsSync(join(outside, 'new')), false);
});

test('a junction or dir symlink at the target path is refused too (covers Windows without file-symlink rights)', (t) => {
  const root = tmp();
  const outside = tmp();
  writeFileSync(join(outside, 'keep.txt'), 'keep');
  if (!symlinkable(outside, join(root, 'gen'), 'junction')) return t.skip('junction creation not permitted');
  assert.throws(() => writeText(root, 'gen', 'x'), /symlink/);
  assert.throws(() => remove(root, 'gen'), /symlink/);
  assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'keep');
});

test('writeText refuses a dangling symlinked parent and creates nothing behind it', (t) => {
  const root = tmp();
  const outside = join(tmp(), 'not-there-yet');
  if (!symlinkable(outside, join(root, 'dangling'), 'dir')) return t.skip('symlink creation not permitted');
  assert.equal(existsSync(join(root, 'dangling')), false, 'the link must dangle');
  assert.throws(() => writeText(root, 'dangling/sub/file.md', 'x'), (e) => e instanceof SyncError && /symlink/.test(e.message));
  assert.equal(existsSync(outside), false);
});
