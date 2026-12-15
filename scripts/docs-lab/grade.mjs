import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide, gradeRun, renderSummary, summarize } from './lib/grading.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export function parseGradeArgs(argv) {
  const o = { out: null, smoke: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') o.out = argv[++i];
    else if (argv[i] === '--smoke') o.smoke = argv[++i];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!o.out || !o.smoke) throw new Error('usage: grade.mjs --out <lab-out> --smoke <smoke-out>');
  return { out: resolve(o.out), smoke: resolve(o.smoke) };
}

export function main(argv) {
  const { out, smoke } = parseGradeArgs(argv);
  const cfg = JSON.parse(readFileSync(join(HERE, 'tasks.json'), 'utf8'));
  const builtinSkills = JSON.parse(readFileSync(join(smoke, 'builtin-skills.json'), 'utf8'));
  const records = gradeRun(out, cfg.tasks, { builtinSkills, allowlist: cfg.agents.claude.tools });
  const summary = summarize(records);
  const decision = decide(summary);
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify({ summary, decision }, null, 2)}\n`);
  writeFileSync(join(out, 'summary.md'), renderSummary(summary, decision));
  console.log(`${decision.verdict}: ${records.length} trials graded`);
  return 0;
}

// Compare real paths: a run through a junction or symlinked directory is still a direct run.
const entry = process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
if (entry) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exitCode = 1; }
}
