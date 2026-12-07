// Spoke staleness: a spoke whose `covers:` globs match a path changed in the range, while the spoke
// itself did not change and no `Docs-Reviewed:` trailer names it.
import { matchGlob } from './text.mjs';

/** Paths of the spokes that look stale for this range. */
export function staleSpokes({ changed, spokes, reviewed }) {
  const touched = new Set(changed);
  const cleared = new Set(reviewed);
  return spokes
    .filter((s) => !touched.has(s.path) && !cleared.has(s.path))
    .filter((s) => s.covers.some((glob) => changed.some((p) => matchGlob(p, glob))))
    .map((s) => s.path);
}
