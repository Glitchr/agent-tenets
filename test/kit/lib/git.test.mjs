// Tests for git.mjs and fsio.mjs against throwaway repos.
import { cleanup, makeRepo } from '../testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, statSync, existsSync, mkdtempSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  git, repoRoot, trackedFiles, workingFiles, treeFiles, showFile, unstagedPaths,
  upstreamRange, rangeFiles, indexModes, setIndexMode, rangeTrailers, configGet, stagedTexts, gitVersionAtLeast,
} from '../../../skills/agent-docs/kit/lib/git.mjs';
import { readText, writeText, remove } from '../../../skills/agent-docs/kit/lib/fsio.mjs';

after(cleanup);

const raw = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

test('git() throws on a non-zero exit and honours input', () => {
  const root = makeRepo({ 'a.txt': 'a' });
  assert.throws(() => git(root, ['rev-parse', '--verify', 'nope']));
  assert.match(git(root, ['hash-object', '--stdin'], { input: 'hello\n' }), /^[0-9a-f]{40}\n?$/);
});

// GitHub's Windows runner keeps temp under the 8.3 name C:\Users\RUNNER~1, while git reports the long
// name, so compare real paths: realpathSync.native expands short names; a plain string compare fails
// there and nowhere else.
const norm = (p) => realpathSync.native(p).replace(/\\/g, '/').toLowerCase();

test('repoRoot resolves from a subdirectory', () => {
  const root = makeRepo({ 'sub/a.txt': 'a' });
  assert.equal(norm(repoRoot(join(root, 'sub'))), norm(root));
});

const shortPath = (p) => spawnSync('powershell', ['-NoProfile', '-Command',
  `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${p}').ShortPath`], { encoding: 'utf8' }).stdout.trim();
test('repoRoot resolves a repo reached through an 8.3 short path', { skip: process.platform !== 'win32' && 'Windows only' }, (t) => {
  const root = makeRepo({ 'a-long-directory-name/a.txt': 'a' });
  const short = shortPath(join(root, 'a-long-directory-name'));
  if (!short.includes('~')) return t.skip('this volume generates no 8.3 names');
  assert.equal(norm(repoRoot(short)), norm(dirname(short)));
});

test('trackedFiles and treeFiles keep spaces and non-ASCII paths exact', () => {
  const root = makeRepo({ 'docs/Análisis de datos.md': 'x', 'a b/c.md': 'y', 'plain.md': 'z' });
  const want = ['a b/c.md', 'docs/Análisis de datos.md', 'plain.md'];
  assert.deepEqual(trackedFiles(root).sort(), want);
  assert.deepEqual(treeFiles(root, 'HEAD').sort(), want);
});

test('showFile reads the index, HEAD and shas; null when absent', () => {
  const root = makeRepo({ 'x': 'one\n', 'docs/Análisis.md': 'acc\n' });
  writeFileSync(join(root, 'x'), 'two\n');
  git(root, ['add', 'x']);
  writeFileSync(join(root, 'x'), 'three\n');
  assert.equal(showFile(root, ':', 'x'), 'two\n');
  assert.equal(showFile(root, 'HEAD', 'x'), 'one\n');
  assert.equal(showFile(root, git(root, ['rev-parse', 'HEAD']).trim(), 'x'), 'one\n');
  assert.equal(showFile(root, 'HEAD', 'docs/Análisis.md'), 'acc\n');
  assert.equal(showFile(root, 'HEAD', 'missing'), null);
  assert.equal(showFile(root, ':', 'missing'), null);
});

test('unstagedPaths returns only paths with working-tree edits', () => {
  const root = makeRepo({ 'a b.md': '1', 'c.md': '2' });
  writeFileSync(join(root, 'a b.md'), 'changed');
  assert.deepEqual(unstagedPaths(root, ['a b.md', 'c.md']), ['a b.md']);
  assert.deepEqual(unstagedPaths(root, []), []);
  git(root, ['add', 'a b.md']);
  assert.deepEqual(unstagedPaths(root, ['a b.md', 'c.md']), []);
});

// sync and check pass every path in the tree. On a ~2,000-file repo a pathspec list
// on the command line hit Windows' 32K limit (spawnSync ENAMETOOLONG); 100,000 names (~3.4 MB) also
// exceed Linux's ~2 MB, so the test fails on both until no path reaches the command line.
test('indexModes and unstagedPaths take any number of paths', () => {
  const root = makeRepo({ 'a.md': 'a', 'b.md': 'b' });
  writeFileSync(join(root, 'a.md'), 'changed');
  const many = Array.from({ length: 100000 }, (_, i) => `dir/a-long-enough-file-name-${i}.md`);
  const modes = indexModes(root, ['a.md', ...many]);
  assert.equal(modes.get('a.md'), '100644');
  assert.equal(modes.size, 1);
  assert.deepEqual(unstagedPaths(root, ['a.md', 'b.md', ...many]), ['a.md']);
});

test('indexModes lists tracked modes and omits untracked paths', () => {
  const root = makeRepo({ 'h': '#!/bin/sh\n', 'sp ace/é.md': 'x' });
  writeFileSync(join(root, 'new.txt'), 'n');
  const m = indexModes(root, ['h', 'sp ace/é.md', 'new.txt']);
  assert.equal(m.get('h'), '100644');
  assert.equal(m.get('sp ace/é.md'), '100644');
  assert.equal(m.has('new.txt'), false);
  assert.equal(indexModes(root, []).size, 0);
});

test('setIndexMode changes the mode without staging working-tree edits', () => {
  const root = makeRepo({ 'h': 'v1\n' });
  writeFileSync(join(root, 'h'), 'v2 unstaged\n');
  setIndexMode(root, 'h', '100755');
  assert.equal(indexModes(root, ['h']).get('h'), '100755');
  const cached = raw(root, 'diff', '--cached', '--summary').stdout;
  assert.match(cached, /mode change 100644 => 100755 h/);
  assert.equal(raw(root, 'diff', '--cached', '--numstat').stdout.trim().split('\t')[0], '0');
  assert.equal(showFile(root, ':', 'h'), 'v1\n');
  assert.deepEqual(unstagedPaths(root, ['h']), ['h']);
});

test('workingFiles = tracked + new unignored, minus deleted', () => {
  const root = makeRepo({ 'keep.md': 'k', 'gone.md': 'g', 'unstaged-gone.md': 'u', '.gitignore': 'ignored.md\n' });
  git(root, ['rm', '-q', 'gone.md']);
  rmSync(join(root, 'unstaged-gone.md'));
  writeFileSync(join(root, 'ignored.md'), 'i');
  mkdirSync(join(root, 'supabase'));
  writeFileSync(join(root, 'supabase', 'AGENTS.md'), 'new');
  const files = workingFiles(root).sort();
  assert.ok(files.includes('supabase/AGENTS.md'));
  assert.ok(files.includes('keep.md'));
  assert.ok(!files.includes('gone.md'));
  assert.ok(!files.includes('unstaged-gone.md'));
  assert.ok(!files.includes('ignored.md'));
});

test('range helpers: upstreamRange, rangeFiles, rangeTrailers', () => {
  const root = makeRepo({ 'a.md': '1' });
  assert.equal(upstreamRange(root), null);
  git(root, ['branch', 'base']);
  git(root, ['branch', '--set-upstream-to=base']);
  assert.equal(upstreamRange(root), 'base..HEAD');
  writeFileSync(join(root, 'b b.md'), '2');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'feat: x\n\nRules-Changed: because\nDocs-Reviewed: docs/a.md']);
  writeFileSync(join(root, 'a.md'), '3');
  git(root, ['commit', '-q', '-am', 'fix: y\n\nRules-Changed: second']);
  assert.deepEqual(rangeFiles(root, 'base..HEAD').sort(), ['a.md', 'b b.md']);
  assert.deepEqual(rangeTrailers(root, 'base..HEAD', 'Rules-Changed').sort(), ['because', 'second']);
  assert.deepEqual(rangeTrailers(root, 'base..HEAD', 'Docs-Reviewed'), ['docs/a.md']);
});

test('configGet returns the value or null', () => {
  const root = makeRepo({ 'a': '1' });
  git(root, ['config', 'agentdocs.thing', 'v']);
  assert.equal(configGet(root, 'agentdocs.thing'), 'v');
  assert.equal(configGet(root, 'agentdocs.missing'), null);
});

test('fsio: read, write (creates dirs), mode, remove', () => {
  const root = makeRepo({ 'a': '1' });
  assert.equal(readText(root, 'nope/x.md'), null);
  writeText(root, 'deep/dir/Análisis x.md', 'hi\n');
  assert.equal(readText(root, 'deep/dir/Análisis x.md'), 'hi\n');
  writeText(root, '.githooks/pre-commit', '#!/bin/sh\n', { mode: 0o755 });
  assert.ok(existsSync(join(root, '.githooks/pre-commit')));
  remove(root, 'deep/dir/Análisis x.md');
  assert.equal(readText(root, 'deep/dir/Análisis x.md'), null);
  remove(root, 'deep/dir/Análisis x.md'); // already gone: no throw
});

test('fsio.writeText keeps the existing line ending', () => {
  const root = makeRepo({ 'a': '1' });
  writeText(root, 'crlf.md', 'a\r\nb\r\n');
  writeText(root, 'crlf.md', 'x\ny\n');
  assert.equal(readText(root, 'crlf.md'), 'x\r\ny\r\n');
  writeText(root, 'lf.md', 'a\nb\n');
  writeText(root, 'lf.md', 'x\r\ny\n');
  assert.equal(readText(root, 'lf.md'), 'x\ny\n');
  writeText(root, 'fresh.md', 'p\nq\n');
  assert.equal(readText(root, 'fresh.md'), 'p\nq\n');
});

test('testkit.makeRepo: options', () => {
  const noCommit = makeRepo({ 'a': '1' }, { commit: false });
  assert.notEqual(raw(noCommit, 'rev-parse', '--verify', 'HEAD').status, 0);
  const withKit = makeRepo({ 'a': '1' }, { kit: true });
  assert.ok(existsSync(join(withKit, '.agents/kit/VERSION')));
  assert.ok(existsSync(join(withKit, '.agents/kit/MANIFEST')));
  assert.ok(existsSync(join(withKit, '.agents/kit/lib/git.mjs')));
  assert.ok(!existsSync(join(withKit, '.agents/kit/testkit.mjs')));
  const husky = makeRepo({ 'a': '1' }, { husky: true });
  assert.ok(existsSync(join(husky, '.husky/pre-commit')));
  assert.equal(configGet(husky, 'core.hooksPath'), '.husky');
});

test('a parent GIT_INDEX_FILE does not leak into temp repos (spawned and in-process)', () => {
  const stray = mkdtempSync(join(tmpdir(), 'stray-'));
  try {
    const testkitUrl = pathToFileURL(fileURLToPath(new URL('../testkit.mjs', import.meta.url))).href;
    const gitUrl = pathToFileURL(fileURLToPath(new URL('../../../skills/agent-docs/kit/lib/git.mjs', import.meta.url))).href;
    const script = `
      const { makeRepo, cleanup } = await import(${JSON.stringify(testkitUrl)});
      const { showFile } = await import(${JSON.stringify(gitUrl)});
      const root = makeRepo({ 'a.txt': 'hello\\n' });
      console.log(JSON.stringify({ root, head: showFile(root, 'HEAD', 'a.txt'), idx: showFile(root, ':', 'a.txt') }));
    `;
    const env = { ...process.env, GIT_INDEX_FILE: join(stray, 'other-index'), GIT_DIR: join(stray, 'nowhere') };
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.head, 'hello\n');
    assert.equal(out.idx, 'hello\n');
    assert.equal(raw(out.root, 'rev-list', '--count', 'HEAD').stdout.trim(), '1');
    assert.equal(existsSync(join(stray, 'other-index')), false);
    rmSync(out.root, { recursive: true, force: true });
  } finally { rmSync(stray, { recursive: true, force: true }); }
});

test('rangeFiles lists both paths of a rename', () => {
  const root = makeRepo({ 'a.md': 'same content\nline2\nline3\n' });
  git(root, ['mv', 'a.md', 'b.md']);
  git(root, ['commit', '-q', '-m', 'rename']);
  const files = rangeFiles(root, 'HEAD~1..HEAD');
  assert.ok(files.includes('a.md') && files.includes('b.md'), files.join(','));
});

test('fsio.writeText applies the requested mode on POSIX', { skip: process.platform === 'win32' }, () => {
  const root = makeRepo({ 'a': '1' });
  writeText(root, '.githooks/pre-commit', '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(statSync(join(root, '.githooks/pre-commit')).mode & 0o777, 0o755);
});

test('rangeFiles diffs from the merge-base: upstream-only changes are not listed', () => {
  const root = makeRepo({ 'a.md': '1' });
  const main = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  git(root, ['branch', 'base']);
  git(root, ['checkout', '-q', 'base']);
  writeFileSync(join(root, 'up.md'), 'u');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'upstream']);
  git(root, ['checkout', '-q', main]);
  writeFileSync(join(root, 'mine.md'), 'm');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'mine']);
  assert.deepEqual(rangeFiles(root, 'base..HEAD'), ['mine.md']);
});

test('stagedTexts reads the index content of many paths in one batch; absent and oversized paths come back null', () => {
  const root = makeRepo({ 'a.js': 'staged a\n', 'b.js': 'ñ b\n', 'big.js': 'x'.repeat(5000), 'n.bin': 'a\0b' });
  writeFileSync(join(root, 'a.js'), 'unstaged a\n');
  const out = stagedTexts(root, ['a.js', 'b.js', 'big.js', 'n.bin', 'nope.js'], { maxBytes: 1000 });
  assert.deepEqual(out, ['staged a\n', 'ñ b\n', null, 'a\0b', null]);
  assert.deepEqual(stagedTexts(root, []), []);
});

test('gitVersionAtLeast parses real version strings and refuses garbage', () => {
  assert.equal(gitVersionAtLeast('git version 2.45.2.windows.1', [2, 31]), true);
  assert.equal(gitVersionAtLeast('git version 2.30.9', [2, 31]), false);
  assert.equal(gitVersionAtLeast('git version 3.0.0', [2, 31]), true);
  assert.equal(gitVersionAtLeast('git version 2.39.5 (Apple Git-154)', [2, 31]), true);
  assert.equal(gitVersionAtLeast('garbage', [2, 31]), false);
});
