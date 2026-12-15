#!/usr/bin/env node
// The repo's docs kit CLI: `sync` writes the kit-owned files; `check` runs K1-K10 (and S1 for the skill).
// ConfigError and SyncError are repo findings: exit 1 with their fix text, also under --hook.
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseConfig } from './lib/config.mjs';
import { runEntry } from './lib/entry.mjs';
import { readText } from './lib/fsio.mjs';
import { readFileSync } from 'node:fs';
import {
  git, repoRoot, trackedFiles, workingFiles, showFile, unstagedPaths, indexModes, setIndexMode,
  isShallow, upstreamRange, rangeFiles, rangeTrailers, stagedTexts,
} from './lib/git.mjs';
import { frontmatter } from './lib/text.mjs';
import { staleSpokes, reviewedSpokes } from './lib/stale.mjs';
import { removedByCommit, removedInRange, hasRulesChanged } from './lib/commitmsg.mjs';
import { ConfigError } from './lib/errors.mjs';
import { versionNotice } from './lib/versionnotice.mjs';
import { planSync, applySync } from './lib/sync.mjs';
import { runChecks } from './lib/checks.mjs';
import { detectHusky } from './lib/ownership.mjs';
import { misplacedKit } from './lib/kitroot.mjs';

const CONFIG = '.agents/kit/config.json';
const USAGE = 'usage: agent-docs.mjs sync | check [--staged] [--fix] [--hook] [--skill <skillKitDir>] | commit-msg <msgfile> | commit-msg --range <A>..<B> | stale [--strict] [--base <ref>] | version-notice';
const COMMANDS = ['sync', 'check', 'commit-msg', 'stale', 'version-notice'];

/** Exactly one `..` with a revision on each side (`a...b` and `..b` are not ranges here). */
const validRange = (r) => !r.includes('...') && r.split('..').length === 2 && r.split('..').every(Boolean);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { staged: false, fix: false, hook: false, skill: null, strict: false, msgFile: null, range: null, base: null };
  for (let i = 0; i < rest.length; i++) {
    if (command === 'commit-msg' && opts.msgFile === null && !rest[i].startsWith('--')) opts.msgFile = rest[i];
    else if (rest[i] === '--strict') opts.strict = true;
    else if (rest[i] === '--staged') opts.staged = true;
    else if (rest[i] === '--fix') opts.fix = true;
    else if (rest[i] === '--hook') opts.hook = true;
    else if (command === 'commit-msg' && rest[i] === '--range' && rest[i + 1]) opts.range = rest[++i];
    else if (command === 'stale' && rest[i] === '--base' && rest[i + 1]) opts.base = rest[++i];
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
    readMany: staged ? (paths, opts) => stagedTexts(root, paths, opts) : undefined,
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
  const findings = runChecks({ root, config, tracked: v.files, read: v.read, readMany: v.readMany },
    { profile: config.profile, skillKitDir: opts.skill ?? undefined });
  for (const x of findings) io.out(`${x.id} ${x.level}: ${x.message} \u2192 ${x.fix}`);
  return findings.some((x) => x.level === 'error') ? 1 : 0;
}

/** Report every commit in `A..B` that removes law lines without a `Rules-Changed:` trailer. */
function commitMsgRange(root, opts, io) {
  const found = removedInRange(root, opts.range, io.err);
  for (const c of found) {
    io.err(`agent-docs: ${c.sha.slice(0, 7)} "${c.subject}" removes rule lines without a \`Rules-Changed:\` trailer:`);
    for (const l of c.removed) io.err(`  - ${l}`);
  }
  if (found.length) io.err('Reword each listed commit to add a `Rules-Changed: <reason>` trailer, then push again.');
  return found.length ? 1 : 0;
}

/** Refuse a commit that removes law lines without a `Rules-Changed:` trailer. */
function commitMsg(root, opts, io, cwd) {
  const { profile, removed } = removedByCommit(root, io.err);
  if (profile === 'lite' || removed.length === 0) return 0;
  const msg = readFileSync(resolve(cwd, opts.msgFile), 'utf8');
  if (hasRulesChanged(msg)) return 0;
  io.err('agent-docs: this commit removes rule lines without a `Rules-Changed:` trailer:');
  for (const l of removed) io.err(`  - ${l}`);
  io.err('Rerun your commit with `git commit --cleanup=strip -F "$(git rev-parse --git-path COMMIT_EDITMSG)" --trailer "Rules-Changed: <reason>"`');
  return 1;
}

const SPOKE_DOCS = /^docs\/.+\.md$/;

/** Print the spokes whose covered code changed in the branch range without a doc change or review. */
function stale(root, config, opts, io) {
  if (config.profile === 'lite') return 0;
  let range = null;
  if (opts.base) {
    try { git(root, ['rev-parse', '-q', '--verify', `${opts.base}^{commit}`]); } catch {
      throw new ConfigError(`stale --base: ${opts.base} is not a commit in this checkout; fetch full history (actions/checkout fetch-depth: 0)`);
    }
    if (isShallow(root)) {
      throw new ConfigError('stale --base: this checkout is a shallow clone, so the range cannot be judged; fetch full history (actions/checkout fetch-depth: 0)');
    }
    range = `${opts.base}..HEAD`;
  } else range = upstreamRange(root);
  if (!range) {
    try { git(root, ['rev-parse', '--verify', '-q', 'origin/HEAD']); range = 'origin/HEAD..HEAD'; } catch { /* none */ }
  }
  if (!range) {
    io.out('agent-docs: no upstream or origin/HEAD to compare against; staleness check skipped');
    return 0;
  }
  const spokes = [];
  for (const rel of workingFiles(root).filter((p) => SPOKE_DOCS.test(p))) {
    const covers = frontmatter(readText(root, rel) ?? '').data?.covers;
    if (Array.isArray(covers) && covers.length) spokes.push({ path: rel, covers });
  }
  const { cleared, noReason } = reviewedSpokes(
    rangeTrailers(root, range, 'Docs-Reviewed'), spokes.map((s) => s.path),
  );
  const found = staleSpokes({ changed: rangeFiles(root, range), spokes, reviewed: cleared });
  for (const rel of found) {
    io.out(noReason.includes(rel)
      ? `stale: ${rel} covers code that changed in ${range}; its Docs-Reviewed trailer needs a reason: \`Docs-Reviewed: ${rel} <reason>\``
      : `stale: ${rel} covers code that changed in ${range}; update it or add a \`Docs-Reviewed: ${rel} <reason>\` trailer`);
  }
  return found.length && (opts.strict || config.staleness === 'strict') ? 1 : 0;
}

/** SessionStart hook. Throws on any error; the `silent` entry mode turns that into no output. */
function notice(cwd, io) {
  const text = versionNotice(repoRoot(cwd));
  if (text) io.out(JSON.stringify({ systemMessage: text }));
  return 0;
}

/** Run the CLI; returns the exit code. Throws on errors: `runEntry` applies the fail-open policy. */
export function runCli(argv, io, cwd = process.cwd()) {
  const parsed = parseArgs(argv);
  if (!parsed || !COMMANDS.includes(parsed.command)) {
    io.err(USAGE);
    return 2;
  }
  const { command, opts } = parsed;
  if (command === 'version-notice') return notice(cwd, io);
  if (command === 'commit-msg' && (!opts.msgFile === !opts.range
    || (opts.range && !validRange(opts.range)))) {
    io.err(USAGE);
    return 2;
  }
  const root = repoRoot(cwd);
  if (command === 'commit-msg' && opts.range) return commitMsgRange(root, opts, io);
  const configText = (opts.staged && command === 'check') || command === 'commit-msg'
    ? showFile(root, ':', CONFIG) : readText(root, CONFIG);
  const config = parseConfig(configText);
  if (command === 'commit-msg') return commitMsg(root, opts, io, cwd);
  if (command === 'stale') return stale(root, config, opts, io);
  return command === 'sync' ? sync(root, config, io) : check(root, config, opts, io);
}

/** The kit version, read next to this script (never from cwd); 'unknown' when unreadable. */
function kitVersion() {
  try { return readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'VERSION'), 'utf8').trim() || 'unknown'; } catch { return 'unknown'; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const command = argv[0] ?? '';
  const mode = command === 'version-notice' ? 'silent' : argv.includes('--hook') ? 'hook' : 'cli';
  const io = {
    out: (s) => process.stdout.write(`${s}\n`),
    err: (s) => process.stderr.write(`${s}\n`),
  };
  // Only the kit installed at the repo toplevel may run: everything below resolves from the toplevel and
  // its config, so a copy elsewhere (the skill's own dir, a nested install) would act on the wrong repo.
  const run = () => {
    const misplaced = misplacedKit(dirname(fileURLToPath(import.meta.url)), process.cwd());
    if (misplaced === null) return runCli(argv, io);
    if (mode === 'silent') return 0;
    io.err(`agent-docs: ${misplaced}`);
    return 1;
  };
  runEntry(command, run, { mode, version: kitVersion(), io });
}
