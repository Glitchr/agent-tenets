// The commit-msg rule-removal gate: law lines present in HEAD (or in both merge parents) but absent
// from the commit being made need a `Rules-Changed:` trailer, unless the index config has `profile: "lite"`
// or `rulesChangedTrailer: "off"`.
import { DEFAULT_CONFIG, parseConfig } from './config.mjs';
import { ConfigError, SyncError } from './errors.mjs';
import { directoryRules } from './discover.mjs';
import { git, showFile, trackedFiles, treeFiles } from './git.mjs';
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
function lawsAt(root, rev, { strict, warn }) {
  let config;
  try {
    config = parseConfig(showFile(root, rev, CONFIG));
  } catch (e) {
    if (strict || !(e instanceof ConfigError)) throw e;
    warn(`agent-docs: ${rev} has an invalid ${CONFIG} (${e.message}); judging that tree with the default config`);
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
    return { profile: 'full', removed: removedLawsMerge(head, other, result.laws) };
  }
  return { profile: 'full', removed: removedLaws(head, result.laws) };
}
