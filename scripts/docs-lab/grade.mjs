import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntry } from './lib/entry.mjs';
import { decide, gradeRun, renderSummary, summarize } from './lib/grading.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: grade.mjs --out <lab-out> [--out <lab-out>]... --smoke <smoke-out>';

export function parseGradeArgs(argv) {
  const o = { outs: [], smoke: null };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i + 1];
    if (argv[i] === '--out' || argv[i] === '--smoke') {
      if (v === undefined || v.startsWith('--')) throw new Error(`${argv[i]} needs a value\n${USAGE}`);
      i++;
      if (argv[i - 1] === '--out') o.outs.push(v); else o.smoke = v;
    } else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!o.outs.length || !o.smoke) throw new Error(USAGE);
  return { outs: o.outs.map((p) => resolve(p)), smoke: resolve(o.smoke) };
}

/** Same path, ignoring separators and (on Windows) case. */
const samePath = (a, b) => (process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b));
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

/** Refuse a run.json that does not match the tasks.json and smoke result being graded against. */
function checkRun(run, { tasks, tasksSha, smoke }) {
  if (run.tasksSha256 && run.tasksSha256 !== tasksSha) throw new Error('tasks.json changed since the run (its sha256 differs from run.json)');
  for (const t of tasks) {
    const got = run.coveringSets?.[t.id];
    if (!got) continue;
    const want = [...t.coveringSpokes].sort();
    if (JSON.stringify([...got].sort()) !== JSON.stringify(want)) {
      throw new Error(`task ${t.id}: the run recorded covering spokes ${JSON.stringify(got)}, tasks.json has ${JSON.stringify(want)}`);
    }
  }
  if (run.smoke && !samePath(run.smoke, smoke)) throw new Error(`--smoke ${smoke} differs from the smoke result the run recorded (${run.smoke})`);
}

/** Refuse when the run.json files of several out dirs were not produced by the same setup. */
function checkSameSetup(runs) {
  for (const field of ['kitSha', 'tasksSha256', 'smokeOptions']) {
    const vals = new Set(runs.map((r) => JSON.stringify(r[field] ?? null)));
    if (vals.size > 1) throw new Error(`the run.json files differ on ${field}; grade runs of one setup together`);
  }
}

export function main(argv) {
  const { outs, smoke } = parseGradeArgs(argv);
  const tasksRaw = readFileSync(join(HERE, 'tasks.json'));
  const cfg = JSON.parse(tasksRaw);
  const tasksSha = createHash('sha256').update(tasksRaw).digest('hex');
  const runs = outs.map((o) => (existsSync(join(o, 'run.json')) ? readJson(join(o, 'run.json')) : null)).filter(Boolean);
  for (const r of runs) checkRun(r, { tasks: cfg.tasks, tasksSha, smoke });
  checkSameSetup(runs);
  const builtinSkills = readJson(join(smoke, 'builtin-skills.json'));
  const records = outs.flatMap((out) => gradeRun(out, cfg.tasks, { builtinSkills, allowlist: cfg.agents.claude.tools }));
  const summary = summarize(records);
  const decision = decide(summary);
  const full = runs[0] ?? null;
  const run = full && { kitRef: full.kitRef, kitSha: full.kitSha, cliVersions: full.cliVersions, coveringSets: full.coveringSets };
  const smokeFile = join(smoke, 'smoke.json');
  const agyLabels = existsSync(smokeFile) && Array.isArray(readJson(smokeFile).agy?.labels) ? readJson(smokeFile).agy.labels : null;
  const agyNotes = existsSync(smokeFile) && Array.isArray(readJson(smokeFile).agy?.notes) ? readJson(smokeFile).agy.notes : null;
  // One union summary, written beside the first --out.
  writeFileSync(join(outs[0], 'summary.json'), `${JSON.stringify({ ...(run ? { run } : {}), ...(agyLabels ? { agyLabels } : {}), ...(agyNotes ? { agyNotes } : {}), summary, decision }, null, 2)}\n`);
  writeFileSync(join(outs[0], 'summary.md'), renderSummary(summary, decision, run, { agyLabels, agyNotes }));
  console.log(`${decision.verdict}: ${records.length} trials graded`);
  return 0;
}

if (isEntry(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exitCode = 1; }
}
