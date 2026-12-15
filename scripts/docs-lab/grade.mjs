import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntry } from './lib/entry.mjs';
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
  const runFile = join(out, 'run.json');
  const full = existsSync(runFile) ? JSON.parse(readFileSync(runFile, 'utf8')) : null;
  const run = full && { kitRef: full.kitRef, kitSha: full.kitSha, cliVersions: full.cliVersions, coveringSets: full.coveringSets };
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify({ ...(run ? { run } : {}), summary, decision }, null, 2)}\n`);
  writeFileSync(join(out, 'summary.md'), renderSummary(summary, decision, run));
  console.log(`${decision.verdict}: ${records.length} trials graded`);
  return 0;
}

if (isEntry(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exitCode = 1; }
}
