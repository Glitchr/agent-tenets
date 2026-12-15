import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** Lowercased, `/`-normalized form of a path, for the temp-claude check. */
const normalize = (p) => p.replace(/\\/g, '/').toLowerCase();

/** Files whose presence in an ancestor directory makes an agent load that directory's rules or repo. */
const CONTEXT_MARKERS = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.git'];

/** The first marker found in a directory above `lab`, as `{ file, dir }`, or null. */
function ancestorMarker(lab) {
  for (let dir = dirname(lab); ; dir = dirname(dir)) {
    for (const file of CONTEXT_MARKERS) if (existsSync(join(dir, file))) return { file, dir };
    if (dirname(dir) === dir) return null;
  }
}

/**
 * Resolve the lab directory (default `<repo>/../_canary-lab/docs`) and its output directory
 * (`<lab>-out`). Refuses an existing lab or output directory, any session temp path, and any lab
 * with an ancestor holding AGENTS.md, CLAUDE.md, GEMINI.md or .git (an agent in a trial repo would
 * load those rules); never deletes anything.
 */
export function resolveLabDir(arg, repoRoot) {
  const lab = arg ? resolve(arg) : resolve(repoRoot, '..', '_canary-lab', 'docs');
  const norm = normalize(lab);
  if (norm.includes('/temp/claude/') || norm.includes('/tmp/claude/')) {
    throw new Error(`refusing a session temp path: ${lab}`);
  }
  if (existsSync(lab)) throw new Error(`refusing existing lab directory: ${lab}`);
  const out = `${lab}-out`;
  if (existsSync(out)) throw new Error(`refusing existing output directory: ${out}`);
  const marker = ancestorMarker(lab);
  if (marker) throw new Error(`refusing a lab under ${marker.dir}: it holds ${marker.file}, which an agent in a trial repo would load`);
  return { lab, out };
}
