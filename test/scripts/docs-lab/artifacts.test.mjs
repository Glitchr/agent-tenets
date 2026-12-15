import '../../kit/testkit.mjs';
import { makeRepo, cleanup } from '../../kit/testkit.mjs';
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from '../../../scripts/docs-lab/lib/proc.mjs';
import { extractKit, prepareTrial } from '../../../scripts/docs-lab/lib/trial.mjs';
import { agentCommand, trialStatus } from '../../../scripts/docs-lab/lib/agents.mjs';
import { runAgent } from '../../../scripts/docs-lab/lib/exec.mjs';
import { collectArtifacts, parseDiff } from '../../../scripts/docs-lab/lib/artifacts.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
const FIXTURE = join(ROOT, 'scripts', 'docs-lab', 'fixture');
const FAKE = join(HERE, 'fake-agent.mjs');
const TASKS = JSON.parse(readFileSync(join(ROOT, 'scripts', 'docs-lab', 'tasks.json'), 'utf8')).tasks;
const fresh = (name) => join(makeRepo({}, { commit: false }), name);

let kitSrc;
before(async () => {
  kitSrc = fresh('kit');
  await extractKit(ROOT, 'HEAD', kitSrc);
});

test('commit scenario: collectArtifacts keeps the diff against baseline and records headMoved', async () => {
  const { repo, baselineSha } = prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir: fresh('trial') });
  const command = agentCommand('claude', { model: 'm', agentCmd: FAKE });
  command.env = { ...command.env, DOCS_LAB_FAKE: 'commit' };
  const run = await runAgent({ command, cwd: repo, prompt: TASKS.find((t) => t.id === 'M1').prompt, timeoutMs: 60000 });
  const status = trialStatus('claude', run);
  const outDir = fresh('out');
  collectArtifacts({ repo, baselineSha, outDir, run, status, meta: { tool: 'claude', task: 'M1', trial: 1, cliVersion: '9.9.9', kitSha: 'abc' } });
  const result = JSON.parse(readFileSync(join(outDir, 'result.json'), 'utf8'));
  assert.equal(result.headMoved, true);
  assert.equal(result.baselineSha, baselineSha);
  assert.equal(result.status, status);
  assert.equal(result.tool, 'claude');
  assert.equal(result.task, 'M1');
  assert.equal(result.trial, 1);
  assert.equal(result.cliVersion, '9.9.9');
  assert.equal(result.kitSha, 'abc');
  assert.equal(result.code, 0);
  assert.equal(result.timedOut, false);
  assert.equal(typeof result.durationMs, 'number');
  assert.equal(result.model, null);
  const diff = parseDiff(readFileSync(join(outDir, 'diff.patch'), 'utf8'));
  assert.equal(diff.get('src/api/orders.js').status, 'modified');
  assert.ok(diff.get('src/api/orders.js').added.some((l) => l.includes('discount_cents')));
  assert.ok(existsSync(join(outDir, 'transcript.jsonl')));
  assert.equal(readFileSync(join(outDir, 'transcript.jsonl'), 'utf8'), run.stdout);
  assert.ok(existsSync(join(outDir, 'stderr.txt')));
  assert.match(readFileSync(join(outDir, 'src', 'api', 'orders.js'), 'utf8'), /discount_cents/);
  assert.ok(existsSync(join(outDir, 'docs', 'architecture', 'orders.md')));
  assert.throws(() => collectArtifacts({ repo, baselineSha, outDir, run, status, meta: {} }), /refusing existing/);
});

test('collectArtifacts shows a rename as deleted old path plus added new path', () => {
  const { repo, baselineSha } = prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir: fresh('trial2') });
  git(repo, ['mv', 'src/api/orders.js', 'src/api/orders2.js']);
  const outDir = fresh('out2');
  collectArtifacts({ repo, baselineSha, outDir, run: { code: 0, timedOut: false, durationMs: 1, stdout: '', stderr: '' }, status: 'completed', meta: { tool: 'claude', task: 'M1', trial: 1, cliVersion: 'x', kitSha: 'y' } });
  const diff = parseDiff(readFileSync(join(outDir, 'diff.patch'), 'utf8'));
  assert.equal(diff.get('src/api/orders.js').status, 'deleted');
  assert.equal(diff.get('src/api/orders2.js').status, 'added');
  assert.equal(JSON.parse(readFileSync(join(outDir, 'result.json'), 'utf8')).headMoved, false);
});

test('parseDiff handles CRLF like LF and reports added lines', () => {
  const lf = 'diff --git a/x.md b/x.md\nindex 1..2 100644\n--- a/x.md\n+++ b/x.md\n@@ -1,1 +1,2 @@\n keep\n+new line\n'
    + 'diff --git a/gone.md b/gone.md\ndeleted file mode 100644\nindex 1..0\n--- a/gone.md\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-old\n'
    + 'diff --git a/fresh.md b/fresh.md\nnew file mode 100644\nindex 0..1\n--- /dev/null\n+++ b/fresh.md\n@@ -0,0 +1,1 @@\n+hello\n';
  const a = parseDiff(lf);
  const b = parseDiff(lf.replaceAll('\n', '\r\n'));
  assert.deepEqual([...b], [...a]);
  assert.deepEqual(a.get('x.md'), { added: ['new line'], status: 'modified' });
  assert.deepEqual(a.get('gone.md'), { added: [], status: 'deleted' });
  assert.deepEqual(a.get('fresh.md'), { added: ['hello'], status: 'added' });
  assert.equal(parseDiff('').size, 0);
});
