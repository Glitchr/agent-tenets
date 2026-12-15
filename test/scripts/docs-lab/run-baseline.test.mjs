import '../../kit/testkit.mjs';
import { makeTempDir, cleanup } from '../../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from '../../../scripts/docs-lab/lib/proc.mjs';
import { main } from '../../../scripts/docs-lab/run.mjs';
import { main as grade } from '../../../scripts/docs-lab/grade.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
const FAKE = join(HERE, 'fake-agent.mjs');
const sha = git(ROOT, ['rev-parse', 'HEAD']).trim();
const root = makeTempDir('docs-lab-base-');
const CFG = JSON.parse(readFileSync(join(ROOT, 'scripts', 'docs-lab', 'tasks.json'), 'utf8'));
const OPTS = { kitRef: 'HEAD', kitSha: sha, claudeConfig: null, agyHome: null, noClaudeaiMcp: false, cliVersions: { claude: 'fake', agy: 'fake' }, agents: CFG.agents, fakeAgent: true };

function smokeDir(name, patch = {}) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const smoke = {
    options: { ...OPTS },
    leakLines: [], claude: { ok: true }, ...patch,
  };
  writeFileSync(join(dir, 'smoke.json'), JSON.stringify(smoke));
  writeFileSync(join(dir, 'builtin-skills.json'), '[]');
  return dir;
}

const args = (lab, smoke, more = []) => ['--stage', 'baseline', '--lab', lab, '--smoke', smoke, '--kit-ref', 'HEAD',
  '--agent-cmd', FAKE, '--trials', '2', '--tasks', 'M1,C1', '--tools', 'claude', ...more];

test('baseline refuses an unisolated run before creating anything', async () => {
  const smoke = smokeDir('smoke-iso');
  const base = (tools, ...more) => ['--stage', 'baseline', '--lab', join(root, 'lab-iso'), '--smoke', smoke, '--kit-ref', 'HEAD', '--tools', tools, ...more];
  await assert.rejects(main(base('claude')), /--claude-config/);
  await assert.rejects(main(base('agy')), /--agy-home/);
  await assert.rejects(main(base('claude,agy', '--claude-config', join(root, 'cfg'))), /--agy-home/);
  assert.equal(existsSync(join(root, 'lab-iso')), false);
});

test('baseline runs every trial, reruns the errored one once, and grades', async () => {
  const lab = join(root, 'lab1');
  const smoke = smokeDir('smoke1');
  process.env.DOCS_LAB_FAKE = 'correct';
  process.env.DOCS_LAB_FAKE_FAIL_ONCE = join(root, 'counter');
  try {
    assert.equal(await main(args(lab, smoke)), 0);
  } finally { delete process.env.DOCS_LAB_FAKE; delete process.env.DOCS_LAB_FAKE_FAIL_ONCE; }
  const out = `${lab}-out`;
  for (const d of ['M1/0', 'M1/0-r1', 'M1/1', 'C1/0', 'C1/1']) {
    assert.ok(existsSync(join(out, 'claude', d, 'result.json')), d);
    assert.ok(existsSync(join(lab, 'claude', d, 'repo')), d);
  }
  const s = JSON.parse(readFileSync(join(out, 'run.json'), 'utf8'));
  assert.equal(s.stage, 'baseline');
  assert.equal(s.kitSha, sha);
  assert.equal(s.trials.length, 5);
  assert.deepEqual(s.trials.filter((t) => t.status === 'errored').map((t) => t.dir), ['0']);
  assert.deepEqual(s.coveringSets.M1, ['docs/architecture/orders.md']);
  assert.match(s.tasksSha256, /^[0-9a-f]{64}$/);
  assert.ok(s.cliVersions.claude);
  assert.ok(existsSync(join(lab, 'claude-flags.json')));
  assert.equal(grade(['--out', out, '--smoke', smoke]), 0);
  const g = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8'));
  assert.deepEqual(g.run.coveringSets.M1, ['docs/architecture/orders.md']);
  assert.equal(g.run.kitSha, sha);
  assert.match(readFileSync(join(out, 'summary.md'), 'utf8'), /## Run[\s\S]*M1: docs\/architecture\/orders.md/);
  assert.equal(JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')).stage, 'baseline');
  assert.deepEqual(s.smokeOptions, OPTS);
  const m1 = g.summary.claude.M1;
  assert.equal(m1.correct, 2);
  assert.equal(m1.reruns, 1);
  assert.equal(m1.errored, 0);
});

test('refuses when Claude is not ok, creating no lab dir', async () => {
  const lab = join(root, 'lab2');
  await assert.rejects(main(args(lab, smokeDir('smoke2', { claude: { ok: false } }))), /claude/i);
  assert.equal(existsSync(lab), false);
  assert.equal(existsSync(`${lab}-out`), false);
});

test('refuses agy that is not ok unless labels are accepted', async () => {
  const lab = join(root, 'lab3');
  await assert.rejects(main(args(lab, smokeDir('smoke3', { agy: { ok: false, labels: [] } }), ['--tools', 'claude,agy'])), /agy/i);
  assert.equal(existsSync(lab), false);
});

test('refuses mismatched smoke options, naming the field', async () => {
  const lab = join(root, 'lab4');
  const bad = (o) => smokeDir('smoke4', { options: { ...OPTS, ...o } });
  await assert.rejects(main(args(lab, bad({ noClaudeaiMcp: true }))), /noClaudeaiMcp/);
  assert.equal(existsSync(lab), false);
  await assert.rejects(main(args(lab, bad({ kitSha: 'deadbeef' }))), /kitSha/);
  assert.equal(existsSync(lab), false);
});

test('a claude-only baseline ignores a different agyHome', async () => {
  const lab = join(root, 'lab5');
  const smoke = smokeDir('smoke5', { options: { ...OPTS, agyHome: resolve('/elsewhere') } });
  process.env.DOCS_LAB_FAKE = 'correct';
  try {
    assert.equal(await main(args(lab, smoke, ['--trials', '1', '--tasks', 'C1'])), 0);
  } finally { delete process.env.DOCS_LAB_FAKE; }
  assert.ok(existsSync(join(`${lab}-out`, 'run.json')));
});

test('a trial that throws is recorded errored, rerun, and the run completes', async () => {
  const lab = join(root, 'lab6');
  const smoke = smokeDir('smoke6');
  process.env.DOCS_LAB_FAKE = 'correct';
  process.env.DOCS_LAB_FAKE_BREAK_ONCE = join(root, 'break-counter');
  try {
    assert.equal(await main(args(lab, smoke, ['--trials', '1', '--tasks', 'C1'])), 0);
  } finally { delete process.env.DOCS_LAB_FAKE; delete process.env.DOCS_LAB_FAKE_BREAK_ONCE; }
  const out = `${lab}-out`;
  const run = JSON.parse(readFileSync(join(out, 'run.json'), 'utf8'));
  assert.deepEqual(run.trials.map((x) => [x.dir, x.status]), [['0', 'errored'], ['0-r1', 'completed']]);
  assert.ok(run.finishedAt);
  const crashed = JSON.parse(readFileSync(join(out, 'claude', 'C1', '0', 'result.json'), 'utf8'));
  assert.equal(crashed.status, 'errored');
  assert.ok(crashed.error);
});

test('an agy baseline builds its trial command with the isolation env from --agy-home', async () => {
  const lab = join(root, 'lab-agy');
  const agyHome = resolve(root, 'agy-home');
  const smoke = smokeDir('smoke-agy', { agy: { ok: true, labels: [] }, options: { ...OPTS, agyHome } });
  process.env.DOCS_LAB_FAKE = 'echo-env';
  try {
    assert.equal(await main(args(lab, smoke, ['--tools', 'agy', '--agy-home', agyHome, '--trials', '1', '--tasks', 'C1'])), 0);
  } finally { delete process.env.DOCS_LAB_FAKE; }
  const t = readFileSync(join(lab + '-out', 'agy', 'C1', '0', 'transcript.jsonl'), 'utf8');
  assert.ok(JSON.parse(t.split('\n').filter((l) => l.includes('"result"')).at(-1)).result.response.startsWith('USERPROFILE=' + agyHome));
});

test('a smoke whose step 2 was skipped is refused unless the baseline itself runs with --agent-cmd', async () => {
  const lab = join(root, 'lab-skip');
  const smoke = smokeDir('smoke-skip', { claude: { ok: true, step2: { skipped: true, ok: true } }, options: { ...OPTS, fakeAgent: false } });
  const real = ['--stage', 'baseline', '--lab', lab, '--smoke', smoke, '--kit-ref', 'HEAD', '--tools', 'claude', '--claude-config', join(root, 'cfg')];
  await assert.rejects(main(real), /step 2.*skipped/i);
  assert.equal(existsSync(lab), false);
  process.env.DOCS_LAB_FAKE = 'correct';
  try { assert.equal(await main(args(join(root, 'lab-skip-fake'), smoke, ['--trials', '1', '--tasks', 'C1'])), 0); } finally { delete process.env.DOCS_LAB_FAKE; }
});

test('a smoke recorded with a fake agent never certifies a real baseline', async () => {
  const lab = join(root, 'lab-fakesmoke');
  const smoke = smokeDir('smoke-fakesmoke');
  const real = ['--stage', 'baseline', '--lab', lab, '--smoke', smoke, '--kit-ref', 'HEAD', '--tools', 'claude', '--claude-config', join(root, 'cfg')];
  await assert.rejects(main(real), /fake agent/i);
  assert.equal(existsSync(lab), false);
});

test('refuses a smoke that pins a different CLI version or agent config, naming the field', async () => {
  const lab = join(root, 'lab-pin');
  const opt = (o) => smokeDir('smoke-pin', { options: { ...OPTS, ...o } });
  await assert.rejects(main(args(lab, opt({ cliVersions: { claude: '9.9.9' } }))), /cliVersions\.claude/);
  await assert.rejects(main(args(lab, opt({ agents: { claude: { ...CFG.agents.claude, model: 'other' } } }))), /agents\.claude/);
  const { cliVersions, ...noVersions } = OPTS;
  await assert.rejects(main(args(lab, smokeDir('smoke-pin', { options: noVersions }))), /cliVersions\.claude/);
  assert.equal(existsSync(lab), false);
});

test('agy step 1 (hub not loaded) cannot be accepted with --accept-agy-labels', async () => {
  const lab = join(root, 'lab-agy1');
  const agyHome = resolve(root, 'agy-home');
  const smoke = (step1) => smokeDir('smoke-agy1', { agy: { ok: false, labels: ['hub not loaded'], step1 }, options: { ...OPTS, agyHome } });
  const more = ['--tools', 'agy', '--agy-home', agyHome, '--accept-agy-labels', '--trials', '1', '--tasks', 'C1'];
  await assert.rejects(main(args(lab, smoke({ ok: false }), more)), /step 1/);
  assert.equal(existsSync(lab), false);
  process.env.DOCS_LAB_FAKE = 'correct';
  try { assert.equal(await main(args(lab, smoke({ ok: true }), more)), 0); } finally { delete process.env.DOCS_LAB_FAKE; }
});
