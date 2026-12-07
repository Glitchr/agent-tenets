import './testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRepo, cleanup } from './testkit.mjs';
import { git } from './lib/git.mjs';
import { readText } from './lib/fsio.mjs';

after(cleanup);
const CLI = join(dirname(fileURLToPath(import.meta.url)), 'agent-docs.mjs');
const HUB = '# Hub\n\n## Domains index\n\n## Laws\n';
const cli = (root, ...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
  return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
};
const put = (root, rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const staged = (root) => git(root, ['ls-files', '-s']);
function fresh(files = {}, opts = {}) {
  const root = makeRepo({ 'AGENTS.md': HUB, ...files }, { kit: true, ...opts });
  git(root, ['config', 'core.fileMode', 'false']);
  const s = cli(root, 'sync');
  assert.equal(s.code, 0, s.all);
  git(root, ['add', '-A']);
  git(root, ['update-index', '--chmod=+x', '.githooks/pre-commit', '.githooks/commit-msg', '.githooks/pre-push']);
  git(root, ['commit', '-q', '-m', 'synced']);
  return root;
}

test('check exits 0 on a freshly synced repo', () => {
  const root = fresh();
  const r = cli(root, 'check');
  assert.equal(r.code, 0, r.all);
});

test('check prints K<n> <level>: message -> fix and exits 1 on an error', () => {
  const root = fresh();
  put(root, 'CLAUDE.md', 'x\n');
  const r = cli(root, 'check');
  assert.equal(r.code, 1);
  assert.match(r.out, /^K2 error: .+ \u2192 .+/m);
});

test('sync prints the changed paths and never touches the index', () => {
  const root = makeRepo({ 'AGENTS.md': HUB }, { kit: true });
  const before = staged(root);
  const r = cli(root, 'sync');
  assert.equal(r.code, 0);
  assert.match(r.out, /AGENTS\.md/);
  assert.equal(staged(root), before);
});

test('sync without a root AGENTS.md says so and is not an error', () => {
  const root = makeRepo({ 'README.md': '# r\n' }, { kit: true });
  const r = cli(root, 'sync');
  assert.equal(r.code, 0, r.all);
  assert.match(r.out, /agent-docs: no AGENTS\.md at the repo root; managed block not written/);
});

test('check --staged --fix with an unstaged hub edit refuses and leaves the index alone', () => {
  const root = fresh();
  put(root, 'AGENTS.md', readText(root, 'AGENTS.md').replace('Docs checks run', 'Hand edit'));
  git(root, ['add', 'AGENTS.md']);
  put(root, 'AGENTS.md', readText(root, 'AGENTS.md') + '\nunstaged line\n');
  const before = staged(root);
  const r = cli(root, 'check', '--staged', '--fix');
  assert.equal(r.code, 1);
  assert.match(r.all, /stage or stash your other edits to `AGENTS\.md`, then commit/);
  assert.equal(staged(root), before);
  assert.match(readText(root, 'AGENTS.md'), /unstaged line/);
});

test('check --staged --fix on a clean tree repairs the managed block and stages only AGENTS.md', () => {
  const root = fresh();
  put(root, 'AGENTS.md', readText(root, 'AGENTS.md').replace('Docs checks run', 'Hand edit'));
  put(root, 'notes.txt', 'other\n');
  git(root, ['add', 'AGENTS.md']);
  const r = cli(root, 'check', '--staged', '--fix');
  assert.equal(r.code, 0, r.all);
  assert.match(readText(root, 'AGENTS.md'), /Docs checks run/);
  assert.equal(git(root, ['diff', '--cached', '--name-only']).trim(), '');
  assert.equal(git(root, ['status', '--porcelain', '--', 'notes.txt']).trim(), '?? notes.txt');
});

test('a broken block staged then fixed only in the working tree is still K3 under --staged', () => {
  const root = fresh();
  const good = readText(root, 'AGENTS.md');
  put(root, 'AGENTS.md', good.replace('Docs checks run', 'Hand edit'));
  git(root, ['add', 'AGENTS.md']);
  put(root, 'AGENTS.md', good);
  const r = cli(root, 'check', '--staged');
  assert.equal(r.code, 1);
  assert.match(r.out, /K3 error: .*AGENTS\.md/);
});

test('a staged config.json with invalid JSON exits 1 with the fix text, even under --hook', () => {
  const root = fresh();
  put(root, '.agents/kit/config.json', '{ nope');
  git(root, ['add', '.agents/kit/config.json']);
  const r = cli(root, 'check', '--staged', '--hook');
  assert.equal(r.code, 1);
  assert.match(r.all, /fix `\.agents\/kit\/config\.json`/);
});

test('a SyncError exits 1 with its fix text under --hook', () => {
  const root = fresh();
  put(root, 'AGENTS.md', readText(root, 'AGENTS.md') + '\n<!-- agent-docs:begin -->\n');
  const r = cli(root, 'check', '--hook');
  assert.equal(r.code, 1);
  assert.match(r.all, /fix the agent-docs markers in AGENTS\.md/);
});

test('mode: check reports K3 for a 100644 hook, --fix makes it 100755', () => {
  const root = makeRepo({ 'AGENTS.md': HUB }, { kit: true });
  git(root, ['config', 'core.fileMode', 'false']);
  assert.equal(cli(root, 'sync').code, 0);
  git(root, ['add', '-A']);
  assert.match(git(root, ['ls-files', '-s', '.githooks/pre-commit']), /^100644 /);
  const r = cli(root, 'check');
  assert.equal(r.code, 1);
  assert.match(r.out, /K3 error: .*\.githooks\/pre-commit.*100644/);
  const f = cli(root, 'check', '--fix');
  assert.equal(f.code, 0, f.all);
  assert.match(git(root, ['ls-files', '-s', '.githooks/pre-commit']), /^100755 /);
});

test('mode-only fix leaves an unstaged edit to the hook unstaged', () => {
  const root = makeRepo({ 'AGENTS.md': HUB }, { kit: true });
  git(root, ['config', 'core.fileMode', 'false']);
  cli(root, 'sync');
  git(root, ['add', '-A']);
  const hook = readText(root, '.githooks/pre-commit');
  put(root, '.githooks/pre-commit', hook.replace('set -e', 'set -e\necho unstaged'));
  const r = cli(root, 'check', '--fix');
  assert.equal(r.code, 0, r.all);
  assert.match(git(root, ['ls-files', '-s', '.githooks/pre-commit']), /^100755 /);
  assert.equal(git(root, ['diff', '--cached', '--', '.githooks/pre-commit']).includes('echo unstaged'), false);
  assert.match(git(root, ['diff', '--name-only']), /\.githooks\/pre-commit/);
});

test('a lite to full switch then check --fix leaves the new pre-push executable in the index', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.agents/kit/config.json': '{"profile":"lite"}\n' }, { kit: true });
  git(root, ['config', 'core.fileMode', 'false']);
  cli(root, 'sync');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'lite']);
  put(root, '.agents/kit/config.json', '{"profile":"full"}\n');
  const r = cli(root, 'check', '--fix');
  assert.equal(r.code, 0, r.all);
  assert.match(git(root, ['ls-files', '-s', '.githooks/pre-push']), /^100755 /);
});

test('check --skill points K9 at the skill manifests', () => {
  const root = fresh();
  const r = cli(root, 'check', '--skill', mkdtempSync(join(tmpdir(), 'agent-docs-skill-')));
  assert.equal(r.code, 1);
  assert.match(r.out, /unknown kit release/);
});

test('an unknown command exits 2 with usage', () => {
  const root = fresh();
  const r = cli(root, 'bogus');
  assert.equal(r.code, 2);
  assert.match(r.err, /usage/i);
});

test('check --skill with a missing dir reports K9 and S1, with no stack trace', () => {
  const root = fresh();
  const r = cli(root, 'check', '--skill', join(root, 'nowhere'));
  assert.equal(r.code, 1);
  assert.match(r.out, /K9 error: unknown kit release/);
  assert.match(r.out, /S1 error: skill kit dir not found: /);
  assert.doesNotMatch(r.err, /at .*\(|ENOENT/);
});
