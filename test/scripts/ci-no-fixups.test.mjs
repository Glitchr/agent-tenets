import { cleanup, makeRepo } from '../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixupSubjects } from '../../scripts/ci/no-fixups.mjs';

after(cleanup);

const SCRIPT = fileURLToPath(new URL('../../scripts/ci/no-fixups.mjs', import.meta.url));
const run = (cwd, args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', windowsHide: true });
const git = (root, ...args) => {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

test('autosquash subjects are returned, ordinary mentions are not', () => {
  const subjects = ['fixup! feat: x', 'fixup!feat: x', 'squash! fix: y', 'amend! docs: z',
    'fix: handle fixup! prefixes', 'chore: fixup lint'];
  assert.deepEqual(fixupSubjects(subjects), subjects.slice(0, 4));
});

test('CLI: an autosquash commit in the range exits 1 naming it', () => {
  const root = makeRepo({ 'a.txt': 'a' });
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'feat: a');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'fixup! feat: a');
  const r = run(root, [base, 'HEAD']);
  assert.equal(r.status, 1);
  assert.match(r.stderr + r.stdout, /autosquash commit "fixup! feat: a" must be squashed before merging/);
});

test('CLI: a range without autosquash commits exits 0', () => {
  const root = makeRepo({ 'a.txt': 'a' });
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'fix: handle fixup! prefixes');
  assert.equal(run(root, [base, 'HEAD']).status, 0);
});

test('CLI: missing arguments exit 1', () => {
  const root = makeRepo({ 'a.txt': 'a' });
  assert.equal(run(root, []).status, 1);
  assert.equal(run(root, ['', '']).status, 1);
});

test('CLI: an unknown revision exits 1', () => {
  const root = makeRepo({ 'a.txt': 'a' });
  assert.equal(run(root, ['deadbeef', 'HEAD']).status, 1);
});
