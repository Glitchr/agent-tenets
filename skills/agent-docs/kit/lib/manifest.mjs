// Which kit files ship to a repo, and the MANIFEST that records their hashes.
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { normalizeEol } from './text.mjs';

const TOP_LEVEL_EXCLUDED = new Set(['manifests', 'MIGRATIONS.md']);

/** Every file under kitDir except tests, testkit.mjs, testfault.mjs, manifests/ and MIGRATIONS.md; '/'-separated, sorted. */
export function shippedFiles(kitDir) {
  const out = [];
  const walk = (rel) => {
    for (const e of readdirSync(join(kitDir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (!rel && TOP_LEVEL_EXCLUDED.has(e.name)) continue;
      if (e.isDirectory()) walk(p);
      else if (!e.name.endsWith('.test.mjs') && e.name !== 'testkit.mjs' && e.name !== 'testfault.mjs') out.push(p);
    }
  };
  walk('');
  return out.sort();
}

/** `<sha256 of the line-ending-normalized text>  <path>` per shipped file, sorted by path. */
export function manifestText(kitDir) {
  return shippedFiles(kitDir).map((p) => {
    const text = normalizeEol(readFileSync(join(kitDir, p), 'utf8'));
    return `${createHash('sha256').update(text).digest('hex')}  ${p}\n`;
  }).join('');
}
