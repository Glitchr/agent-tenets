// Law lines: the must-follow bullets of the hub and of directory rule files, as comparable sets.
import { normalizeEol, sections } from './text.mjs';

/** Drop the `- `, collapse whitespace, trim. */
export function normalizeLaw(line) {
  return line.replace(/^\s*-\s+/, '').replace(/\s+/g, ' ').trim();
}

const topBullets = (body) => {
  const out = [];
  let fenced = false;
  for (const l of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(l)) fenced = !fenced;
    if (!fenced && /^- /.test(l)) out.push(normalizeLaw(l));
  }
  return out;
};

const stripNumber = (h) => h.replace(/^\s*\d+(\.\d+)*\.?\s+/, '').trim().toLowerCase();

/** Law lines of the hub (lawSections only) and of every directory file (all top-level bullets). */
export function lawLines({ hubText, dirFiles, config }) {
  const wanted = config.lawSections.map((s) => s.trim().toLowerCase());
  const set = new Set();
  let lawLevel = null;
  for (const s of sections(normalizeEol(hubText))) {
    if (lawLevel !== null && s.level <= lawLevel) lawLevel = null;
    const head = stripNumber(s.heading);
    if (lawLevel === null && wanted.some((w) => w !== '' && head.startsWith(w))) lawLevel = s.level;
    if (lawLevel !== null) for (const b of topBullets(s.body)) set.add(b);
  }
  for (const text of Object.values(dirFiles)) {
    for (const b of topBullets(normalizeEol(text))) set.add(b);
  }
  return set;
}

/** Lines in `before` that are absent from `after`. */
export function removedLaws(before, after) {
  return [...before].filter((l) => !after.has(l));
}

/** Lines present in both merge parents and absent from the result. */
export function removedLawsMerge(p1, p2, result) {
  return [...p1].filter((l) => p2.has(l) && !result.has(l));
}
