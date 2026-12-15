import '../../kit/testkit.mjs';
import { makeRepo, cleanup } from '../../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv, git } from '../../../scripts/docs-lab/lib/proc.mjs';
import { extractKit, prepareTemplate, prepareTrial } from '../../../scripts/docs-lab/lib/trial.mjs';

after(cleanup);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FIXTURE = join(ROOT, 'scripts', 'docs-lab', 'fixture');
/** A not-yet-existing path inside a temp dir that testkit's cleanup removes. */
const fresh = (name) => join(makeRepo({}, { commit: false }), name);

test('childEnv drops git, CLAUDE and ANTHROPIC keys, keeps the git-bash path, overlays extra', () => {
  const keys = ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDECODE', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_GIT_BASH_PATH', 'LAB_KEEP'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) process.env[k] = 'x';
    const env = childEnv({ EXTRA: '1', LAB_KEEP: 'over' });
    for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDECODE', 'ANTHROPIC_API_KEY']) assert.equal(k in env, false, k);
    assert.equal(env.CLAUDE_CODE_GIT_BASH_PATH, 'x');
    assert.equal(env.EXTRA, '1');
    assert.equal(env.LAB_KEEP, 'over');
    assert.ok(env.PATH || env.Path);
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

test('git() returns stdout and throws with stderr on failure', () => {
  assert.match(git(ROOT, ['rev-parse', 'HEAD']), /^[0-9a-f]{40}\s*$/);
  assert.throws(() => git(ROOT, ['rev-parse', '--verify', 'no-such-ref-xyz']), /no-such-ref-xyz|fatal/);
});

test('extractKit unpacks the pinned skill and refuses an existing dest', async () => {
  const dest = fresh('kit');
  const { sha } = await extractKit(ROOT, 'HEAD', dest);
  assert.equal(sha, git(ROOT, ['rev-parse', 'HEAD^{commit}']).trim());
  assert.ok(existsSync(join(dest, 'skills', 'agent-docs', 'kit', 'VERSION')));
  await assert.rejects(extractKit(ROOT, 'HEAD', dest), /refusing/);
});

test('a trial copied from a template matches a built one and its hooks resolve inside the copy', async () => {
  const kitSrc = fresh('kit');
  await extractKit(ROOT, 'HEAD', kitSrc);
  const built = prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir: fresh('built') });
  const templateDir = prepareTemplate({ kitSrc, fixtureDir: FIXTURE, templateDir: fresh('template') });
  assert.throws(() => prepareTemplate({ kitSrc, fixtureDir: FIXTURE, templateDir }), /refusing/);
  const trialDir = fresh('copied');
  const copy = prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir, template: templateDir });
  assert.equal(realpathSync.native(copy.repo), realpathSync.native(join(trialDir, 'repo')));
  const files = (repo) => git(repo, ['ls-files']).split('\n').filter(Boolean).sort();
  assert.deepEqual(files(copy.repo), files(built.repo));
  assert.equal(git(copy.repo, ['rev-parse', 'HEAD^{tree}']).trim(), git(built.repo, ['rev-parse', 'HEAD^{tree}']).trim());
  assert.equal(copy.baselineSha, git(copy.repo, ['rev-parse', 'HEAD']).trim());
  assert.equal(git(copy.repo, ['status', '--porcelain']).trim(), '');
  assert.equal(git(copy.repo, ['config', 'core.hooksPath']).trim(), '.githooks');
  const hooks = realpathSync.native(resolve(copy.repo, git(copy.repo, ['rev-parse', '--git-path', 'hooks']).trim().replace(/^\.githooks/, '.githooks')));
  assert.ok(hooks.startsWith(realpathSync.native(copy.repo)), 'hooks path inside the copy');
  assert.ok(existsSync(join(copy.repo, '.githooks', 'pre-commit')));
  // A commit in the copy leaves the template untouched.
  writeFileSync(join(copy.repo, 'note.txt'), 'x');
  git(copy.repo, ['add', '-A']);
  const before = git(templateDir, ['rev-parse', 'HEAD']).trim();
  git(copy.repo, ['commit', '-q', '-m', 'probe']);
  assert.equal(git(templateDir, ['rev-parse', 'HEAD']).trim(), before);
});

test('prepareTrial builds a committed fixture repo with the kit installed', async () => {
  const kitSrc = fresh('kit');
  await extractKit(ROOT, 'HEAD', kitSrc);
  const trialDir = fresh('trial');
  const { repo, baselineSha } = prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir });
  assert.equal(realpathSync.native(repo), realpathSync.native(join(trialDir, 'repo')));
  assert.ok(existsSync(join(repo, 'AGENTS.md')));
  assert.equal(existsSync(join(repo, 'hub.md')), false);
  assert.ok(existsSync(join(repo, '.agents', 'kit', 'VERSION')));
  assert.equal(git(repo, ['config', 'core.hooksPath']).trim(), '.githooks');
  assert.equal(git(repo, ['status', '--porcelain']).trim(), '');
  assert.equal(baselineSha, git(repo, ['rev-parse', 'HEAD']).trim());
  assert.equal(git(repo, ['log', '-1', '--format=%ae']).trim(), 'lab@example.invalid');
  assert.throws(() => prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir }), /refusing/);
});
