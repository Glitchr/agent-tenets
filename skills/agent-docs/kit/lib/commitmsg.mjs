// The commit-msg rule-removal gate: law lines present in HEAD (or in both merge parents) but absent
// from the commit being made need a `Rules-Changed:` trailer, unless the index config has `profile: "lite"`
// or `rulesChangedTrailer: "off"`.
import { DEFAULT_CONFIG, parseConfig } from './config.mjs';
import { ConfigError, SyncError } from './errors.mjs';
import { directoryRules } from './discover.mjs';
import { git, gitVersionAtLeast, isShallow, showFile, trackedFiles, treeFiles } from './git.mjs';
import { lawLines, removedLaws, removedLawsMerge } from './laws.mjs';
import { withoutBlock } from './checks.mjs';

const CONFIG = '.agents/kit/config.json';

/** The `Rules-Changed:` trailer in a message, ignoring `#` comment lines. */
export const hasRulesChanged = (msg) => /^Rules-Changed:[ \t]*\S/m.test(
  msg.split('\n').filter((l) => !l.startsWith('#')).join('\n'));

const revExists = (root, rev) => {
  try { git(root, ['rev-parse', '-q', '--verify', `${rev}^{commit}`]); return true; } catch { return false; }
};
const mergeInProgress = (root) => {
  try { git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']); return true; } catch { return false; }
};

/** Law set of one tree, parsed with that tree's own config. Only `strict` (the index) fails closed. */
function lawsAt(root, rev, { strict, warn, parse = parseConfig, warned = null }) {
  let config;
  const text = showFile(root, rev, CONFIG);
  try {
    config = parse(text);
  } catch (e) {
    if (strict || !(e instanceof ConfigError)) throw e;
    // A range run reads the same config text through many parents; warn once per distinct text.
    if (!warned || !warned.has(text)) {
      warned?.add(text);
      warn(`agent-docs: ${rev} has an invalid ${CONFIG} (${e.message}); judging that tree with the default config`);
    }
    config = DEFAULT_CONFIG;
  }
  const files = rev === ':' ? trackedFiles(root) : treeFiles(root, rev);
  let dirs = [];
  try {
    dirs = directoryRules(files, config);
  } catch (e) {
    if (strict || !(e instanceof SyncError)) throw e;
    warn(`agent-docs: ${rev} has a directory rules file the kit cannot handle (${e.message}); ignoring that tree's directory rules`);
  }
  const dirFiles = Object.fromEntries(dirs.map((d) => [`${d}/AGENTS.md`, showFile(root, rev, `${d}/AGENTS.md`) ?? '']));
  return { config, laws: lawLines({ hubText: withoutBlock(showFile(root, rev, 'AGENTS.md') ?? ''), dirFiles, config }) };
}

/** Law lines the commit being made removes; `profile` is the index config's. */
export function removedByCommit(root, warn) {
  const result = lawsAt(root, ':', { strict: true, warn });
  const skip = result.config.profile === 'lite' || result.config.rulesChangedTrailer === 'off';
  if (skip || !revExists(root, 'HEAD')) return { profile: result.config.profile, removed: [] };
  const head = lawsAt(root, 'HEAD', { strict: false, warn }).laws;
  if (mergeInProgress(root)) {
    const other = lawsAt(root, 'MERGE_HEAD', { strict: false, warn }).laws;
    return { profile: 'full', removed: removedLawsMerge([head, other], result.laws) };
  }
  return { profile: 'full', removed: removedLaws(head, result.laws) };
}

/** A tree counts when the kit is installed in it and neither `lite` nor `rulesChangedTrailer: "off"` turns the rule off. */
function judged(root, rev, parse = parseConfig) {
  if (showFile(root, rev, '.agents/kit/agent-docs.mjs') === null) return false;
  let config;
  try { config = parse(showFile(root, rev, CONFIG)); } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    config = DEFAULT_CONFIG;
  }
  return config.profile !== 'lite' && config.rulesChangedTrailer !== 'off';
}

const LAW_INPUT = [/(^|\/)AGENTS\.md"?$/, /^"?\.agents\/kit\/config\.json"?$/];

/**
 * SHAs in the output of `git -c core.quotePath=false log --format=%x00%H --name-only --no-renames
 * --diff-merges=first-parent --root` whose changed paths include a law input: any AGENTS.md or the kit config.
 * The optional quote covers names git still quotes (such as ones with a tab); an extra match only costs time.
 */
// A SHA-1 (40 hex) or SHA-256 (64 hex) object name.
const OBJECT_NAME = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export function lawInputCommits(logText) {
  const found = new Set();
  for (const record of logText.split('\0')) {
    const [sha, ...paths] = record.split('\n');
    if (OBJECT_NAME.test(sha) && paths.some((p) => LAW_INPUT.some((re) => re.test(p)))) found.add(sha);
  }
  return found;
}

/** Every commit that has a record in the same `git log` output, law input or not. */
export function loggedCommits(logText) {
  return new Set(logText.split('\0').map((r) => r.split('\n')[0]).filter((s) => OBJECT_NAME.test(s)));
}

/**
 * Commits in `range` ("A..B") that remove law lines relative to their parents without a `Rules-Changed:`
 * trailer. Only commits that change a law input are examined. A commit is skipped only when neither it nor any parent is judged (kit absent, `lite`, or the
 * trailer rule off), so deleting the kit or switching it off in the removing commit does not hide a removal.
 */
export function removedInRange(root, range, warn) {
  const [from, to] = range.split('..');
  for (const rev of [from, to]) {
    if (!revExists(root, rev)) {
      throw new ConfigError(`commit-msg --range: ${rev} is not a commit in this checkout; fetch full history (actions/checkout fetch-depth: 0)`);
    }
  }
  if (isShallow(root)) {
    throw new ConfigError('commit-msg --range: this checkout is a shallow clone, so the range cannot be judged; fetch full history (actions/checkout fetch-depth: 0)');
  }
  const gitVersion = git(root, ['version']).trim();
  if (!gitVersionAtLeast(gitVersion, [2, 31])) {
    throw new ConfigError(`commit-msg --range needs git 2.31 or later (it uses git log --diff-merges); this git reports "${gitVersion}"`);
  }
  const logText = git(root, ['-c', 'core.quotePath=false', 'log', '--format=%x00%H', '--name-only', '--no-renames', '--diff-merges=first-parent', '--root', range]);
  const touching = lawInputCommits(logText);
  const logged = loggedCommits(logText);
  const lines = git(root, ['rev-list', '--reverse', '--topo-order', '--parents', range]).split('\n').filter(Boolean);
  // The filter may skip only commits it has read. A commit with no record (an object name or output format
  // the parser does not know) fails the check instead of passing unexamined.
  for (const line of lines) {
    const sha = line.split(' ')[0];
    if (!logged.has(sha)) {
      throw new ConfigError(`commit-msg --range: could not read the changed paths of ${sha.slice(0, 7)} from git log; the range cannot be judged`);
    }
  }
  const cache = new Map(); // config text (null = missing file) -> parsed config or the ConfigError it threw
  const parse = (text) => {
    if (!cache.has(text)) {
      try { cache.set(text, { config: parseConfig(text) }); } catch (e) { if (!(e instanceof ConfigError)) throw e; cache.set(text, { error: e }); }
    }
    const hit = cache.get(text);
    if (hit.error) throw hit.error;
    return hit.config;
  };
  const warned = new Set(); // invalid config texts already warned about
  const found = [];
  for (const line of lines) {
    const [sha, ...parents] = line.split(' ');
    if (!touching.has(sha)) continue; // its law inputs equal its first parent's, so nothing was removed
    if (![sha, ...parents].some((r) => judged(root, r, parse))) continue;
    const short = sha.slice(0, 7);
    let own;
    try { own = lawsAt(root, sha, { strict: true, warn, parse }).laws; } catch (e) {
      if (e instanceof ConfigError || e instanceof SyncError) throw new e.constructor(`${short}: ${e.message}`);
      throw e;
    }
    if (parents.length === 0) continue;
    const before = parents.map((p) => lawsAt(root, p, { strict: false, warn, parse, warned }).laws);
    const removed = parents.length === 1 ? removedLaws(before[0], own) : removedLawsMerge(before, own);
    if (removed.length === 0) continue;
    if (hasRulesChanged(git(root, ['log', '-1', '--format=%B', sha]))) continue;
    found.push({ sha, subject: git(root, ['log', '-1', '--format=%s', sha]).trim(), removed });
  }
  return found;
}
