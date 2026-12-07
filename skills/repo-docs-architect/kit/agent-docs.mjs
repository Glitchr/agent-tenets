#!/usr/bin/env node
// The repo's docs kit CLI: `sync` writes the kit-owned files; `check` runs K1-K10 (and S1 for the skill).
// ConfigError and SyncError are repo findings: exit 1 with their fix text, also under --hook.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseConfig } from './lib/config.mjs';
import { ConfigError, SyncError } from './lib/errors.mjs';
import { readText } from './lib/fsio.mjs';
import {
  git, repoRoot, trackedFiles, workingFiles, showFile, unstagedPaths, indexModes, setIndexMode,
} from './lib/git.mjs';
import { planSync, applySync } from './lib/sync.mjs';
import { runChecks } from './lib/checks.mjs';
import { detectHusky } from './lib/ownership.mjs';

const CONFIG = '.agents/kit/config.json';
const USAGE = 'usage: agent-docs.mjs sync | check [--staged] [--fix] [--hook] [--skill <skillKitDir>]';

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { staged: false, fix: false, hook: false, skill: null };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--staged') opts.staged = true;
    else if (rest[i] === '--fix') opts.fix = true;
    else if (rest[i] === '--hook') opts.hook = true;
    else if (rest[i] === '--skill' && rest[i + 1]) opts.skill = resolve(rest[++i]);
    else return null;
  }
  return { command, opts };
}

/** A tree to read: the index with `staged`, else the working tree. */
function view(root, staged) {
  return {
    files: staged ? trackedFiles(root) : workingFiles(root),
    read: staged ? (rel) => showFile(root, ':', rel) : (rel) => readText(root, rel),
  };
}

const plan = (root, config, v) => planSync({ root, config, files: v.files, read: v.read, modes: indexModes(root, v.files) });

function sync(root, config, io) {
  const v = view(root, false);
  if (v.read('AGENTS.md') === null) io.out('agent-docs: no AGENTS.md at the repo root; managed block not written');
  const changed = applySync(root, plan(root, config, v));
  for (const rel of changed) io.out(`synced ${rel}`);
  return 0;
}

/** Apply the plan, stage only what changed, then restore executable bits in the index. */
function fix(root, config, v, io) {
  const p = plan(root, config, v);
  const touched = [...p.writes.map((w) => w.rel), ...p.deletes];
  const dirty = unstagedPaths(root, touched);
  if (dirty.length) {
    io.err(`agent-docs: stage or stash your other edits to \`${dirty[0]}\`, then commit`);
    return false;
  }
  const changed = applySync(root, p);
  if (changed.length) git(root, ['--literal-pathspecs', 'add', '--', ...changed]);
  const husky = detectHusky(root);
  const targets = new Set(p.modes.map((m) => m.rel));
  if (!husky) for (const rel of changed) if (rel.startsWith('.githooks/')) targets.add(rel);
  const now = indexModes(root, [...targets]);
  for (const rel of targets) {
    if (now.has(rel) && now.get(rel) !== '100755') setIndexMode(root, rel, '100755');
  }
  for (const rel of [...changed, ...p.modes.map((m) => m.rel)]) io.out(`fixed ${rel}`);
  return true;
}

function check(root, config, opts, io) {
  if (opts.fix && !fix(root, config, view(root, opts.staged), io)) return 1;
  const v = view(root, opts.staged);
  const findings = runChecks({ root, config, tracked: v.files, read: v.read },
    { profile: config.profile, skillKitDir: opts.skill ?? undefined });
  for (const x of findings) io.out(`${x.id} ${x.level}: ${x.message} \u2192 ${x.fix}`);
  return findings.some((x) => x.level === 'error') ? 1 : 0;
}

/** Run the CLI; returns the exit code. Task 10 wraps this in its fail-open entry. */
export function runCli(argv, io, cwd = process.cwd()) {
  const parsed = parseArgs(argv);
  if (!parsed || !['sync', 'check'].includes(parsed.command)) {
    io.err(USAGE);
    return 2;
  }
  const { command, opts } = parsed;
  try {
    const root = repoRoot(cwd);
    const configText = opts.staged && command === 'check' ? showFile(root, ':', CONFIG) : readText(root, CONFIG);
    const config = parseConfig(configText);
    return command === 'sync' ? sync(root, config, io) : check(root, config, opts, io);
  } catch (e) {
    if (e instanceof ConfigError || e instanceof SyncError) {
      io.err(`agent-docs: ${e.message}`);
      return 1;
    }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCli(process.argv.slice(2), {
    out: (s) => process.stdout.write(`${s}\n`),
    err: (s) => process.stderr.write(`${s}\n`),
  });
}
