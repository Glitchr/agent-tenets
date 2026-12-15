#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
      if (v === undefined) throw usage(`usage: ${flag} needs a value`);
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

export async function main(argv) {
  const o = parseRunArgs(argv, process.cwd());
  if (o.stage === 'baseline' && o.dryRun) {
    for (const tool of o.tools) for (const task of o.tasks) for (let t = 0; t < o.trials; t++) console.log(`${tool} ${task} ${t}`);
    return 0;
  }
  throw new Error(`not implemented: stage ${o.stage}`);
}

// Compare real paths: a run through a junction or symlinked directory is still a direct run.
const entry = process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
if (entry) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => { console.error(err.message); process.exitCode = 1; });
}
