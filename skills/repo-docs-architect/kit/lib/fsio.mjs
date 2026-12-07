// The only file-system module for repo content. Paths are repo-relative with '/' separators.
import { readFileSync, writeFileSync, mkdirSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { normalizeEol } from './text.mjs';

export function readText(root, rel) {
  try { return readFileSync(join(root, rel), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
}

/** Write `text`, creating directories. An existing file keeps its line ending (CRLF stays CRLF). */
export function writeText(root, rel, text, { mode } = {}) {
  const abs = join(root, rel);
  const existing = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
  const out = existing !== null && existing.includes('\r\n') ? normalizeEol(text).replace(/\n/g, '\r\n')
    : existing !== null && existing.includes('\n') ? normalizeEol(text) : text;
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, out);
  if (mode !== undefined) chmodSync(abs, mode);
}

export function remove(root, rel) {
  rmSync(join(root, rel), { force: true });
}
