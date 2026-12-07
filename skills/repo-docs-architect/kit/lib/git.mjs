// Every git call in the kit goes through here. Arguments are always argv (never a shell string)
// and path lists are read from NUL-separated (-z) output, so spaces and non-ASCII paths survive.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const nul = (s) => s.split('\0').filter(Boolean);
const LITERAL = '--literal-pathspecs';

/** Run `git -C root ...args`; return stdout untrimmed. Throws on a non-zero exit. */
export function git(root, args, { input } = {}) {
  const r = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8', input, maxBuffer: 1 << 28, windowsHide: true,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed (${r.status}): ${(r.stderr || '').trim()}`);
  }
  return r.stdout;
}

export function repoRoot(dir) {
  return git(dir, ['rev-parse', '--show-toplevel']).trim();
}

export function trackedFiles(root) {
  return nul(git(root, ['ls-files', '-z']));
}

/** Tracked plus new unignored files, minus anything deleted from disk. */
export function workingFiles(root) {
  const all = nul(git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']));
  return [...new Set(all)].filter((p) => existsSync(join(root, p)));
}

export function treeFiles(root, rev) {
  return nul(git(root, ['ls-tree', '-r', '-z', '--name-only', rev]));
}

/** Content of `path` at `rev` (':' = index, 'HEAD', a sha); null when absent. */
export function showFile(root, rev, path) {
  const spec = rev === ':' ? `:${path}` : `${rev}:${path}`;
  try { return git(root, ['show', spec]); } catch { return null; }
}

export function unstagedPaths(root, paths) {
  if (paths.length === 0) return [];
  return nul(git(root, [LITERAL, 'diff', '--name-only', '-z', '--', ...paths]));
}

/** `<upstream>..HEAD`, or null when the branch has no upstream. */
export function upstreamRange(root) {
  try {
    const up = git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).trim();
    return up ? `${up}..HEAD` : null;
  } catch { return null; }
}

/** Paths changed on the `B` side of `A..B` since the merge-base (`A...B`), so upstream-only changes don't count. */
export function rangeFiles(root, range) {
  const [a, b] = range.split('..');
  return nul(git(root, ['diff', '--name-only', '--no-renames', '-z', `${a}...${b}`]));
}

/** path -> mode for tracked paths; untracked paths are absent. */
export function indexModes(root, paths) {
  const modes = new Map();
  if (paths.length === 0) return modes;
  for (const entry of nul(git(root, [LITERAL, 'ls-files', '-s', '-z', '--', ...paths]))) {
    const tab = entry.indexOf('\t');
    modes.set(entry.slice(tab + 1), entry.slice(0, entry.indexOf(' ')));
  }
  return modes;
}

/** Set the index mode of `rel` without reading the working tree, so unstaged edits stay unstaged. */
export function setIndexMode(root, rel, mode) {
  const sha = git(root, [LITERAL, 'rev-parse', `:${rel}`]).trim();
  git(root, ['update-index', '--cacheinfo', mode, sha, rel]);
}

/** Every `key:` trailer value on commits in `range`. */
export function rangeTrailers(root, range, key) {
  const out = git(root, ['log', `--format=%(trailers:key=${key},valueonly,unfold)`, range]);
  return out.split('\n').map((l) => l.trim()).filter(Boolean);
}

export function configGet(root, key) {
  try { return git(root, ['config', '--get', key]).trim(); } catch { return null; }
}

/** Paths of `paths` that a .gitignore or info/exclude rule matches, tracked or not (exit 1 = none). */
export function ignoredPaths(root, paths) {
  if (paths.length === 0) return [];
  const r = spawnSync('git', ['-C', root, 'check-ignore', '--no-index', '-z', '--stdin'], {
    encoding: 'utf8', input: paths.join('\0') + '\0', windowsHide: true,
  });
  if (r.error) throw r.error;
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed (${r.status}): ${(r.stderr || '').trim()}`);
  return nul(r.stdout);
}
