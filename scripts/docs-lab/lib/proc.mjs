import { spawnSync } from 'node:child_process';

const GIT_KEYS = ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR',
  // A pre-commit hook inherits the outer commit's identity; the trial repo's pins must win.
  'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_DATE', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_DATE'];

/**
 * Environment for a child process: the current env minus the outer git context and every CLAUDE* or
 * ANTHROPIC* key (an outer session must not reach a trial), except the git-bash path Claude Code
 * needs on Windows; `extra` is overlaid last.
 */
export function childEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (GIT_KEYS.includes(k)) continue;
    if ((k.startsWith('CLAUDE') || k.startsWith('ANTHROPIC')) && k !== 'CLAUDE_CODE_GIT_BASH_PATH') continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

/** Run git synchronously in `cwd`; returns stdout, throws an Error carrying stderr on a non-zero exit. */
export function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: childEnv() });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}
