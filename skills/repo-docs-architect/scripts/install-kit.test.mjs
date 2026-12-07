import '../kit/testkit.mjs';
import { makeRepo, cleanup } from '../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = join(dirname(fileURLToPath(import.meta.url)), '..');
const RELEASE = join(SKILL, 'scripts', 'release-kit.mjs');
const INSTALL = join(SKILL, 'scripts', 'install-kit.mjs');
after(cleanup);

const node = (script, args, cwd) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', windowsHide: true });
const git = (root, ...args) => {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
const read = (root, rel) => readFileSync(join(root, rel), 'utf8');

/** A temp repo holding a copy of the skill's kit under skill/, committed and tagged v2.0.0 with its manifest. */
function skillRepo() {
  const root = makeRepo({}, { commit: false });
  cpSync(join(SKILL, 'kit'), join(root, 'skill', 'kit'), { recursive: true });
  const skill = join(root, 'skill');
  assert.equal(node(RELEASE, ['--root', skill], root).status, 0);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'release');
  git(root, 'tag', 'v2.0.0');
  return { root, skill };
}
const touchKit = (skill) => writeFileSync(join(skill, 'kit', 'lib', 'text.mjs'), `${readFileSync(join(skill, 'kit', 'lib', 'text.mjs'), 'utf8')}\n// edit\n`);

test('release-kit refuses a changed kit under a released version and leaves the manifest alone', () => {
  const { root, skill } = skillRepo();
  const before = read(skill, 'kit/manifests/2.0.0');
  touchKit(skill);
  const r = node(RELEASE, ['--root', skill], root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /bump kit\/VERSION/);
  assert.equal(read(skill, 'kit/manifests/2.0.0'), before);
});

test('release-kit is a no-op on an identical rerun and writes manifests/2.0.1 after a bump', () => {
  const { root, skill } = skillRepo();
  assert.equal(node(RELEASE, ['--root', skill], root).status, 0);
  touchKit(skill);
  writeFileSync(join(skill, 'kit', 'VERSION'), '2.0.1\n');
  assert.equal(node(RELEASE, ['--root', skill], root).status, 0);
  assert.ok(existsSync(join(skill, 'kit/manifests/2.0.1')));
});

test('release-kit sees a tag that exists only on origin (clone made with --no-tags)', () => {
  const { root } = skillRepo();
  const base = mkdtempSync(join(tmpdir(), 'agent-docs-origin-'));
  const bare = join(base, 'origin.git');
  const clone = join(base, 'clone');
  git(root, 'clone', '-q', '--bare', root, bare);
  git(base, 'clone', '-q', '--no-tags', bare, clone);
  assert.equal(git(clone, 'tag').trim(), '');
  const skill = join(clone, 'skill');
  touchKit(skill);
  const r = node(RELEASE, ['--root', skill], clone);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /bump kit\/VERSION/);
});

test('install creates VERSION, MANIFEST and config.json, and check --skill passes', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  const r = node(INSTALL, [repo, '--profile', 'lite'], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const f of ['VERSION', 'MANIFEST', 'config.json']) assert.ok(existsSync(join(repo, '.agents/kit', f)), f);
  assert.equal(JSON.parse(read(repo, '.agents/kit/config.json')).profile, 'lite');
  const c = node(join(repo, '.agents/kit/agent-docs.mjs'), ['check', '--skill', join(SKILL, 'kit')], repo);
  assert.equal(c.status, 0, c.stdout + c.stderr);
});

test('install without --profile on a fresh repo exits 1 with usage', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  const r = node(INSTALL, [repo], SKILL);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /usage/);
});

test('a second install keeps the existing config except kitVersion', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  assert.equal(node(INSTALL, [repo, '--profile', 'lite'], SKILL).status, 0);
  const cfgPath = join(repo, '.agents/kit/config.json');
  const cfg = JSON.parse(read(repo, '.agents/kit/config.json'));
  writeFileSync(cfgPath, JSON.stringify({ ...cfg, kitVersion: '1.0.0', staleness: 'strict' }, null, 2));
  const r = node(INSTALL, [repo, '--profile', 'full'], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const after = JSON.parse(read(repo, '.agents/kit/config.json'));
  assert.equal(after.profile, 'lite');
  assert.equal(after.staleness, 'strict');
  assert.equal(after.kitVersion, read(SKILL, 'kit/VERSION').trim());
});

test('an uncommitted AGENTS.md edit installs fine and survives outside the managed block', () => {
  const repo = makeRepo({ 'AGENTS.md': '# Hub\n' });
  writeFileSync(join(repo, 'AGENTS.md'), '# Hub\n\nmy uncommitted note\n');
  const r = node(INSTALL, [repo, '--profile', 'lite'], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(read(repo, 'AGENTS.md'), /my uncommitted note/);
});

test('--tools claude-code is written to config.json', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  const r = node(INSTALL, [repo, '--profile', 'lite', '--tools', 'claude-code'], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(read(repo, '.agents/kit/config.json')).tools, ['claude-code']);
});
