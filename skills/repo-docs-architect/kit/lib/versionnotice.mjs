// SessionStart notice: a newer skill kit is installed, or `.githooks/` exists but git does not use it.
import { statSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { configGet } from './git.mjs';

// Fixed install locations; nothing here is built from repo-controlled text.
const SKILL_DIRS = ['.claude/skills', '.gemini/config/skills', '.agents/skills'];

/** `[major, minor, patch]` of an exact `x.y.z` string, else null. */
export function semver(text) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(text).trim());
  return m ? m.slice(1).map(Number) : null;
}

const newer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

function readVersion(path) {
  try { return semver(readFileSync(path, 'utf8')); } catch { return null; }
}

/** The notice text for `root`, or null. Throws on unexpected errors: the caller stays silent. */
export function versionNotice(root, home = process.env.AGENT_DOCS_HOME || homedir()) {
  const notes = [];
  const mine = readVersion(join(root, '.agents/kit/VERSION'));
  if (mine) {
    let best = null;
    for (const dir of SKILL_DIRS) {
      const v = readVersion(join(home, dir, 'repo-docs-architect/kit/VERSION'));
      if (v && newer(v, best ?? mine)) best = v;
    }
    if (best) {
      notes.push(`agent-docs: kit ${best.join('.')} is installed, this repo has ${mine.join('.')}; ask Claude to update the repo's docs kit`);
    }
  }
  let hooksDir = false;
  try { hooksDir = statSync(join(root, '.githooks')).isDirectory(); } catch { /* absent */ }
  if (hooksDir && !configGet(root, 'core.hooksPath')) {
    notes.push('agent-docs: .githooks/ exists but core.hooksPath is unset; run `git config core.hooksPath .githooks` to enable the hooks');
  }
  return notes.length ? notes.join('\n') : null;
}
