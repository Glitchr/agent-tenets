// Is this script the kit installed at the repo's toplevel? `sync` and `check` resolve everything from
// the git toplevel, so a copy anywhere else would write there with that repo's config, not its own.
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './git.mjs';

const canon = (p) => {
  const real = realpathSync.native(p);
  return process.platform === 'win32' ? real.toLowerCase() : real;
};

/** True when both paths exist and resolve to the same real path (case-folded on Windows). */
export function samePath(a, b) {
  try { return canon(a) === canon(b); } catch { return false; }
}

/**
 * null when `scriptDir` is `<toplevel of cwd>/.agents/kit`; otherwise the refusal text. Paths are
 * compared as real paths (symlinks, 8.3 names resolved), case-folded on Windows.
 */
export function misplacedKit(scriptDir, cwd) {
  const top = repoRoot(cwd);
  const expected = join(top, '.agents', 'kit');
  if (samePath(scriptDir, expected)) return null;
  return `this kit copy (${scriptDir}) is not the one installed at the repo root (${expected}), so it would use the wrong repo or config; `
    + `run \`node .agents/kit/agent-docs.mjs\` from ${top}, or install the kit there with \`install-kit.mjs ${top} --profile lite|full\``;
}
