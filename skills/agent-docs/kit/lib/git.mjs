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

/** True when the checkout is a shallow clone (its history is cut off). */
export function isShallow(root) {
  return git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
}

/** True when `versionText` (the output of `git version`) names a git at least `[major, minor]`; unparseable text is false. */
export function gitVersionAtLeast(versionText, [major, minor]) {
  const m = /git version (\d+)\.(\d+)/.exec(versionText);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a > major || (a === major && b >= minor);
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

// Neither unstagedPaths nor indexModes puts `paths` on the command line: sync and check pass every path
// in the tree, which exceeds the OS argument limit on a real repo (32K chars on Windows). Git lists
// everything once and the filter runs here.

export function unstagedPaths(root, paths) {
  if (paths.length === 0) return [];
  const want = new Set(paths);
  return nul(git(root, ['diff', '--name-only', '--no-renames', '-z'])).filter((p) => want.has(p));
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
  const want = new Set(paths);
  for (const entry of nul(git(root, ['ls-files', '-s', '-z']))) {
    const path = entry.slice(entry.indexOf('\t') + 1);
    if (want.has(path)) modes.set(path, entry.slice(0, entry.indexOf(' ')));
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

function gitBytes(root, args, input) {
  const r = spawnSync('git', ['-C', root, ...args], { input, maxBuffer: 1 << 30, windowsHide: true });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed (${r.status}): ${String(r.stderr || '').trim()}`);
  return r.stdout;
}

/**
 * Index content of `paths` as an array aligned with it, in two git processes however many paths there
 * are (`git show` per path costs one spawn each). null: not a staged file, or larger than `maxBytes`.
 */
export function stagedTexts(root, paths, { maxBytes = Infinity } = {}) {
  if (paths.length === 0) return [];
  const sha = new Map();
  for (const entry of nul(git(root, ['ls-files', '-s', '-z']))) {
    const m = /^(\d+) ([0-9a-f]+) 0\t(.*)$/s.exec(entry);
    if (m && m[1] !== '160000') sha.set(m[3], m[2]);
  }
  const wanted = [...new Set(paths.map((p) => sha.get(p)).filter(Boolean))];
  const texts = new Map();
  if (wanted.length) {
    const sizes = gitBytes(root, ['cat-file', '--batch-check'], `${wanted.join('\n')}\n`).toString('utf8').split('\n');
    const small = wanted.filter((_, i) => Number(sizes[i].split(' ')[2]) <= maxBytes);
    const buf = small.length ? gitBytes(root, ['cat-file', '--batch'], `${small.join('\n')}\n`) : Buffer.alloc(0);
    let pos = 0;
    for (const id of small) {
      const nl = buf.indexOf(10, pos);
      const size = Number(buf.subarray(pos, nl).toString('utf8').split(' ')[2]);
      texts.set(id, buf.subarray(nl + 1, nl + 1 + size).toString('utf8'));
      pos = nl + 1 + size + 1;
    }
  }
  return paths.map((p) => texts.get(sha.get(p)) ?? null);
}
