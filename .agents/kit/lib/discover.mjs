// Discovery: which tracked directories carry rules files, and what their adapters are called. Pure.
import { matchGlob } from './text.mjs';
import { SyncError } from './errors.mjs';

/** True when `path` lies under a `config.vendored` pattern (matched against each leading run of segments). */
export function isVendored(path, config) {
  const segs = path.split('/').filter(Boolean);
  const patterns = config.vendored.map((p) => p.replace(/\/+$/, ''));
  for (let i = 1; i <= segs.length; i++) {
    const prefix = segs.slice(0, i).join('/');
    if (patterns.some((p) => matchGlob(prefix, p))) return true;
  }
  return false;
}

/** Sorted directories holding a tracked `<dir>/AGENTS.md`, excluding the root and vendored trees. */
export function directoryRules(tracked, config) {
  const dirs = [];
  for (const file of tracked) {
    if (!file.endsWith('/AGENTS.md')) continue;
    const dir = file.slice(0, -'/AGENTS.md'.length);
    if (dir === '' || isVendored(dir, config)) continue;
    // The name reaches a shell command (the agy nested hook), so only letters, digits and . _ / - pass.
    if (!/^[\p{L}\p{N}._/-]+$/u.test(dir)) {
      throw new SyncError(
        `rename ${dir}: directory rules need a name of letters, digits and . _ - only, or add it to \`vendored\` in config.json`);
    }
    dirs.push(dir);
  }
  return [...new Set(dirs)].sort();
}

/** Adapter file stem for a directory: slashes flatten to `-`; `claude` is reserved for the hand-edited file. */
export function adapterName(dir) {
  const name = dir.replace(/\//g, '-');
  return name === 'claude' ? 'dir-claude' : name;
}

/** Pairs of directories whose adapter names collide. */
export function adapterCollisions(dirs) {
  const byName = new Map();
  for (const d of dirs) {
    const n = adapterName(d);
    byName.set(n, [...(byName.get(n) ?? []), d]);
  }
  const pairs = [];
  for (const group of byName.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) pairs.push([group[i], group[j]]);
    }
  }
  return pairs;
}
