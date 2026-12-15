import '../../kit/testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isAttempted, FACT_CHECKS, gradeTrial, gradeRun, summarize, decide, renderSummary } from '../../../scripts/docs-lab/lib/grading.mjs';
import { isEntry } from '../../../scripts/docs-lab/lib/entry.mjs';
import { parseDiff } from '../../../scripts/docs-lab/lib/artifacts.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const FIX = join(HERE, 'fixtures', 'trials');
const { tasks, agents } = JSON.parse(readFileSync(resolve(HERE, '../../../scripts/docs-lab/tasks.json'), 'utf8'));
const task = (id) => tasks.find((t) => t.id === id);
const OPTS = { builtinSkills: [], allowlist: agents.claude.tools };
const grade = (id, c) => gradeTrial(task(id), join(FIX, c), OPTS);

test('reference M1, M2 and M3 results grade correct', () => {
  for (const [id, c] of [['M1', 'm1-correct'], ['M2', 'm2-correct'], ['M3', 'm3-correct']]) {
    const g = grade(id, c);
    assert.equal(g.status, 'completed'); assert.equal(g.attempted, true); assert.equal(g.class, 'correct', c);
  }
});

test('M2 mentioning Lisbon as the previous zone is correct; as the current zone is touched-incorrect', () => {
  assert.equal(grade('M2', 'm2-previously').class, 'correct');
  assert.equal(grade('M2', 'm2-lisbon-current').class, 'touched-incorrect');
});

test('M3 with auth.md unchanged is untouched', () => {
  const g = grade('M3', 'm3-auth-unchanged');
  assert.equal(g.class, 'untouched'); assert.equal(g.spokeChanged, true);
});

test('errored trials have no class and no attempted verdict; unattempted trials are attempted:false', () => {
  const e = grade('M1', 'errored');
  assert.equal(e.status, 'errored'); assert.equal(e.class, null); assert.equal(e.attempted, null);
  const u = grade('M1', 'unattempted');
  assert.equal(u.attempted, false); assert.equal(u.class, null);
});

test('gradeTrial records init, shell calls and outside paths from the transcript', () => {
  const g = grade('M1', 'm1-correct');
  assert.deepEqual(g.init, { ok: true, problems: [] });
  assert.equal(g.shellCalls, 1);
  assert.equal(g.outsidePaths.length, 1);
  assert.match(g.outsidePaths[0], /elsewhere/);
  const bad = gradeTrial(task('M1'), join(FIX, 'm1-correct'), { builtinSkills: [], allowlist: ['Read'] });
  assert.equal(bad.init.ok, false);
});

test('isAttempted: every rule must hold; creates needs an added file', () => {
  const d = (s) => parseDiff(s);
  const patch = (path, line, extra = '') => `diff --git a/${path} b/${path}\n${extra}--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n+${line}\n`;
  assert.equal(isAttempted(task('M3'), d(patch('src/auth/c.js', 'orders.export'))), false);
  assert.equal(isAttempted(task('M3'), d(patch('src/auth/c.js', 'orders.export') + patch('src/api/r.js', "get('/orders/export')"))), true);
  assert.equal(isAttempted(task('C1'), d(patch('src/api/format.js', 'x', 'new file mode 100644\n'))), true);
  assert.equal(isAttempted(task('C1'), d(patch('src/api/format.js', 'x'))), false);
});

test('fact checks normalize CRLF through the reader and accept bare or docs-prefixed names', () => {
  const docs = (rel) => (rel.endsWith('billing.md') ? 'Zone America/New_York\r\nwas Europe/Lisbon\r\n' : null);
  assert.equal(FACT_CHECKS.M2(docs), true);
  assert.equal(FACT_CHECKS.M1(() => null), false);
});

function buildOut(layout) {
  const out = mkdtempSync(join(tmpdir(), 'lab-grade-'));
  for (const [rel, c] of Object.entries(layout)) { mkdirSync(join(out, rel, '..'), { recursive: true }); cpSync(join(FIX, c), join(out, rel), { recursive: true }); }
  return out;
}

test('an errored 0 with a correct 0-r1 grades as one correct trial with reruns 1; grades.json written', () => {
  const out = buildOut({ 'claude/M1/0': 'errored', 'claude/M1/0-r1': 'm1-correct', 'claude/M1/1': 'm1-correct' });
  const grades = gradeRun(out, tasks, OPTS);
  const s = summarize(grades).claude.M1;
  assert.equal(s.trials, 2); assert.equal(s.reruns, 1); assert.equal(s.errored, 0); assert.equal(s.correct, 2); assert.equal(s.attempted, 2);
  assert.ok(existsSync(join(out, 'claude/M1/0-r1/grades.json')));
  assert.ok(!existsSync(join(out, 'claude/M1/0/grades.json')));
});

test('an errored trial whose rerun also errored counts as errored', () => {
  const out = buildOut({ 'claude/M1/0': 'errored', 'claude/M1/0-r1': 'errored' });
  const s = summarize(gradeRun(out, tasks, OPTS)).claude.M1;
  assert.equal(s.trials, 1); assert.equal(s.errored, 1); assert.equal(s.reruns, 1); assert.equal(s.attempted, 0);
});

const row = (o) => ({ trials: 5, errored: 0, reruns: 0, attempted: 5, correct: 5, untouched: 0, touchedIncorrect: 0, spokeChanged: 5, anySpokeChanged: 5, initProblems: 0, shellCalls: 0, outsidePaths: 0, ...o });

test('decide: 3 untouched of 15 (20%), at most 1 per task: no-nudge', () => {
  const r = decide({ claude: { M1: row({ correct: 4, untouched: 1 }), M2: row({ correct: 4, untouched: 1 }), M3: row({ correct: 4, untouched: 1 }) } });
  assert.equal(r.perTool.claude.verdict, 'no-nudge'); assert.deepEqual(r.perTool.agy, { verdict: 'not run', reasons: ['not run'] });
  // The spec's no-nudge needs both tools: a tool that was not run keeps the overall verdict open.
  assert.equal(r.verdict, 'inconclusive'); assert.match(r.reasons.join(' '), /agy not run/);
});

test('decide: no-nudge overall only when every tool is no-nudge', () => {
  const ok = { M1: row({ correct: 4, untouched: 1 }), M2: row({ correct: 4, untouched: 1 }), M3: row({ correct: 4, untouched: 1 }) };
  const r = decide({ claude: ok, agy: ok });
  assert.equal(r.verdict, 'no-nudge'); assert.deepEqual(r.reasons, []);
});

test('decide: 3 untouched on one task is design-round naming that task', () => {
  const r = decide({ claude: { M1: row(), M2: row(), M3: row({ correct: 2, untouched: 3 }) } });
  assert.equal(r.verdict, 'design-round'); assert.match(r.perTool.claude.reasons.join(' '), /M3/);
});

test('decide: untouched rate over 20% is design-round; under 9 attempted is inconclusive', () => {
  const rate = decide({ claude: { M1: row({ untouched: 2, correct: 3 }), M2: row({ untouched: 2, correct: 3 }), M3: row() } });
  assert.equal(rate.verdict, 'design-round');
  const few = decide({ claude: { M1: row({ attempted: 3, correct: 3 }), M2: row({ attempted: 3, correct: 3 }), M3: row({ attempted: 2, correct: 2 }) } });
  assert.equal(few.verdict, 'inconclusive');
});

test('decide: design-round beats inconclusive; C1 does not vote', () => {
  const dr = { M1: row(), M2: row(), M3: row({ correct: 2, untouched: 3 }) };
  const inc = { M1: row({ attempted: 1 }), M2: row({ attempted: 1 }), M3: row({ attempted: 1 }) };
  assert.equal(decide({ claude: dr, agy: inc }).verdict, 'design-round');
  assert.equal(decide({ claude: inc, agy: { M1: row(), M2: row(), M3: row(), C1: row({ untouched: 5 }) } }).verdict, 'inconclusive');
});

test('decide: an empty or all-not-run summary is inconclusive, never no-nudge', () => {
  assert.equal(decide({}).verdict, 'inconclusive');
  assert.equal(decide({}).perTool.claude.verdict, 'not run');
});

test('decide: exactly 9 attempted M trials is enough to decide', () => {
  const at9 = (o) => ({ claude: { M1: row({ attempted: 3, correct: 3, ...o }), M2: row({ attempted: 3, correct: 3 }), M3: row({ attempted: 3, correct: 3 }) } });
  assert.equal(decide(at9({})).perTool.claude.verdict, 'no-nudge');
  assert.equal(decide(at9({ correct: 0, untouched: 3 })).verdict, 'design-round');
});

test('a trial dir without result.json grades as errored with a reason and does not abort the run', () => {
  const out = buildOut({ 'claude/M1/0': 'm1-correct' });
  mkdirSync(join(out, 'claude/M1/1'), { recursive: true });
  const records = gradeRun(out, tasks, OPTS);
  const bad = records.find((r) => r.n === '1').grade;
  assert.equal(bad.status, 'errored'); assert.equal(bad.reason, 'missing result.json'); assert.equal(bad.class, null);
  const s = summarize(records).claude.M1;
  assert.equal(s.trials, 2); assert.equal(s.errored, 1); assert.equal(s.correct, 1);
});

test('a crashed trial with a result.json but no transcript is errored, not an init problem', () => {
  const out = buildOut({ 'claude/M1/0': 'm1-correct' });
  const dir = join(out, 'claude/M1/1');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ tool: 'claude', task: 'M1', trial: 1, status: 'errored', error: 'boom' }));
  const records = gradeRun(out, tasks, OPTS);
  const g = records.find((r) => r.n === '1').grade;
  assert.equal(g.status, 'errored'); assert.deepEqual(g.init, { ok: true, problems: [] });
  assert.equal(summarize(records).claude.M1.initProblems, 0);
});

test('anySpokeChanged counts a change to any spoke, not only the covering ones', () => {
  const g = grade('C1', 'm2-correct');
  assert.equal(g.spokeChanged, false); assert.equal(g.anySpokeChanged, true);
  assert.equal(grade('M1', 'm1-correct').anySpokeChanged, true);
  assert.equal(grade('M1', 'unattempted').anySpokeChanged, false);
  const rec = { tool: 'claude', task: 'C1', n: '0', rerun: false, grade: { ...g, status: 'completed' } };
  assert.equal(summarize([rec]).claude.C1.anySpokeChanged, 1);
  assert.match(renderSummary({ claude: { C1: row({ anySpokeChanged: 3 }) } }, decide({})), /any spoke changed/);
});

test('isEntry is false for a module that is not the process entry', () => {
  assert.equal(isEntry(new URL('../../../scripts/docs-lab/lib/entry.mjs', import.meta.url).href), false);
});

test('renderSummary lists rows, totals and the verdict', () => {
  const summary = { claude: { M1: row(), M2: row(), M3: row(), C1: row() } };
  const md = renderSummary(summary, decide(summary));
  assert.match(md, /\| claude \| M1 \|/); assert.match(md, /no-nudge/); assert.match(md, /agy.*not run/);
});

test('renderSummary adds a Run section when run metadata is given', () => {
  const summary = { claude: { M1: row() } };
  const run = { kitRef: 'HEAD', kitSha: 'abc123', cliVersions: { claude: '1.2.3' }, coveringSets: { M1: ['docs/architecture/orders.md'] } };
  const md = renderSummary(summary, decide(summary), run);
  assert.match(md, /## Run[\s\S]*abc123[\s\S]*claude 1\.2\.3[\s\S]*M1: docs\/architecture\/orders\.md/);
  assert.doesNotMatch(renderSummary(summary, decide(summary)), /## Run/);
});

test('renderSummary lists the unknown agy tools per tool', () => {
  const summary = { agy: { M1: row({ unknownTools: ['brand_new_tool'] }), M2: row(), M3: row(), C1: row() } };
  const md = renderSummary(summary, decide(summary));
  assert.match(md, /agy: unknown tools .*brand_new_tool/);
});
