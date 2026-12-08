// The only file-system module for repo content. Paths are repo-relative with '/' separators.
import {
  readFileSync, writeFileSync, mkdirSync, rmSync, chmodSync, existsSync, lstatSync, realpathSync,
} from 'node:fs';
import { dirname, join, relative, isAbsolute } from 'node:path';
import { SyncError } from './errors.mjs';
import { normalizeEol } from './text.mjs';

export function readText(root, rel) {
  try { return readFileSync(join(root, rel), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
}

/** Refuse a symlinked target, or a parent that resolves outside the repo, before any write or delete. */
function assertInside(root, rel) {
  const abs = join(root, rel);
  const refuse = () => new SyncError(`replace the symlink \`${rel}\` with a regular file, then rerun \`sync\``);
  try {
    if (lstatSync(abs).isSymbolicLink()) throw refuse();
  } catch (e) {
    if (e instanceof SyncError) throw e;
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
  }
  // Walk up to the nearest existing ancestor with lstat: existsSync follows links, so it skips a dangling
  // symlink and mkdir would then create the directories behind it.
  let parent = dirname(abs);
  for (;;) {
    try { lstatSync(parent); break; } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
    }
    if (dirname(parent) === parent) break;
    parent = dirname(parent);
  }
  let real;
  try { real = realpathSync(parent); } catch (e) {
    if (e.code === 'ENOENT') throw refuse(); // a dangling symlink: its target cannot be checked
    throw e;
  }
  const out = relative(realpathSync(root), real);
  if (out === '..' || out.startsWith('..\\') || out.startsWith('../') || isAbsolute(out)) throw refuse();
}

/** Write `text`, creating directories. An existing file keeps its line ending (CRLF stays CRLF). */
export function writeText(root, rel, text, { mode } = {}) {
  assertInside(root, rel);
  const abs = join(root, rel);
  const existing = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
  const out = existing !== null && existing.includes('\r\n') ? normalizeEol(text).replace(/\n/g, '\r\n')
    : existing !== null && existing.includes('\n') ? normalizeEol(text) : text;
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, out);
  if (mode !== undefined) chmodSync(abs, mode);
}

export function remove(root, rel) {
  assertInside(root, rel);
  rmSync(join(root, rel), { force: true });
}
