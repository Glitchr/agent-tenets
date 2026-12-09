// Law lines: the must-follow bullets of the hub and of directory rule files, as comparable sets.
import { normalizeEol, sections } from './text.mjs';

/** Drop the `- `, collapse whitespace, trim. */
export function normalizeLaw(line) {
  return line.replace(/^\s*-\s+/, '').replace(/\s+/g, ' ').trim();
}

// Top-level bullets, each joined with its indented continuation lines. A continuation ends at a blank
// line, a heading or the next bullet, and stops for good once a nested bullet starts.
const topBullets = (body) => {
  const out = [];
  let fenced = false;
  let cur = null;
  let open = false;
  const flush = () => { if (cur !== null) out.push(normalizeLaw(cur)); cur = null; open = false; };
  for (const l of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(l)) { fenced = !fenced; flush(); continue; }
    if (fenced) continue;
    if (/^- /.test(l)) { flush(); cur = l; open = true; }
    else if (open && /^\s+[-*+]\s/.test(l)) open = false;
    else if (open && /^\s+\S/.test(l)) cur += ' ' + l;
    else flush();
  }
  flush();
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

/** Lines present in every parent (sets) and absent from the result. */
export function removedLawsMerge(parents, result) {
  const [first = new Set(), ...rest] = parents;
  return [...first].filter((l) => rest.every((p) => p.has(l)) && !result.has(l));
}

/** Configured law-section names that match a hub heading but hold no top-level `- ` bullet. */
export function emptyLawSections({ hubText, config }) {
  const heads = sections(normalizeEol(hubText)).map((s) => stripNumber(s.heading));
  return config.lawSections.filter((name) => {
    const w = name.trim().toLowerCase();
    return w !== '' && heads.some((h) => h.startsWith(w))
      && lawLines({ hubText, dirFiles: {}, config: { lawSections: [name] } }).size === 0;
  });
}
