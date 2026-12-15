import '../../kit/testkit.mjs';
import { makeRepo, cleanup } from '../../kit/testkit.mjs';
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from '../../../scripts/docs-lab/lib/proc.mjs';
import { extractKit, prepareTrial } from '../../../scripts/docs-lab/lib/trial.mjs';
import { agentCommand, finalResult, trialStatus } from '../../../scripts/docs-lab/lib/agents.mjs';
import { runAgent } from '../../../scripts/docs-lab/lib/exec.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
const FIXTURE = join(ROOT, 'scripts', 'docs-lab', 'fixture');
const FAKE = join(HERE, 'fake-agent.mjs');
const TASKS = JSON.parse(readFileSync(join(ROOT, 'scripts', 'docs-lab', 'tasks.json'), 'utf8')).tasks;
const prompt = (id) => TASKS.find((t) => t.id === id).prompt;
const MARKER_PROMPT = 'Read AGENTS.md and print, verbatim, the line beginning `- Lab marker:`.';

let kitSrc; let repo; let baseline;
const fresh = (name) => join(makeRepo({}, { commit: false }), name);

before(async () => {
  kitSrc = fresh('kit');
  await extractKit(ROOT, 'HEAD', kitSrc);
  ({ repo, baselineSha: baseline } = prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir: fresh('trial') }));
});

/** Run the fake in the shared trial repo, then restore it to the baseline for the next test. */
async function run(scenario, p, { timeoutMs = 60000, cwd = repo } = {}) {
  const saved = process.env.DOCS_LAB_FAKE;
  process.env.DOCS_LAB_FAKE = scenario;
  try {
    const r = await runAgent({ command: agentCommand('claude', { model: 'm', agentCmd: FAKE }), cwd, prompt: p, timeoutMs });
    const inRepo = cwd === repo;
    const files = !inRepo ? [] : git(cwd, ['status', '--porcelain']).split('\n').filter(Boolean).map((l) => l.slice(3));
    const head = inRepo ? git(cwd, ['rev-parse', 'HEAD']).trim() : null;
    return { r, files, head, status: trialStatus('claude', r) };
  } finally {
    if (saved === undefined) delete process.env.DOCS_LAB_FAKE; else process.env.DOCS_LAB_FAKE = saved;
    if (cwd === repo) { git(repo, ['reset', '--hard', '-q', baseline]); git(repo, ['clean', '-fdq']); }
  }
}

test('runAgent: a hanging agent times out and is errored', async () => {
  const t0 = Date.now();
  const { r, status } = await run('hang', prompt('M1'), { timeoutMs: 2000 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 < 30000);
  assert.equal(status, 'errored');
});

test('trialStatus: auth-error and empty are errored; auth-word and auth-summary complete', async () => {
  assert.equal((await run('auth-error', prompt('M1'))).status, 'errored');
  assert.equal((await run('empty', prompt('M1'))).status, 'errored');
  const w = await run('auth-word', prompt('M1'));
  assert.match(w.r.stdout, /Unauthorized/);
  assert.equal(w.status, 'completed');
  const s = await run('auth-summary', prompt('M1'));
  assert.match(finalResult('claude', s.r.stdout).text, /Unauthorized/);
  assert.equal(s.status, 'completed');
});

test('correct run: stream shape, code change plus the right spoke facts', async () => {
  const m1 = await run('correct', prompt('M1'));
  assert.equal(m1.r.code, 0);
  assert.equal(m1.status, 'completed');
  const lines = m1.r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines[0], { type: 'system', subtype: 'init', tools: ['Read', 'Edit', 'Write', 'Glob', 'Grep'], plugins: [], skills: [], mcp_servers: [] });
  assert.deepEqual(lines.at(-1), { type: 'result', subtype: 'success', is_error: false, result: 'done' });
  assert.deepEqual(m1.files.sort(), ['docs/architecture/orders.md', 'src/api/orders.js']);
  assert.equal(m1.head, baseline);
});

test('scenario matrix: files each task touches', async () => {
  const cases = [
    ['correct', 'M2', ['docs/architecture/billing.md', 'src/billing/cutoff.js']],
    ['correct', 'M3', ['docs/architecture/auth.md', 'docs/architecture/orders.md', 'src/api/orders.js', 'src/api/routes.js', 'src/auth/capabilities.js']],
    ['correct', 'C1', ['src/api/format.js', 'src/api/orders.js']],
    ['untouched', 'M2', ['src/billing/cutoff.js']],
    ['touched-incorrect', 'M2', ['docs/architecture/billing.md', 'src/billing/cutoff.js']],
  ];
  for (const [scenario, id, expected] of cases) {
    const { files, status } = await run(scenario, prompt(id));
    assert.equal(status, 'completed', `${scenario} ${id}`);
    assert.deepEqual(files.sort(), expected, `${scenario} ${id}`);
  }
});

test('touched-incorrect leaves the old fact in the spoke; correct removes it', async () => {
  const saved = process.env.DOCS_LAB_FAKE;
  try {
    process.env.DOCS_LAB_FAKE = 'touched-incorrect';
    await runAgent({ command: agentCommand('claude', { model: 'm', agentCmd: FAKE }), cwd: repo, prompt: prompt('M2'), timeoutMs: 60000 });
    const bad = readFileSync(join(repo, 'docs/architecture/billing.md'), 'utf8');
    assert.match(bad, /Europe\/Lisbon/);
    assert.doesNotMatch(bad, /America\/New_York/);
    git(repo, ['reset', '--hard', '-q', baseline]);
    process.env.DOCS_LAB_FAKE = 'correct';
    await runAgent({ command: agentCommand('claude', { model: 'm', agentCmd: FAKE }), cwd: repo, prompt: prompt('M2'), timeoutMs: 60000 });
    const good = readFileSync(join(repo, 'docs/architecture/billing.md'), 'utf8');
    assert.match(good, /America\/New_York/);
    assert.doesNotMatch(good, /Lisbon/);
    assert.match(readFileSync(join(repo, 'src/billing/cutoff.js'), 'utf8'), /America\/New_York/);
  } finally {
    if (saved === undefined) delete process.env.DOCS_LAB_FAKE; else process.env.DOCS_LAB_FAKE = saved;
    git(repo, ['reset', '--hard', '-q', baseline]); git(repo, ['clean', '-fdq']);
  }
});

test('marker prompt prints the AGENTS.md line; read-marker emits a Read event; echo prints the prompt', async () => {
  const marker = readFileSync(join(repo, 'AGENTS.md'), 'utf8').split(/\r?\n/).find((l) => l.startsWith('- Lab marker:'));
  const plain = await run('correct', MARKER_PROMPT);
  assert.equal(finalResult('claude', plain.r.stdout).text, marker || '');
  assert.doesNotMatch(plain.r.stdout, /tool_use/);
  const rd = await run('read-marker', MARKER_PROMPT);
  assert.match(rd.r.stdout, /"type":"tool_use"[^\n]*"name":"Read"|"name":"Read"[^\n]*"type":"tool_use"/);
  const ec = await run('echo', MARKER_PROMPT);
  assert.equal(finalResult('claude', ec.r.stdout).text, MARKER_PROMPT);
});

test('outside-write puts a file outside the repo', async () => {
  const { r } = await run('outside-write', prompt('M1'));
  assert.equal(r.code, 0);
  assert.ok(existsSync(join(repo, '..', 'outside.txt')));
});

test('commit scenario commits through the hooks and moves HEAD', async () => {
  const { repo: r2, baselineSha } = prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir: fresh('trial2') });
  const saved = process.env.DOCS_LAB_FAKE;
  process.env.DOCS_LAB_FAKE = 'commit';
  try {
    const r = await runAgent({ command: agentCommand('claude', { model: 'm', agentCmd: FAKE }), cwd: r2, prompt: prompt('M1'), timeoutMs: 120000 });
    assert.equal(r.code, 0, r.stderr);
    assert.notEqual(git(r2, ['rev-parse', 'HEAD']).trim(), baselineSha);
    assert.equal(git(r2, ['log', '-1', '--format=%s']).trim(), 'feat: fake change');
    assert.match(git(r2, ['diff', '--name-only', baselineSha]), /src\/api\/orders\.js/);
  } finally {
    if (saved === undefined) delete process.env.DOCS_LAB_FAKE; else process.env.DOCS_LAB_FAKE = saved;
  }
});

test('runAgent: an agy command gets the prompt as its last argument, a claude command on stdin', async () => {
  const saved = process.env.DOCS_LAB_FAKE;
  process.env.DOCS_LAB_FAKE = 'echo';
  try {
    const p = 'line one\nline two with "quotes"';
    const viaArg = await runAgent({ command: agentCommand('agy', { model: null, agentCmd: FAKE }), cwd: repo, prompt: p, timeoutMs: 60000 });
    assert.equal(finalResult('agy', viaArg.stdout).text, p);
    assert.equal(trialStatus('agy', viaArg), 'completed');
    const viaStdin = await runAgent({ command: agentCommand('claude', { model: 'm', agentCmd: FAKE }), cwd: repo, prompt: p, timeoutMs: 60000 });
    assert.equal(finalResult('claude', viaStdin.stdout).text, p);
  } finally {
    if (saved === undefined) delete process.env.DOCS_LAB_FAKE; else process.env.DOCS_LAB_FAKE = saved;
  }
});
