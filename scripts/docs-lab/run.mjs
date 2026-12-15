#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeFlagsJson, commandFromConfig, requireIsolation, toolCliVersion, trialStatus } from './lib/agents.mjs';
import { collectArtifacts } from './lib/artifacts.mjs';
import { isEntry } from './lib/entry.mjs';
import { resolveLabDir } from './lib/labdir.mjs';
import { git } from './lib/proc.mjs';
import { runAgent } from './lib/exec.mjs';
import { runSmoke, smokePlan } from './lib/smoke.mjs';
import { coveringSets } from './lib/spokes.mjs';
import { extractKit, prepareTemplate, prepareTrial } from './lib/trial.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const FIXTURE = join(HERE, 'fixture');

const USAGE = `usage: node scripts/docs-lab/run.mjs --stage smoke|baseline --kit-ref <ref> [--lab <dir>]
  [--tools claude,agy] [--tasks M1,M2,M3,C1] [--trials n] [--smoke <smoke-out-dir>]
  [--accept-agy-labels] [--leak-file <path>]... [--agent-cmd <path>] [--claude-config <dir>]
  [--agy-home <dir>] [--no-claudeai-mcp] [--dry-run]`;

const TOOLS = ['claude', 'agy'];
const TASKS = ['M1', 'M2', 'M3', 'C1'];
const usage = (msg) => new Error(`${msg}\n${USAGE}`);

/** Parse run.mjs arguments into RunOpts; paths are resolved against `cwd`. */
export function parseRunArgs(argv, cwd) {
  const o = { stage: 'baseline', tools: [...TOOLS], tasks: [...TASKS], trials: 5, acceptAgyLabels: false, leakFiles: [], noClaudeaiMcp: false, dryRun: false };
  const abs = (p) => resolve(cwd, p);
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw usage(`usage: ${flag} needs a value`);
      return v;
    };
    switch (flag) {
      case '--stage': o.stage = val(); break;
      case '--lab': o.lab = val(); break;
      case '--tools': o.tools = val().split(','); break;
      case '--tasks': o.tasks = val().split(','); break;
      case '--trials': o.trials = Number(val()); break;
      case '--kit-ref': o.kitRef = val(); break;
      case '--smoke': o.smoke = abs(val()); break;
      case '--accept-agy-labels': o.acceptAgyLabels = true; break;
      case '--leak-file': o.leakFiles.push(abs(val())); break;
      case '--agent-cmd': o.agentCmd = abs(val()); break;
      case '--claude-config': o.claudeConfig = abs(val()); break;
      case '--agy-home': o.agyHome = abs(val()); break;
      case '--no-claudeai-mcp': o.noClaudeaiMcp = true; break;
      case '--dry-run': o.dryRun = true; break;
      default: throw usage(`usage: unknown argument ${flag}`);
    }
  }
  if (!['smoke', 'baseline'].includes(o.stage)) throw usage(`usage: bad --stage ${o.stage}`);
  if (!o.tools.length || o.tools.some((t) => !TOOLS.includes(t))) throw usage('usage: --tools takes claude and/or agy');
  if (!o.tasks.length || o.tasks.some((t) => !TASKS.includes(t))) throw usage('usage: --tasks takes M1, M2, M3 and/or C1');
  if (!Number.isInteger(o.trials) || o.trials < 1) throw usage('usage: --trials takes a positive integer');
  if (!o.kitRef) throw new Error(`--kit-ref is required\n${USAGE}`);
  if (o.stage === 'baseline' && !o.smoke && !o.dryRun) throw new Error(`--smoke is required for the baseline stage\n${USAGE}`);
  return o;
}

/**
 * Refuse (before any directory exists) unless the smoke result allows this baseline run; returns the CLI
 * versions of the tools that will run (the smoke pinned them) and the smoke options for run.json.
 */
function checkSmoke(o, kitSha, cfg) {
  const smoke = JSON.parse(readFileSync(join(o.smoke, 'smoke.json'), 'utf8'));
  const so = smoke.options ?? {};
  if (!o.agentCmd && so.fakeAgent === true) throw new Error('smoke: the smoke result was recorded with a fake agent (--agent-cmd) and cannot certify a real baseline');
  if (o.tools.includes('claude') && smoke.claude?.ok !== true) throw new Error('smoke: claude is not ok');
  if (o.tools.includes('agy') && smoke.agy?.ok !== true) {
    if (!o.acceptAgyLabels) throw new Error('smoke: agy is not ok (pass --accept-agy-labels to accept its labels)');
    // The labels can be accepted; a hub that is not in context never can.
    if (smoke.agy?.step1?.ok !== true) throw new Error('smoke: agy step 1 (hub in context) failed; --accept-agy-labels cannot accept it');
  }
  for (const tool of o.tools) {
    if (smoke[tool]?.step2?.skipped && !o.agentCmd) throw new Error(`smoke: ${tool} step 2 was skipped (no --leak-file); a real baseline needs a smoke that ran it`);
  }
  const mismatch = (field, got, want) => {
    if (JSON.stringify(got ?? null) !== JSON.stringify(want)) throw new Error(`smoke options mismatch on ${field}: smoke has ${JSON.stringify(got ?? null)}, baseline has ${JSON.stringify(want)}`);
  };
  // A tool's isolation options matter only when that tool runs.
  const want = { kitRef: o.kitRef, kitSha };
  if (o.tools.includes('claude')) Object.assign(want, { claudeConfig: o.claudeConfig ?? null, noClaudeaiMcp: o.noClaudeaiMcp });
  if (o.tools.includes('agy')) want.agyHome = o.agyHome ?? null;
  for (const [k, v] of Object.entries(want)) mismatch(k, so[k], v);
  for (const tool of o.tools) mismatch(`agents.${tool}`, so.agents?.[tool], cfg.agents[tool]);
  // Last: it spawns the CLI (`--version`), so every cheaper refusal comes first.
  const cliVersions = Object.fromEntries(o.tools.map((t) => [t, toolCliVersion(t, cfg.agents[t], o)]));
  for (const tool of o.tools) mismatch(`cliVersions.${tool}`, so.cliVersions?.[tool], cliVersions[tool]);
  return { cliVersions, smokeOptions: so };
}

async function baseline(o) {
  requireIsolation(o);
  const kitSha = git(REPO_ROOT, ['rev-parse', `${o.kitRef}^{commit}`]).trim();
  const tasksRaw = readFileSync(join(HERE, 'tasks.json'));
  const cfg = JSON.parse(tasksRaw);
  const { cliVersions, smokeOptions } = checkSmoke(o, kitSha, cfg);
  const { lab, out } = resolveLabDir(o.lab, REPO_ROOT);
  const startedAt = new Date().toISOString();
  const tasks = cfg.tasks.filter((t) => o.tasks.includes(t.id));
  mkdirSync(lab, { recursive: true });
  mkdirSync(out, { recursive: true });
  const kitSrc = join(lab, 'kit-src');
  await extractKit(REPO_ROOT, kitSha, kitSrc);
  const template = prepareTemplate({ kitSrc, fixtureDir: FIXTURE, templateDir: join(lab, 'template') });
  const flagsFile = join(lab, 'claude-flags.json');
  writeFileSync(flagsFile, claudeFlagsJson());

  const trials = [];
  const run = {
    stage: 'baseline', kitRef: o.kitRef, kitSha, smoke: o.smoke, smokeOptions,
    tasksSha256: createHash('sha256').update(tasksRaw).digest('hex'),
    coveringSets: await coveringSets({ kitSrc, fixtureDir: FIXTURE, tasks }),
    cliVersions, startedAt, finishedAt: null, trials,
  };
  // Rewritten after every trial so a late failure keeps the bookkeeping.
  const saveRun = () => writeFileSync(join(out, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
  saveRun();

  const runOne = async (tool, task, n, dir) => {
    const outDir = join(out, tool, task.id, dir);
    let status;
    try {
      const { repo, baselineSha } = prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir: join(lab, tool, task.id, dir), template });
      const a = cfg.agents[tool];
      const command = commandFromConfig(tool, a, o, flagsFile);
      const res = await runAgent({ command, cwd: repo, prompt: task.prompt, timeoutMs: cfg.timeoutMs });
      status = trialStatus(tool, res);
      collectArtifacts({ repo, baselineSha, outDir, run: res, status,
        meta: { tool, task: task.id, trial: n, cliVersion: cliVersions[tool], kitSha } });
    } catch (err) {
      status = 'errored';
      // Record the crash without touching anything already saved.
      if (!existsSync(join(outDir, 'result.json'))) {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, 'result.json'), `${JSON.stringify({ tool, task: task.id, trial: n, status, error: String(err?.message ?? err), kitSha }, null, 2)}\n`);
      }
    }
    trials.push({ tool, task: task.id, trial: n, dir, status });
    saveRun();
    console.log(`${tool} ${task.id} ${dir} ${status}`);
    return status;
  };
  for (const tool of o.tools) {
    for (const task of tasks) {
      for (let n = 0; n < o.trials; n++) {
        if (await runOne(tool, task, n, String(n)) === 'errored') await runOne(tool, task, n, `${n}-r1`);
      }
    }
  }
  run.finishedAt = new Date().toISOString();
  saveRun();
  return 0;
}

export async function main(argv) {
  const o = parseRunArgs(argv, process.cwd());
  if (o.stage === 'baseline' && o.dryRun) {
    for (const tool of o.tools) for (const task of o.tasks) for (let t = 0; t < o.trials; t++) console.log(`${tool} ${task} ${t}`);
    return 0;
  }
  if (o.stage === 'smoke' && o.dryRun) {
    for (const line of smokePlan(o)) console.log(line);
    return 0;
  }
  if (o.stage === 'baseline') return baseline(o);
  return runSmoke(o);
}

if (isEntry(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => { console.error(err.message); process.exitCode = 1; });
}
