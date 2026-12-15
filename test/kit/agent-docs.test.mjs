import './testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync, existsSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeRepo, cleanup } from './testkit.mjs';
import { git } from '../../skills/agent-docs/kit/lib/git.mjs';
import { readText } from '../../skills/agent-docs/kit/lib/fsio.mjs';

after(cleanup);
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'agent-docs', 'kit', 'agent-docs.mjs');
const HUB = '# Hub\n\n## Domains index\n\n## Laws\n';
/** The kit installed in `root` (the CLI refuses to run from anywhere else); the skill's own copy when none is installed. */
const installed = (root) => (existsSync(join(root, '.agents/kit/agent-docs.mjs')) ? join(root, '.agents/kit/agent-docs.mjs') : CLI);
const cli = (root, ...args) => {
  const r = spawnSync(process.execPath, [installed(root), ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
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

// ---- commit-msg, stale, version-notice ----
const LAW_A = '- Never do A, see [a](docs/a.md).';
const LAW_B = '- Never do B, see [b](docs/b.md).';
const LAW_C = '- Never do C, see [c](docs/c.md).';
const lawHub = (...laws) => `# Hub\n\n## Laws\n\n${laws.join('\n')}\n`;
const CFG = JSON.stringify({ lawSections: ['Laws'] });
const msgFile = (root, text) => { put(root, '.git/MSG', text); return '.git/MSG'; };
const commitMsg = (root, text) => cli(root, 'commit-msg', msgFile(root, text));
function lawRepo(extra = {}) {
  return makeRepo({ 'AGENTS.md': lawHub(LAW_A, LAW_B), '.agents/kit/config.json': CFG, ...extra }, { kit: true });
}

test('commit-msg: deleting a law line without a trailer exits 1 listing it, with the rerun text', () => {
  const root = lawRepo();
  put(root, 'AGENTS.md', lawHub(LAW_A));
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'drop b\n');
  assert.equal(r.code, 1);
  assert.match(r.err + r.out, /Never do B/);
  assert.match(r.err + r.out, /--trailer/);
  assert.match(r.err + r.out, /--cleanup=strip/);
  assert.doesNotMatch(r.err + r.out, /--amend/);
});

test('commit-msg: a Rules-Changed trailer lets the removal through', () => {
  const root = lawRepo();
  put(root, 'AGENTS.md', lawHub(LAW_A));
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'drop b\n\nRules-Changed: merged duplicates\n');
  assert.equal(r.code, 0, r.all);
});

test('commit-msg: moving a law from the hub into supabase/AGENTS.md is not a removal', () => {
  const root = lawRepo();
  put(root, 'AGENTS.md', lawHub(LAW_A));
  put(root, 'supabase/AGENTS.md', `# DB\n\n${LAW_B}\n`);
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'move b\n');
  assert.equal(r.code, 0, r.all);
});

test('commit-msg: removing the law section name from config.json in the same commit is a removal', () => {
  const root = lawRepo();
  put(root, '.agents/kit/config.json', JSON.stringify({ lawSections: ['Other'] }));
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'rename section\n');
  assert.equal(r.code, 1);
  assert.match(r.all, /Never do A/);
});

test('commit-msg: a merge where the other branch already removed a line passes', () => {
  const root = lawRepo();
  const base = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  git(root, ['checkout', '-q', '-b', 'other']);
  put(root, 'AGENTS.md', lawHub(LAW_A));
  git(root, ['commit', '-qam', 'other drops b']);
  git(root, ['checkout', '-q', base]);
  put(root, 'notes.txt', 'x\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'main change']);
  git(root, ['merge', '--no-commit', '--no-ff', 'other']);
  const r = commitMsg(root, 'Merge other\n');
  assert.equal(r.code, 0, r.all);
});

test('commit-msg: a conflict resolution dropping a line both parents had exits 1', () => {
  const root = lawRepo();
  const base = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  git(root, ['checkout', '-q', '-b', 'other']);
  put(root, 'notes.txt', 'x\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'other']);
  git(root, ['checkout', '-q', base]);
  put(root, 'notes2.txt', 'y\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'main']);
  git(root, ['merge', '--no-commit', '--no-ff', 'other']);
  put(root, 'AGENTS.md', lawHub(LAW_A));
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'Merge other\n');
  assert.equal(r.code, 1);
  assert.match(r.all, /Never do B/);
});

test('commit-msg: an invalid config in HEAD falls back to defaults with a warning and still judges', () => {
  const root = lawRepo({ '.agents/kit/config.json': '{nope' });
  put(root, '.agents/kit/config.json', CFG);
  put(root, 'AGENTS.md', lawHub(LAW_A));
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'fix config\n');
  assert.equal(r.code, 0, r.all);
  assert.match(r.err, /HEAD/);
});

test('commit-msg: an invalid config in the index fails closed', () => {
  const root = lawRepo();
  put(root, '.agents/kit/config.json', '{nope');
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'break config\n');
  assert.equal(r.code, 1);
  assert.match(r.err, /config\.json/);
});

test('commit-msg: the first commit (no HEAD) exits 0', () => {
  const root = makeRepo({ 'AGENTS.md': lawHub(LAW_A), '.agents/kit/config.json': CFG }, { commit: false, kit: true });
  git(root, ['add', '-A']);
  assert.equal(commitMsg(root, 'init\n').code, 0);
});

test('commit-msg: the lite profile exits 0', () => {
  const root = lawRepo({ '.agents/kit/config.json': JSON.stringify({ lawSections: ['Laws'], profile: 'lite' }) });
  put(root, 'AGENTS.md', lawHub(LAW_A));
  git(root, ['add', '-A']);
  assert.equal(commitMsg(root, 'drop b\n').code, 0);
});

test('commit-msg: rulesChangedTrailer "off" lets a full-profile removal through without a trailer', () => {
  const root = lawRepo({ '.agents/kit/config.json': JSON.stringify({ lawSections: ['Laws'], rulesChangedTrailer: 'off' }) });
  put(root, 'AGENTS.md', lawHub(LAW_A));
  git(root, ['add', '-A']);
  assert.equal(commitMsg(root, 'drop b\n').code, 0);
});

function staleRepo() {
  const root = makeRepo({
    'AGENTS.md': HUB,
    'docs/architecture/db.md': '---\ncovers: ["supabase/**"]\n---\n# DB\n',
    'supabase/x.sql': 'select 1;\n',
  }, { kit: true });
  git(root, ['branch', '-q', 'base']);
  git(root, ['config', 'branch.master.remote', '.']);
  git(root, ['config', 'branch.master.merge', 'refs/heads/base']);
  git(root, ['checkout', '-q', '-B', 'master']);
  return root;
}
const touchSql = (root, msg = 'sql') => { put(root, 'supabase/x.sql', `select ${Math.random()};\n`); git(root, ['commit', '-qam', msg]); };

test('stale: a covered change without a spoke change is listed, exit 0 by default', () => {
  const root = staleRepo();
  touchSql(root);
  const r = cli(root, 'stale');
  assert.equal(r.code, 0, r.all);
  assert.match(r.out, /docs\/architecture\/db\.md/);
});

test('stale --strict exits 1', () => {
  const root = staleRepo();
  touchSql(root);
  assert.equal(cli(root, 'stale', '--strict').code, 1);
});

test('stale: staleness "strict" in config exits 1 without the flag', () => {
  const root = staleRepo();
  put(root, '.agents/kit/config.json', JSON.stringify({ staleness: 'strict' }));
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'cfg']);
  git(root, ['branch', '-qf', 'base', 'HEAD']);
  touchSql(root);
  assert.equal(cli(root, 'stale').code, 1);
});

test('stale: a bare Docs-Reviewed trailer does not clear the spoke', () => {
  const root = staleRepo();
  put(root, 'supabase/x.sql', 'select 2;\n');
  git(root, ['commit', '-qam', 'sql\n\nDocs-Reviewed: docs/architecture/db.md']);
  const r = cli(root, 'stale', '--strict');
  assert.equal(r.code, 1, r.all);
  assert.match(r.out, /db\.md.*needs a reason/);
});

test('stale: a Docs-Reviewed trailer with a reason clears the spoke', () => {
  const root = staleRepo();
  put(root, 'supabase/x.sql', 'select 2;\n');
  git(root, ['commit', '-qam', 'sql\n\nDocs-Reviewed: docs/architecture/db.md no schema change']);
  const r = cli(root, 'stale', '--strict');
  assert.equal(r.code, 0, r.all);
  assert.doesNotMatch(r.out, /db\.md/);
});

test('stale: a bare trailer on a spoke that is not stale prints nothing', () => {
  const root = staleRepo();
  put(root, 'README.md', '# changed\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'readme\n\nDocs-Reviewed: docs/architecture/db.md']);
  const r = cli(root, 'stale', '--strict');
  assert.equal(r.code, 0, r.all);
  assert.doesNotMatch(r.out, /db\.md/);
});

test('stale: in warn mode a bare trailer prints needs a reason and exits 0', () => {
  const root = staleRepo();
  put(root, 'supabase/x.sql', 'select 2;\n');
  git(root, ['commit', '-qam', 'sql\n\nDocs-Reviewed: docs/architecture/db.md']);
  const r = cli(root, 'stale');
  assert.equal(r.code, 0, r.all);
  assert.match(r.out, /db\.md.*needs a reason/);
});

test('stale: changing the spoke too clears it', () => {
  const root = staleRepo();
  put(root, 'supabase/x.sql', 'select 3;\n');
  put(root, 'docs/architecture/db.md', '---\ncovers: ["supabase/**"]\n---\n# DB 2\n');
  git(root, ['commit', '-qam', 'both']);
  assert.equal(cli(root, 'stale', '--strict').code, 0);
});

test('stale: no upstream and no origin/HEAD skips with one line', () => {
  const root = makeRepo({ 'AGENTS.md': HUB }, { kit: true });
  const r = cli(root, 'stale');
  assert.equal(r.code, 0, r.all);
  assert.match(r.out, /skipped/);
});

function fakeHome(version) {
  const home = mkdtempSync(join(tmpdir(), 'agent-docs-home-'));
  if (version !== null) {
    mkdirSync(join(home, '.claude/skills/agent-docs/kit'), { recursive: true });
    writeFileSync(join(home, '.claude/skills/agent-docs/kit/VERSION'), `${version}\n`);
  }
  return home;
}
const notice = (root, home) => {
  const r = spawnSync(process.execPath, [installed(root), 'version-notice'], {
    cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, AGENT_DOCS_HOME: home },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

test('version-notice: a newer installed skill prints a systemMessage', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.agents/kit/VERSION': '2.0.0\n' }, { kit: true });
  const r = notice(root, fakeHome('2.1.0'));
  assert.equal(r.code, 0);
  assert.match(JSON.parse(r.out).systemMessage, /2\.1\.0/);
});

test('version-notice: compares as numbers, not strings', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.agents/kit/VERSION': '2.9.0\n' }, { kit: true });
  assert.match(JSON.parse(notice(root, fakeHome('2.10.0')).out).systemMessage, /2\.10\.0/);
});

test('version-notice: a newer skill installed as a Claude Code plugin counts too', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.agents/kit/VERSION': '2.0.0\n' }, { kit: true });
  const home = fakeHome(null);
  const kit = join(home, '.claude/plugins/cache/agent-tenets/agent-tenets/0.2.0/skills/agent-docs/kit');
  mkdirSync(kit, { recursive: true });
  writeFileSync(join(kit, 'VERSION'), '2.2.0\n');
  assert.match(JSON.parse(notice(root, home).out).systemMessage, /2\.2\.0/);
});

test('version-notice: equal, older or malformed versions print nothing', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.agents/kit/VERSION': '2.0.0\n' }, { kit: true });
  for (const v of ['2.0.0', '1.9.9', 'banana', null]) {
    const r = notice(root, fakeHome(v));
    assert.equal(r.code, 0);
    assert.equal(r.out, '');
  }
});

test('version-notice: .githooks with core.hooksPath unset prints a notice', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.agents/kit/VERSION': '2.0.0\n', '.githooks/pre-commit': '#!/bin/sh\n' }, { kit: true });
  const r = notice(root, fakeHome(null));
  assert.match(JSON.parse(r.out).systemMessage, /core\.hooksPath/);
});

test('version-notice: prints nothing and exits 0 outside a repo', () => {
  const r = notice(mkdtempSync(join(tmpdir(), 'agent-docs-nogit-')), fakeHome('9.9.9'));
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
});

// ---- fix round 1 ----
test('commit-msg: a SyncError in the HEAD tree (bad directory name) warns and does not block the fixing commit', () => {
  const root = lawRepo({ 'Foo Bar/AGENTS.md': `# D\n\n${LAW_B}\n` });
  mkdirSync(join(root, 'foo-bar'), { recursive: true });
  git(root, ['mv', 'Foo Bar/AGENTS.md', 'foo-bar/AGENTS.md']);
  const r = commitMsg(root, 'rename dir\n');
  assert.equal(r.code, 0, r.all);
  assert.match(r.err, /HEAD/);
});

test('commit-msg: a reworded law counts as a removal', () => {
  const root = lawRepo();
  put(root, 'AGENTS.md', lawHub(LAW_A, '- Never do B any more, see [b](docs/b.md).'));
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'reword\n');
  assert.equal(r.code, 1);
  assert.match(r.all, /Never do B, see/);
});

test('commit-msg: an empty Rules-Changed value is not a trailer', () => {
  const root = lawRepo();
  put(root, 'AGENTS.md', lawHub(LAW_A));
  git(root, ['add', '-A']);
  assert.equal(commitMsg(root, 'drop b\n\nRules-Changed:\n').code, 1);
  assert.equal(commitMsg(root, 'drop b\n\nRules-Changed:   \n').code, 1);
});

test('commit-msg: a commit that changes only the managed block passes', () => {
  const blk = (t) => `<!-- agent-docs:begin -->\n- ${t}\n<!-- agent-docs:end -->`;
  const hub = (t) => `# Hub\n\n## Laws\n\n${LAW_A}\n\n${blk(t)}\n`;
  const root = lawRepo({ 'AGENTS.md': hub('block one') });
  put(root, 'AGENTS.md', hub('block two'));
  git(root, ['add', '-A']);
  assert.equal(commitMsg(root, 'regen block\n').code, 0);
});

test('commit-msg: an invalid config in MERGE_HEAD falls back to defaults with a warning', () => {
  const root = lawRepo();
  const base = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  git(root, ['checkout', '-q', '-b', 'other']);
  put(root, '.agents/kit/config.json', '{nope');
  git(root, ['commit', '-qam', 'other breaks config']);
  git(root, ['checkout', '-q', base]);
  put(root, 'notes.txt', 'x\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'main']);
  git(root, ['merge', '--no-commit', '--no-ff', 'other']);
  put(root, '.agents/kit/config.json', CFG);
  git(root, ['add', '-A']);
  const r = commitMsg(root, 'Merge other\n');
  assert.equal(r.code, 0, r.all);
  assert.match(r.err, /MERGE_HEAD/);
});

test('stale: files changed only upstream do not count (merge-base range)', () => {
  const root = staleRepo();
  git(root, ['checkout', '-q', 'base']);
  put(root, 'supabase/x.sql', 'select upstream;\n');
  git(root, ['commit', '-qam', 'upstream sql']);
  git(root, ['checkout', '-q', 'master']);
  put(root, 'src/y.ts', 'export {};\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'local ts']);
  const r = cli(root, 'stale', '--strict');
  assert.equal(r.code, 0, r.all);
  assert.doesNotMatch(r.out, /db\.md/);
});

// ---- the CLI only runs as the kit installed at the repo toplevel ----
test('the skill\'s own kit dir refuses to sync a repo it was not installed in', () => {
  const root = makeRepo({ 'AGENTS.md': HUB });
  const r = spawnSync(process.execPath, [CLI, 'sync'], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /not the one installed at the repo root/);
  assert.match(r.stderr, /install-kit\.mjs/);
  assert.equal(git(root, ['status', '--porcelain']), '');
});

test('a kit installed in a subdirectory refuses, so sync never writes the toplevel with the default config', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, 'pkg/README.md': 'x\n' });
  const sub = join(root, 'pkg');
  const nested = join(sub, '.agents/kit');
  cpSync(dirname(CLI), nested, { recursive: true });
  const n = spawnSync(process.execPath, [join(nested, 'agent-docs.mjs'), 'sync'], { cwd: sub, encoding: 'utf8', windowsHide: true });
  assert.equal(n.status, 1, n.stdout + n.stderr);
  assert.match(n.stderr, /not the one installed at the repo root/);
  assert.equal(git(root, ['status', '--porcelain', '--', 'AGENTS.md']), '');
});

test('version-notice from a misplaced kit stays silent and exits 0', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.agents/kit/VERSION': '2.0.0\n', '.githooks/pre-commit': '#!/bin/sh\n' });
  const r = spawnSync(process.execPath, [CLI, 'version-notice'], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, AGENT_DOCS_HOME: fakeHome('2.1.0') } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout + r.stderr, '');
});

test('the installed kit at the toplevel runs, also from a subdirectory', () => {
  const root = fresh({ 'sub/x.txt': 'x\n' });
  const r = spawnSync(process.execPath, [join(root, '.agents/kit/agent-docs.mjs'), 'check'], { cwd: join(root, 'sub'), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

const head = (root) => git(root, ['rev-parse', 'HEAD']).trim();
const commitAll = (root, msg) => { git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', msg]); };
const range = (root, ...args) => cli(root, 'commit-msg', '--range', ...args);

test('commit-msg --range: a commit removing a law without a trailer exits 1 naming it', () => {
  const root = lawRepo(); const base = head(root);
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'drop b');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1, r.all);
  assert.match(r.err, /"drop b"/); assert.match(r.err, /Never do B/); assert.match(r.err, /Reword/);
});
test('commit-msg --range: the trailer on that commit lets it through', () => {
  const root = lawRepo(); const base = head(root);
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'drop b\n\nRules-Changed: merged');
  assert.equal(range(root, `${base}..HEAD`).code, 0);
});
test('commit-msg --range: restoring the line later does not excuse the earlier commit', () => {
  const root = lawRepo(); const base = head(root);
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'drop b');
  put(root, 'AGENTS.md', lawHub(LAW_A, LAW_B)); commitAll(root, 'restore b');
  assert.equal(range(root, `${base}..HEAD`).code, 1);
});
test('commit-msg --range: a merge dropping a line both parents had exits 1', () => {
  const root = lawRepo(); const base = head(root);
  const main = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  git(root, ['checkout', '-q', '-b', 'other']); put(root, 'n1.txt', 'x\n'); commitAll(root, 'other');
  git(root, ['checkout', '-q', main]); put(root, 'n2.txt', 'y\n'); commitAll(root, 'main');
  git(root, ['merge', '--no-commit', '--no-ff', 'other']);
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'Merge other');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1); assert.match(r.err, /"Merge other"/);
});
test('commit-msg --range: a parentless commit from an unrelated-history merge exits 0', () => {
  const root = lawRepo();
  const main = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  git(root, ['checkout', '-q', '--orphan', 'side']);
  git(root, ['commit', '-q', '-m', 'side root']);          // same tree, kit included, no parent
  git(root, ['checkout', '-q', main]);
  const pre = head(root);
  git(root, ['merge', '-q', '--allow-unrelated-histories', 'side', '-m', 'merge side']);
  assert.equal(range(root, `${pre}..HEAD`).code, 0);
});
test('commit-msg --range: an unknown revision exits non-zero and names it', () => {
  const root = lawRepo();
  const r = range(root, 'deadbeef..HEAD');
  assert.notEqual(r.code, 0); assert.match(r.err, /deadbeef/); assert.doesNotMatch(r.err, /agent-docs: .*agent-docs:/);
});
test('commit-msg --range: an invalid config mid-range fails closed naming the commit, even if fixed later', () => {
  const root = lawRepo(); const base = head(root);
  put(root, '.agents/kit/config.json', '{nope'); commitAll(root, 'break config');
  const bad = head(root).slice(0, 7);
  put(root, '.agents/kit/config.json', CFG); commitAll(root, 'fix config');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1); assert.match(r.err, new RegExp(bad)); assert.match(r.err, /config\.json/);
});
test('commit-msg --range: an invalid config in a parent warns and still judges', () => {
  const root = lawRepo({ '.agents/kit/config.json': '{nope' }); const base = head(root);
  put(root, '.agents/kit/config.json', CFG); put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'fix and drop');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 0, r.all);
  assert.match(r.err, /judging that tree with the default config/);
});
test('commit-msg --range: history that is lite throughout is not judged', () => {
  const root = lawRepo({ '.agents/kit/config.json': JSON.stringify({ lawSections: ['Laws'], profile: 'lite' }) });
  const base = head(root);
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'drop b');
  assert.equal(range(root, `${base}..HEAD`).code, 0);
});
test('commit-msg --range: history with the trailer rule off throughout is not judged', () => {
  const root = lawRepo({ '.agents/kit/config.json': JSON.stringify({ lawSections: ['Laws'], rulesChangedTrailer: 'off' }) });
  const base = head(root);
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'drop b');
  assert.equal(range(root, `${base}..HEAD`).code, 0);
});
test('commit-msg --range: history from before the kit install is not judged', () => {
  const root = makeRepo({ 'AGENTS.md': lawHub(LAW_A, LAW_B), '.agents/kit/config.json': CFG });
  const base = head(root);
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'drop b before the kit');
  cpSync(dirname(CLI), join(root, '.agents/kit'), { recursive: true }); commitAll(root, 'install kit');
  assert.equal(range(root, `${base}..HEAD`).code, 0);
});
test('commit-msg --range: deleting the kit in the dropping commit is still judged', () => {
  const root = lawRepo(); const base = head(root);
  git(root, ['rm', '-q', '.agents/kit/agent-docs.mjs']); put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'drop b without kit');
  git(root, ['checkout', base, '--', '.agents/kit/agent-docs.mjs']); commitAll(root, 'restore kit');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1); assert.match(r.err, /"drop b without kit"/);
});
test('commit-msg --range: flipping to lite in the dropping commit is still judged', () => {
  const root = lawRepo(); const base = head(root);
  put(root, '.agents/kit/config.json', JSON.stringify({ lawSections: ['Laws'], profile: 'lite' }));
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'lite and drop b');
  assert.equal(range(root, `${base}..HEAD`).code, 1);
});
test('commit-msg --range: a commit that turns the trailer rule off while dropping a law is still judged', () => {
  const root = lawRepo(); const base = head(root);
  put(root, '.agents/kit/config.json', JSON.stringify({ lawSections: ['Laws'], profile: 'full', rulesChangedTrailer: 'off' }));
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'trailer off and drop b');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1, r.all);
  assert.match(r.err, /"trailer off and drop b"/); assert.match(r.err, /Never do B/);
});
test('commit-msg --range: a SHA-256 repository is judged, not skipped', (t) => {
  let root;
  try {
    root = makeRepo({ 'AGENTS.md': lawHub(LAW_A, LAW_B), '.agents/kit/config.json': CFG }, { kit: true, objectFormat: 'sha256' });
  } catch { t.skip('this git cannot create a SHA-256 repository'); return; }
  const base = head(root);
  assert.equal(base.length, 64);
  put(root, 'AGENTS.md', lawHub(LAW_A)); commitAll(root, 'drop b');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1, r.all);
  assert.match(r.err, /"drop b"/); assert.match(r.err, /Never do B/);
});
/** Three commits (first, second, third) on a full-profile repo, cloned with --depth 2: the first is missing in the clone. */
function shallowClone() {
  const root = lawRepo(); const first = head(root);
  put(root, 'n1.txt', 'x\n'); commitAll(root, 'second'); const second = head(root);
  put(root, 'n2.txt', 'y\n'); commitAll(root, 'third'); const third = head(root);
  const dir = mkdtempSync(join(tmpdir(), 'agent-docs-shallow-'));
  const clone = join(dir, 'c');
  git(root, ['clone', '-q', '--depth', '2', pathToFileURL(root).href, clone]);
  return { clone, dir, first, second, third };
}
test('commit-msg --range and stale --base refuse a shallow clone, naming the fix', () => {
  const { clone, dir, second, third } = shallowClone();
  try {
    const r = range(clone, `${second}..${third}`);
    assert.equal(r.code, 1, r.all); assert.match(r.err, /shallow/); assert.match(r.err, /fetch-depth: 0/);
    const s = cli(clone, 'stale', '--base', second);
    assert.equal(s.code, 1, s.all); assert.match(s.err, /shallow/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('a range end missing from a shallow clone is reported as not a commit, not as shallow', () => {
  const { clone, dir, first, third } = shallowClone();
  try {
    const r = range(clone, `${first}..${third}`);
    assert.equal(r.code, 1, r.all); assert.match(r.err, /is not a commit in this checkout/); assert.doesNotMatch(r.err, /shallow/);
    const s = cli(clone, 'stale', '--base', first);
    assert.equal(s.code, 1, s.all); assert.match(s.err, /is not a commit in this checkout/); assert.doesNotMatch(s.err, /shallow/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('commit-msg --range: a law removed with a non-ASCII directory is reported', () => {
  const root = lawRepo({ 'docs/ñ/AGENTS.md': `# D\n\n${LAW_C}\n` }); const base = head(root);
  git(root, ['rm', '-q', 'docs/ñ/AGENTS.md']); commitAll(root, 'drop nested');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1, r.all); assert.match(r.err, /Never do C/);
});
test('commit-msg --range: a commit that drops a lawSections entry is reported', () => {
  const two = JSON.stringify({ lawSections: ['Laws', 'More laws'] });
  const hub = `# Hub\n\n## Laws\n\n${LAW_A}\n\n## More laws\n\n${LAW_B}\n`;
  const root = lawRepo({ 'AGENTS.md': hub, '.agents/kit/config.json': two }); const base = head(root);
  put(root, '.agents/kit/config.json', CFG); commitAll(root, 'stop treating more laws as law');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1, r.all); assert.match(r.err, /Never do B/); assert.doesNotMatch(r.err, /Never do A/);
});
test('commit-msg --range: a commit that vendors a rules directory is reported', () => {
  const root = lawRepo({ 'docs/AGENTS.md': `# D\n\n${LAW_C}\n` }); const base = head(root);
  put(root, '.agents/kit/config.json', JSON.stringify({ lawSections: ['Laws'], vendored: ['docs/'] })); commitAll(root, 'vendor docs');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1, r.all); assert.match(r.err, /Never do C/);
});
test('commit-msg --range: an invalid base config is left to check --staged', () => {
  const root = lawRepo({ '.agents/kit/config.json': '{nope' }); const base = head(root);
  put(root, 'src/x', 'x\n'); commitAll(root, 'unrelated');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 0, r.all);
});
test('commit-msg --range: an unknown config key warns once', () => {
  const cfg = JSON.stringify({ lawSections: ['Laws'], futureKey: 1 });
  const root = lawRepo({ '.agents/kit/config.json': cfg }); const base = head(root);
  for (let i = 1; i <= 5; i++) { put(root, 'AGENTS.md', `${lawHub(LAW_A, LAW_B)}\nnote ${i}\n`); commitAll(root, `edit ${i}`); }
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 0, r.all);
  assert.equal(r.err.split('unknown config key futureKey').length - 1, 1, r.err);
});
test('commit-msg --range and a msgfile together is a usage error naming --range', () => {
  const root = lawRepo();
  const r = cli(root, 'commit-msg', msgFile(root, 'x\n'), '--range', 'HEAD..HEAD');
  assert.equal(r.code, 2); assert.match(r.err, /--range <A>\.\.<B>/);
});
test('commit-msg --range with "a...b" is a usage error naming --range', () => {
  const root = lawRepo();
  const r = range(root, 'HEAD...HEAD');
  assert.equal(r.code, 2); assert.match(r.err, /--range <A>\.\.<B>/);
});

test('stale --base: a covered change since the base is listed with no upstream', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, 'docs/architecture/db.md': '---\ncovers: ["supabase/**"]\n---\n# DB\n', 'supabase/x.sql': 'select 1;\n' }, { kit: true });
  const base = git(root, ['rev-parse', 'HEAD']).trim();
  touchSql(root);
  const r = cli(root, 'stale', '--base', base);
  assert.equal(r.code, 0, r.all); assert.match(r.out, /docs\/architecture\/db\.md/);
});
test('stale --base with staleness strict exits 1', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, 'docs/architecture/db.md': '---\ncovers: ["supabase/**"]\n---\n# DB\n', 'supabase/x.sql': 'select 1;\n', '.agents/kit/config.json': JSON.stringify({ staleness: 'strict' }) }, { kit: true });
  const base = git(root, ['rev-parse', 'HEAD']).trim();
  touchSql(root);
  assert.equal(cli(root, 'stale', '--base', base).code, 1);
});
test('stale --base: an unknown ref exits non-zero and names it', () => {
  const root = staleRepo();
  const r = cli(root, 'stale', '--base', 'nope');
  assert.notEqual(r.code, 0); assert.match(r.err, /nope/);
});
test('stale --base wins over the upstream', () => {
  const root = staleRepo();
  const before = git(root, ['rev-parse', 'HEAD']).trim();
  touchSql(root);
  git(root, ['branch', '-qf', 'base', 'HEAD']);          // upstream now level with HEAD
  const r = cli(root, 'stale', '--base', before);
  assert.match(r.out, /db\.md/);
});
test('--base is not accepted by check', () => {
  assert.equal(cli(staleRepo(), 'check', '--base', 'HEAD').code, 2);
});
test('commit-msg --range: a commit that renames a rules file away is reported', () => {
  const root = lawRepo({ 'docs/x/AGENTS.md': `# D\n\n${LAW_C}\n` }); const base = head(root);
  git(root, ['mv', 'docs/x/AGENTS.md', 'docs/x/RULES.md']); commitAll(root, 'rename rules away');
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 1, r.all); assert.match(r.err, /Never do C/);
});
test('commit-msg --range: an invalid parent config warns once', () => {
  const root = lawRepo({ '.agents/kit/config.json': '{nope' }); const base = head(root);
  const main = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  git(root, ['checkout', '-q', '-b', 'other']); put(root, '.agents/kit/config.json', CFG); put(root, 'a.txt', 'a\n'); commitAll(root, 'other');
  git(root, ['checkout', '-q', main]); put(root, '.agents/kit/config.json', CFG); put(root, 'b.txt', 'b\n'); commitAll(root, 'main');
  git(root, ['merge', '-q', '--no-edit', 'other']);
  const r = range(root, `${base}..HEAD`);
  assert.equal(r.code, 0, r.all);
  assert.equal(r.err.split('has an invalid .agents/kit/config.json').length - 1, 1, r.err);
});
