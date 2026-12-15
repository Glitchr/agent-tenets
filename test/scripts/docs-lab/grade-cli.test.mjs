import { makeTempDir, cleanup } from '../../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, parseGradeArgs } from '../../../scripts/docs-lab/grade.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures', 'trials');
const TASKS_RAW = readFileSync(resolve(HERE, '..', '..', '..', 'scripts', 'docs-lab', 'tasks.json'));
const CFG = JSON.parse(TASKS_RAW);
const root = makeTempDir('docs-lab-grade-');
let n = 0;

const SMOKE_OPTS = { kitRef: 'HEAD', kitSha: 'a'.repeat(40), cliVersions: { claude: 'fake' } };

/** A graded-ready out dir: one claude M1 trial plus a run.json; `run` overrides run.json fields. */
function makeOut(run = {}, layout = { 'claude/M1/0': 'm1-correct' }) {
  const out = join(root, `out${++n}`);
  for (const [rel, c] of Object.entries(layout)) { mkdirSync(join(out, rel, '..'), { recursive: true }); cpSync(join(FIX, c), join(out, rel), { recursive: true }); }
  const smoke = join(root, 'smoke');
  writeFileSync(join(out, 'run.json'), JSON.stringify({
    stage: 'baseline', kitRef: 'HEAD', kitSha: 'a'.repeat(40), smoke, smokeOptions: SMOKE_OPTS,
    tasksSha256: createHash('sha256').update(TASKS_RAW).digest('hex'), cliVersions: { claude: 'fake' },
    coveringSets: Object.fromEntries(CFG.tasks.map((t) => [t.id, t.coveringSpokes])), trials: [], ...run,
  }));
  return { out, smoke };
}

function smokeDir(agy = undefined) {
  const dir = join(root, 'smoke');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'builtin-skills.json'), '[]');
  writeFileSync(join(dir, 'smoke.json'), JSON.stringify({ claude: { ok: true }, ...(agy ? { agy } : {}) }));
  return dir;
}

test('parseGradeArgs accepts --out repeatedly', () => {
  const o = parseGradeArgs(['--out', 'a', '--out', 'b', '--smoke', 's']);
  assert.deepEqual(o.outs, [resolve('a'), resolve('b')]);
});

test('grading refuses a task whose recorded covering set differs from tasks.json, naming the task', () => {
  smokeDir();
  const { out, smoke } = makeOut({ coveringSets: { M1: ['docs/architecture/other.md'] } });
  assert.throws(() => main(['--out', out, '--smoke', smoke]), /M1.*covering/i);
});

test('grading refuses when tasks.json changed since the run', () => {
  smokeDir();
  const { out, smoke } = makeOut({ tasksSha256: 'f'.repeat(64) });
  assert.throws(() => main(['--out', out, '--smoke', smoke]), /tasks\.json/);
});

test('grading refuses a --smoke different from the one the run recorded', () => {
  smokeDir();
  const { out } = makeOut();
  const other = join(root, 'smoke-other');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'builtin-skills.json'), '[]');
  assert.throws(() => main(['--out', out, '--smoke', other]), /smoke/);
});

test('grading several --out dirs unions their trials; run.json files that differ are refused', () => {
  smokeDir();
  const a = makeOut();
  const b = makeOut({}, { 'agy/M1/0': 'm1-correct' });
  assert.equal(main(['--out', a.out, '--out', b.out, '--smoke', a.smoke]), 0);
  const g = JSON.parse(readFileSync(join(a.out, 'summary.json'), 'utf8'));
  assert.ok(g.summary.claude.M1 && g.summary.agy.M1);
  for (const patch of [{ kitSha: 'b'.repeat(40) }, { tasksSha256: 'c'.repeat(64) }, { smokeOptions: { ...SMOKE_OPTS, kitRef: 'v1' } }]) {
    const c = makeOut(patch, { 'agy/M1/0': 'm1-correct' });
    assert.throws(() => main(['--out', a.out, '--out', c.out, '--smoke', a.smoke]), /differ/, Object.keys(patch)[0]);
  }
});

test('summary.md prints the agy smoke labels and notes from the smoke result', () => {
  smokeDir({ ok: false, labels: ['hub not loaded'], notes: ['shell available'] });
  const { out, smoke } = makeOut();
  main(['--out', out, '--smoke', smoke]);
  assert.match(readFileSync(join(out, 'summary.md'), 'utf8'), /agy smoke labels: hub not loaded/);
  assert.match(readFileSync(join(out, 'summary.md'), 'utf8'), /agy smoke notes: shell available/);
});
