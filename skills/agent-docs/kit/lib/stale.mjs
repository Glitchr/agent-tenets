// Spoke staleness: a spoke whose `covers:` globs match a path changed in the range, while the spoke
// itself did not change and no `Docs-Reviewed: <spoke path> <reason>` trailer clears it. A trailer
// without a reason after the path (separator: whitespace, `:` or `,`) clears nothing.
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

const SEP = /[\s:,]/;

/** Split raw `Docs-Reviewed` values into spokes cleared (path + reason) and spokes named without a reason. */
export function reviewedSpokes(values, spokePaths) {
  const cleared = new Set();
  const bare = new Set();
  const byLength = [...spokePaths].sort((a, b) => b.length - a.length);
  for (const raw of values) {
    const v = raw.trim();
    const path = byLength.find((p) => v === p || (v.startsWith(p) && SEP.test(v[p.length])));
    if (!path) continue;
    const reason = v.slice(path.length).replace(/^[\s:,]+/, '');
    (reason ? cleared : bare).add(path);
  }
  return { cleared: [...cleared], noReason: [...bare].filter((p) => !cleared.has(p)) };
}
