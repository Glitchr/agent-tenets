import '../testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, appendFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeRepo, cleanup } from '../testkit.mjs';
import { git, workingFiles, trackedFiles, showFile, indexModes, stagedTexts } from '../../../skills/agent-docs/kit/lib/git.mjs';
import { readText } from '../../../skills/agent-docs/kit/lib/fsio.mjs';
import { parseConfig, DEFAULT_CONFIG } from '../../../skills/agent-docs/kit/lib/config.mjs';
import { planSync, applySync } from '../../../skills/agent-docs/kit/lib/sync.mjs';
import { manifestText } from '../../../skills/agent-docs/kit/lib/manifest.mjs';
import { runChecks } from '../../../skills/agent-docs/kit/lib/checks.mjs';

after(cleanup);
const KIT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'skills', 'agent-docs', 'kit');
// The release under test is whatever kit/VERSION says, so a version bump never breaks these tests.
const V = readFileSync(join(KIT, 'VERSION'), 'utf8').trim();
const cfgFor = (o = {}) => parseConfig(JSON.stringify({ lawSections: ['Laws'], ...o }));
const HUB = '# Hub\n\n## Domains index\n\n| Area | Doc |\n| --- | --- |\n| A | [a](docs/architecture/a.md) |\n\n## Laws\n\n- Do the thing, see [a](docs/architecture/a.md).\n';
const SPOKE = '---\ncovers: [src/]\n---\n# A\n\nSee `src/a.ts`.\n';
const BASE = { 'AGENTS.md': HUB, 'docs/architecture/a.md': SPOKE, 'src/a.ts': 'export const a = 1;\n' };

function ctxFor(root, config, staged = false) {
  const tracked = staged ? trackedFiles(root) : workingFiles(root);
  return { root, config, tracked, read: staged ? (r) => showFile(root, ':', r) : (r) => readText(root, r) };
}
function synced(files = {}, config = cfgFor(), opts = {}) {
  const root = makeRepo({ ...BASE, ...files }, { kit: true, ...opts });
  const tracked = workingFiles(root);
  applySync(root, planSync({ root, config, files: tracked, read: (r) => readText(root, r), modes: indexModes(root, tracked) }));
  return root;
}
const run = (root, config = cfgFor(), opts = { profile: config.profile }, staged = false) => runChecks(ctxFor(root, config, staged), opts);
const ids = (f) => f.map((x) => x.id);
const put = (root, rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
function skillDir() {
  const d = mkdtempSync(join(tmpdir(), 'agent-docs-skill-'));
  mkdirSync(join(d, 'manifests'));
  return d;
}

test('a freshly synced repo is clean under full and lite', () => {
  assert.deepEqual(run(synced()), []);
  const lite = cfgFor({ profile: 'lite' });
  assert.deepEqual(run(synced({}, lite), lite), []);
});

test('K1 fires on a 200-line hub', () => {
  const root = synced({ 'AGENTS.md': HUB + '\n'.repeat(200) });
  assert.ok(ids(run(root)).includes('K1'));
});

test('K2 fires on CLAUDE.md and CLAUDE.local.md, not under a vendored dir', () => {
  const root = synced({ 'node_modules/x/CLAUDE.md': 'x\n' });
  assert.ok(!ids(run(root)).includes('K2'));
  put(root, 'sub/CLAUDE.md', 'x\n');
  const f = run(root).filter((x) => x.id === 'K2');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /sub\/CLAUDE\.md/);
  put(root, 'CLAUDE.local.md', 'x\n');
  assert.equal(run(root).filter((x) => x.id === 'K2').length, 2);
});

test('K3: edited managed block, orphan adapter and a non-executable hook', () => {
  const root = synced({}, cfgFor(), {});
  git(root, ['config', 'core.fileMode', 'false']);
  git(root, ['add', '-A']);
  const hubText = readText(root, 'AGENTS.md');
  put(root, 'AGENTS.md', hubText.replace('Repo-wide must-follow', 'Hand-edited'));
  put(root, '.claude/rules/ghost.md', '---\npaths:\n  - "ghost/**"\n---\n<!-- agent-docs:generated -->\n@../../ghost/AGENTS.md\n');
  const f = run(root).filter((x) => x.id === 'K3');
  assert.ok(f.some((x) => x.message.includes('AGENTS.md')));
  assert.ok(f.some((x) => x.message.includes('.claude/rules/ghost.md')));
  const mode = f.find((x) => x.message.includes('.githooks/pre-commit'));
  assert.ok(mode, 'mode finding names the hook');
  assert.match(mode.message, /100644/);
});

test('K4 needs claudeMdExcludes only when claude-code is a tool', () => {
  const root = synced();
  const s = JSON.parse(readText(root, '.claude/settings.json'));
  s.claudeMdExcludes = s.claudeMdExcludes.filter((e) => e !== '**/vendor/**');
  put(root, '.claude/settings.json', JSON.stringify(s));
  const f = run(root).filter((x) => x.id === 'K4');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /vendor/);
  const agyOnly = cfgFor({ tools: ['agy'] });
  assert.ok(!ids(run(root, agyOnly)).includes('K4'));
});

test('K5 is a warning by default, an error when configured, and absent from lite', () => {
  const root = synced({ 'docs/architecture/a.md': SPOKE + '\nAlso `src/gone.ts`.\n' });
  const f = run(root).filter((x) => x.id === 'K5');
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'warn');
  assert.equal(run(root, cfgFor({ referenceCheck: 'error' })).find((x) => x.id === 'K5').level, 'error');
  assert.ok(!ids(run(root, cfgFor({ profile: 'lite' }))).includes('K5'));
});

test('K5 does not scan the managed block or the generated maintaining doc', () => {
  const root = synced();
  assert.ok(readText(root, 'AGENTS.md').includes('.claude/rules/claude.md'));
  assert.deepEqual(run(root).filter((x) => x.id === 'K5'), []);
});

test('K5 call-shaped identifiers look in tracked non-markdown files only', () => {
  const doc = SPOKE + '\nUse `fn_user_can()`.\n';
  const root = synced({ 'docs/architecture/a.md': doc });
  assert.equal(run(root).filter((x) => x.id === 'K5').length, 1);
  put(root, 'src/b.sql', 'create function fn_user_can() returns int;\n');
  assert.deepEqual(run(root).filter((x) => x.id === 'K5'), []);
});

test('K6: too long, or no link to a .md file; lite skips it', () => {
  const long = `- ${'word '.repeat(70)}[a](docs/architecture/a.md)\n`;
  const root = synced({ 'AGENTS.md': HUB + long + '- No link here.\n- Anchor ok [a](docs/architecture/a.md#x).\n' });
  const f = run(root).filter((x) => x.id === 'K6');
  assert.equal(f.length, 2);
  assert.ok(f.some((x) => /No link here/.test(x.message)));
  assert.ok(!ids(run(root, cfgFor({ profile: 'lite' }))).includes('K6'));
});

test('K6 covers every top-level bullet of a directory AGENTS.md', () => {
  const root = synced({ 'api/AGENTS.md': '# api\n\n- Bare rule.\n' });
  assert.ok(run(root).some((x) => x.id === 'K6' && /Bare rule/.test(x.message)));
});

test('K7 flags a Canary line in instruction files', () => {
  const root = synced({ 'AGENTS.md': HUB + '\nCanary 1234\n' });
  assert.equal(run(root).filter((x) => x.id === 'K7').length, 1);
  put(root, '.claude/rules/claude.md', 'Canary x\n');
  assert.equal(run(root).filter((x) => x.id === 'K7').length, 2);
  assert.equal(run(root, cfgFor({ profile: 'lite' })).filter((x) => x.id === 'K7').length, 2);
});

test('K8: an unlinked architecture doc is an error; missing covers is a warning', () => {
  const root = synced({ 'docs/architecture/b.md': '# B\n', 'docs/architecture/README.md': '# R\n' });
  const f = run(root).filter((x) => x.id === 'K8');
  assert.ok(f.some((x) => x.level === 'error' && /b\.md/.test(x.message)));
  assert.ok(f.some((x) => x.level === 'warn' && /b\.md/.test(x.message)));
  assert.ok(!f.some((x) => /README|a\.md/.test(x.message)));
  assert.ok(!ids(run(root, cfgFor({ profile: 'lite' }))).includes('K8'));
});

test('K9 in the repo compares with MANIFEST', () => {
  const root = synced();
  appendFileSync(join(root, '.agents/kit/lib/text.mjs'), '// tampered\n');
  const f = run(root).filter((x) => x.id === 'K9');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /lib\/text\.mjs/);
});

test('K9 with a skill dir compares with manifests/<VERSION>, which a branch cannot edit', () => {
  const root = synced();
  const sd = skillDir();
  assert.match(run(root, cfgFor(), { profile: 'full', skillKitDir: sd }).find((x) => x.id === 'K9').message, /unknown kit release/);
  writeFileSync(join(sd, 'manifests', V), manifestText(KIT));
  assert.deepEqual(run(root, cfgFor(), { profile: 'full', skillKitDir: sd }).filter((x) => x.id === 'K9'), []);
  // A deliberate edit that also updates the in-repo MANIFEST still differs from the release.
  appendFileSync(join(root, '.agents/kit/lib/text.mjs'), '// edited\n');
  const kitDir = join(root, '.agents/kit');
  const lines = manifestText(kitDir).split('\n').filter((l) => l && !l.endsWith('  MANIFEST'));
  put(root, '.agents/kit/MANIFEST', lines.join('\n') + '\n');
  assert.deepEqual(run(root).filter((x) => x.id === 'K9'), []);
  const f = run(root, cfgFor(), { profile: 'full', skillKitDir: sd }).filter((x) => x.id === 'K9');
  assert.equal(f.length, 1);
  assert.ok(f[0].message.includes(`release ${V}`), f[0].message);
});

test('K10 flags a vendored skill', () => {
  const root = synced({ '.claude/skills/agent-docs/SKILL.md': 'x\n' });
  assert.ok(ids(run(root)).includes('K10'));
  const root2 = synced({ '.agents/skills/agent-docs/SKILL.md': 'x\n' });
  assert.ok(ids(run(root2, cfgFor({ profile: 'lite' }))).includes('K10'));
});

test('S1 flags an ignored kit path, only with a skill dir', () => {
  const root = synced({ '.gitignore': '.agents/\n' });
  const sd = skillDir();
  writeFileSync(join(sd, 'manifests', V), manifestText(KIT));
  assert.ok(!ids(run(root)).includes('S1'));
  const f = run(root, cfgFor(), { profile: 'full', skillKitDir: sd }).filter((x) => x.id === 'S1');
  assert.ok(f.length >= 1 && f.every((x) => x.message.includes('.agents/')));
  const clean = synced();
  assert.deepEqual(run(clean, cfgFor(), { profile: 'full', skillKitDir: sd }).filter((x) => x.id === 'S1'), []);
});

test('K9 rejects a VERSION that is not a release number, before building any path', () => {
  const root = synced();
  const sd = skillDir();
  writeFileSync(join(sd, 'manifests', V), manifestText(KIT));
  put(root, '.agents/kit/VERSION', '../../x\n');
  const f = run(root, cfgFor(), { profile: 'full', skillKitDir: sd }).filter((x) => x.id === 'K9');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /invalid kit version "\.\.\/\.\.\/x"/);
  assert.match(f[0].fix, /\.agents\/kit\/VERSION/);
});

test('K9 passes for the current VERSION with a valid manifest', () => {
  const root = synced();
  const sd = skillDir();
  writeFileSync(join(sd, 'manifests', V), manifestText(KIT));
  assert.deepEqual(run(root, cfgFor(), { profile: 'full', skillKitDir: sd }).filter((x) => x.id === 'K9'), []);
});

test('K9 errors on an empty or garbage manifest', () => {
  const root = synced();
  const sd = skillDir();
  writeFileSync(join(sd, 'manifests', V), 'garbage\n');
  assert.equal(run(root, cfgFor(), { profile: 'full', skillKitDir: sd }).filter((x) => x.id === 'K9').length, 1);
  put(root, '.agents/kit/MANIFEST', '');
  const f = run(root).filter((x) => x.id === 'K9');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /no entries/);
});

test('K5 staged: sources are read in one batch, and the findings match the working tree', () => {
  const doc = `${SPOKE}\nUse \`fn_x()\`, \`bigid()\`, \`binid()\`, \`$dollar()\`, \`wide_ñ()\`, \`absent_one()\`, \`Cls.method()\`.\n`;
  const root = synced({
    'docs/architecture/a.md': doc,
    'src/x.ts': 'const fn_x = 1; const $dollar = 2; const wide_ñ = 3;\n',
    'src/big.ts': `${'//\n'.repeat(400000)} bigid\n`,
    'src/bin.dat': 'binid\0',
    'src/m.ts': 'class Cls { method() {} }\n',
  });
  git(root, ['add', '-A']);
  const working = run(root).filter((x) => x.id === 'K5');
  const reads = [];
  const ctx = ctxFor(root, cfgFor(), true);
  const read = ctx.read;
  ctx.read = (r) => { if (r.startsWith('src/')) throw new Error(`per-file read of ${r}`); return read(r); };
  ctx.readMany = (paths) => { reads.push(paths.length); return stagedTexts(root, paths, { maxBytes: 3 << 20 }); };
  const staged = runChecks(ctx, { profile: 'full' }).filter((x) => x.id === 'K5');
  assert.deepEqual(staged, working);
  assert.equal(working.length, 3, JSON.stringify(working));
  assert.equal(reads.length, 1);
  put(root, 'src/x.ts', 'nothing\n');
  assert.deepEqual(runChecks(ctx, { profile: 'full' }).filter((x) => x.id === 'K5'), working);
});

test('K6 warns once per law section that holds no `- ` bullets (a hub written with `*` bullets loses its protection)', () => {
  const star = '# Hub\n\n## Domains index\n\n| Area | Doc |\n| --- | --- |\n| A | [a](docs/architecture/a.md) |\n\n## Laws\n\n* Do the thing, see [a](docs/architecture/a.md).\n';
  const root = synced({ 'AGENTS.md': star });
  const f = run(root).filter((x) => x.id === 'K6');
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].level, 'warn');
  assert.match(f[0].message, /Laws/);
  assert.match(f[0].fix, /- /);
  assert.deepEqual(run(synced()).filter((x) => x.id === 'K6'), []);
  assert.deepEqual(run(root, cfgFor({ lawSections: ['Nope'] })).filter((x) => x.id === 'K6'), [], 'no such section: nothing to warn about');
});

// 2.3.1: on the full profile an empty lawSections made K6 check zero hub lines and pass in silence.
test('K6 warns when the full profile names no law sections; lite does not', () => {
  const root = synced();
  const f = run(root, cfgFor({ lawSections: [] })).filter((x) => x.id === 'K6');
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].level, 'warn');
  assert.match(f[0].message, /lawSections/);
  assert.match(f[0].fix, /config\.json/);
  assert.deepEqual(run(root, cfgFor({ lawSections: [], profile: 'lite' })).filter((x) => x.id === 'K6'), []);
});

test('K3: a hand-edited CI workflow, and a generated one left behind with ci off, each name the fix', () => {
  const on = cfgFor({ ci: 'github' });
  const root = synced({}, on);
  const wf = '.github/workflows/agent-docs.yml';
  put(root, wf, readText(root, wf).replace('timeout-minutes: 10', 'timeout-minutes: 50'));
  assert.ok(run(root, on).some((x) => x.id === 'K3' && x.message.includes(wf)));
  const orphan = synced({}, on);
  const f = run(orphan, cfgFor()).find((x) => x.id === 'K3' && x.message.includes(wf));
  assert.ok(f, 'orphan workflow reported');
  assert.match(f.message, /`ci` is not "github"/);
  assert.doesNotMatch(f.message, /AGENTS\.md/);
});

test('CI: the workflow\'s run line passes on a depth-1 clone of a full-profile repo with a submodule', () => {
  const config = { profile: 'full', lawSections: ['Laws'], ci: 'github' };
  const root = synced({ '.agents/kit/config.json': JSON.stringify(config), 'docs/architecture/a.md': SPOKE.replace('See `src/a.ts`.', 'See `src/a.ts` and `a()`.') },
    cfgFor(config), { husky: true });
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'base']);
  git(root, ['update-index', '--add', '--cacheinfo', `160000,${git(root, ['rev-parse', 'HEAD']).trim()},sub`]);
  git(root, ['commit', '-q', '-m', 'submodule']);
  const clone = mkdtempSync(join(tmpdir(), 'agent-docs-ci-'));
  git(clone, ['clone', '-q', '--depth', '1', pathToFileURL(root).href, 'repo']);
  const repo = join(clone, 'repo');
  mkdirSync(join(repo, 'sub'), { recursive: true });
  const line = readFileSync(join(KIT, 'templates', 'ci-github.yml'), 'utf8').match(/^\s*- run: (.+)$/m)[1].trim().split(/\s+/);
  assert.equal(line[0], 'node');
  const r = spawnSync(process.execPath, line.slice(1), { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, `${line.join(' ')}: ${r.stdout}${r.stderr}`);
});
