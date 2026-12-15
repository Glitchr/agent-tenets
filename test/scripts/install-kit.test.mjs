import '../kit/testkit.mjs';
import { makeRepo, cleanup } from '../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'agent-docs');
const RELEASE = join(SKILL, '..', '..', 'scripts', 'release-kit.mjs');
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

test('release-kit is a no-op on an identical rerun and writes the next patch manifest after a bump', () => {
  const { root, skill } = skillRepo();
  assert.equal(node(RELEASE, ['--root', skill], root).status, 0);
  touchKit(skill);
  const [major, minor, patch] = readFileSync(join(skill, 'kit', 'VERSION'), 'utf8').trim().split('.').map(Number);
  const next = `${major}.${minor}.${patch + 1}`;
  writeFileSync(join(skill, 'kit', 'VERSION'), `${next}\n`);
  assert.equal(node(RELEASE, ['--root', skill], root).status, 0);
  assert.ok(existsSync(join(skill, 'kit', 'manifests', next)));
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

const HEX = 'a'.repeat(64);
const manifestPath = (repo) => join(repo, '.agents/kit/MANIFEST');

test('a hostile MANIFEST entry never deletes a file outside the kit', () => {
  const repo = makeRepo({ 'AGENTS.md': '# Hub\n' });
  assert.equal(node(INSTALL, [repo, '--profile', 'lite'], SKILL).status, 0);
  writeFileSync(join(repo, '.agents/kit/VERSION'), '9.9.9\n');
  writeFileSync(manifestPath(repo), `${read(repo, '.agents/kit/MANIFEST')}${HEX}  ../../AGENTS.md\n${HEX}  /etc/passwd\n`);
  const r = node(INSTALL, [repo], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(read(repo, 'AGENTS.md'), /# Hub/);
  assert.match(r.stderr, /ignoring/);
});

test('an upgrade removes a file the old manifest listed and the new release does not ship', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  assert.equal(node(INSTALL, [repo, '--profile', 'lite'], SKILL).status, 0);
  writeFileSync(join(repo, '.agents/kit/VERSION'), '1.0.0\n');
  writeFileSync(join(repo, '.agents/kit/lib/old.mjs'), '// old\n');
  writeFileSync(manifestPath(repo), `${read(repo, '.agents/kit/MANIFEST')}${HEX}  lib/old.mjs\n`);
  const r = node(INSTALL, [repo], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(existsSync(join(repo, '.agents/kit/lib/old.mjs')), false);
});

test('a symlinked kit subdirectory makes install fail and writes nothing outside the repo', (t) => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  const outside = mkdtempSync(join(tmpdir(), 'agent-docs-outside-'));
  mkdirSync(join(repo, '.agents/kit'), { recursive: true });
  try { symlinkSync(outside, join(repo, '.agents/kit/lib'), 'junction'); } catch { return t.skip('symlinks unavailable'); }
  const r = node(INSTALL, [repo, '--profile', 'lite'], SKILL);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /symlink/);
  assert.deepEqual(readdirSync(outside), []);
});

test('files changed lists an AGENTS.md that was already modified and that sync edits again', () => {
  const repo = makeRepo({ 'AGENTS.md': '# Hub\n' });
  writeFileSync(join(repo, 'AGENTS.md'), '# Hub\n\nnote\n');
  const r = node(INSTALL, [repo, '--profile', 'lite'], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const section = r.stdout.slice(r.stdout.indexOf('files changed:'));
  assert.match(section, /^AGENTS\.md$/m);
  assert.match(section, /^\.agents\/kit\/VERSION$/m);
});

test('an invalid config.json exits 1 with the fix text before anything is written', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  assert.equal(node(INSTALL, [repo, '--profile', 'lite'], SKILL).status, 0);
  writeFileSync(join(repo, '.agents/kit/VERSION'), '1.0.0\n');
  const manifest = read(repo, '.agents/kit/MANIFEST');
  writeFileSync(join(repo, '.agents/kit/config.json'), '{ nope');
  const r = node(INSTALL, [repo], SKILL);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /fix `\.agents\/kit\/config\.json`/);
  assert.equal(read(repo, '.agents/kit/VERSION'), '1.0.0\n');
  assert.equal(read(repo, '.agents/kit/MANIFEST'), manifest);
});

test('an untracked symlink to a directory does not crash the changed-files snapshot', (t) => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  const target = mkdtempSync(join(tmpdir(), 'agent-docs-linkdir-'));
  try { symlinkSync(target, join(repo, 'linked-dir'), 'dir'); } catch { return t.skip('symlinks unavailable'); }
  const r = node(INSTALL, [repo, '--profile', 'lite'], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stderr, /EISDIR/);
});

test('install into a subdirectory of a repo refuses and writes nothing', () => {
  const repo = makeRepo({ 'pkg/README.md': '# x\n' });
  const r = node(INSTALL, [join(repo, 'pkg'), '--profile', 'lite'], SKILL);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not the top of its git repository/);
  assert.match(r.stderr, /install-kit\.mjs/);
  assert.equal(existsSync(join(repo, 'pkg/.agents')), false);
  assert.equal(existsSync(join(repo, '.agents')), false);
});

test('install into a directory that is not a git repository refuses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-docs-nogit-'));
  const r = node(INSTALL, [dir, '--profile', 'lite'], SKILL);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a git repository|not the top of its git repository/);
  assert.equal(existsSync(join(dir, '.agents')), false);
});

test('--staleness strict on a fresh full install is written to config.json', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  const r = node(INSTALL, [repo, '--profile', 'full', '--staleness', 'strict'], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(read(repo, '.agents/kit/config.json')).staleness, 'strict');
});

test('--staleness with --profile lite exits 1 with usage and writes nothing', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  const r = node(INSTALL, [repo, '--profile', 'lite', '--staleness', 'strict'], SKILL);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--staleness/);
  assert.ok(!existsSync(join(repo, '.agents/kit')));
});

test('--staleness on an upgrade keeps config.json staleness and says so', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  assert.equal(node(INSTALL, [repo, '--profile', 'full'], SKILL).status, 0);
  const r = node(INSTALL, [repo, '--staleness', 'strict'], SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(read(repo, '.agents/kit/config.json')).staleness, 'warn');
  assert.match(r.stdout, /--staleness ignored: config\.json exists; edit staleness there/);
});

test('--staleness bogus exits 1 with usage', () => {
  const repo = makeRepo({ 'README.md': '# x\n' });
  const r = node(INSTALL, [repo, '--profile', 'full', '--staleness', 'bogus'], SKILL);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--staleness warn\|strict/);
});

test('--staleness with a missing or empty value exits 1 with usage', () => {
  for (const args of [['--staleness'], ['--staleness', '']]) {
    const repo = makeRepo({ 'README.md': '# x\n' });
    const r = node(INSTALL, [repo, '--profile', 'full', ...args], SKILL);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /--staleness warn\|strict/);
    assert.ok(!existsSync(join(repo, '.agents/kit')));
  }
});
