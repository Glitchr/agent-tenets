import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Lowercased, `/`-normalized form of a path, for the temp-claude check. */
const normalize = (p) => p.replace(/\\/g, '/').toLowerCase();

/**
 * Resolve the lab directory (default `<repo>/../_canary-lab/docs`) and its output directory
 * (`<lab>-out`). Refuses an existing directory and any session temp path; never deletes anything.
 */
export function resolveLabDir(arg, repoRoot) {
  const lab = arg ? resolve(arg) : resolve(repoRoot, '..', '_canary-lab', 'docs');
  const norm = normalize(lab);
  if (norm.includes('/temp/claude/') || norm.includes('/tmp/claude/')) {
    throw new Error(`refusing a session temp path: ${lab}`);
  }
  if (existsSync(lab)) throw new Error(`refusing existing lab directory: ${lab}`);
  return { lab, out: `${lab}-out` };
}
